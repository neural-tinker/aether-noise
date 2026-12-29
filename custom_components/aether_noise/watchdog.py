"""Per-speaker sleep-safe subscriber controller, volume clamping, and Cast watchdog."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import timedelta
from functools import partial
import ipaddress
import logging
import math
import socket
import time
from typing import Any
from urllib.parse import urlparse

from homeassistant.components.http.auth import (
    STORAGE_KEY as HTTP_AUTH_STORAGE_KEY,
    async_sign_path,
)
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.network import NoURLAvailableError, get_url

from .broadcast import SharedBroadcastManager, SubscriberCursor
from .const import (
    ABNORMAL_HTTP_DROP_GRACE_SECONDS,
    CAST_CHIME_SILENCE_SECONDS,
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_FADE_IN_SECONDS,
    CONF_INTERNAL_URL_OVERRIDE,
    CONF_MAX_SUBSCRIBERS,
    CONF_WATCHDOG_MAX_RETRIES,
    CONF_WATCHDOG_MODE,
    DEFAULT_FADE_IN_SECONDS,
    DEFAULT_FADE_OUT_MINUTES,
    DEFAULT_MAX_SUBSCRIBERS,
    DEFAULT_STOP_FADE_SECONDS,
    DEFAULT_WATCHDOG_MAX_RETRIES,
    DEFAULT_WATCHDOG_MODE,
    MAX_DURATION_MINUTES,
    MAX_FADE_IN_SECONDS,
    MAX_FADE_OUT_MINUTES,
    MAX_MAX_SUBSCRIBERS,
    MAX_WATCHDOG_RETRIES,
    MIN_DURATION_MINUTES,
    MIN_FADE_IN_SECONDS,
    MIN_FADE_OUT_MINUTES,
    MIN_MAX_SUBSCRIBERS,
    MIN_STOP_FADE_SECONDS,
    MIN_WATCHDOG_RETRIES,
    RECONNECT_VOLUME_RAMP_SECONDS,
    RECONNECT_VOLUME_RAMP_STEPS,
    STARTUP_STREAM_CONNECT_TIMEOUT_SECONDS,
    STATION_TITLE,
    STREAM_SIGN_EXPIRATION_SECONDS,
    SubscriberState,
    WatchdogMode,
)
from .engine import SoundscapeParams, clamp_float

_LOGGER = logging.getLogger(__name__)

CLOUD_HOST_SUFFIXES = (".ui.nabu.casa", ".nabu.casa")
STOPPED_MEDIA_STATES = frozenset({"idle", "off", "standby", "paused"})
UNAVAILABLE_MEDIA_STATES = frozenset({"unavailable", "unknown"})


def _is_valid_non_loopback_ipv4(raw_host: str | None) -> bool:
    """Return True when `raw_host` is a routable non-loopback IPv4 literal."""
    if not raw_host:
        return False
    try:
        addr = ipaddress.ip_address(str(raw_host).strip())
    except ValueError:
        return False
    return (
        isinstance(addr, ipaddress.IPv4Address)
        and not addr.is_loopback
        and not addr.is_unspecified
    )


def _is_ip_literal(raw_host: str | None) -> bool:
    """Return True when `raw_host` is an IPv4 or IPv6 literal."""
    if not raw_host:
        return False
    try:
        ipaddress.ip_address(str(raw_host).strip())
        return True
    except ValueError:
        return False


def _is_cast_unresolvable_local_hostname(hostname: str | None) -> bool:
    """Return True for `.local` mDNS or single-label LAN hostnames that Google Cast DNS ignores."""
    if not hostname:
        return True
    host = hostname.strip().lower()
    if _is_ip_literal(host):
        return False
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return True
    return "." not in host


def _detect_local_ipv4_sync(hass: HomeAssistant) -> str | None:
    """Detect Home Assistant's non-loopback LAN IPv4 address without transmitting packets."""
    api = getattr(getattr(hass, "config", None), "api", None)
    api_ip = getattr(api, "local_ip", None)
    if isinstance(api_ip, str) and _is_valid_non_loopback_ipv4(api_ip):
        return api_ip.strip()

    for probe_target in ("192.0.2.1", "224.0.0.251"):
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.connect((probe_target, 80))
            candidate = sock.getsockname()[0]
            if _is_valid_non_loopback_ipv4(candidate):
                return candidate
        except OSError:
            continue
        finally:
            if sock is not None:
                with suppress(OSError):
                    sock.close()
    return None


async def _async_detect_local_ipv4(hass: HomeAssistant) -> str | None:
    """Detect Home Assistant's primary LAN IPv4 via HA's network helper with socket fallback."""
    api = getattr(getattr(hass, "config", None), "api", None)
    api_ip = getattr(api, "local_ip", None)
    if isinstance(api_ip, str) and _is_valid_non_loopback_ipv4(api_ip):
        return api_ip.strip()

    with suppress(Exception):
        from homeassistant.components.network import async_get_source_ip

        src_ip = await async_get_source_ip(hass)
        if isinstance(src_ip, str) and _is_valid_non_loopback_ipv4(src_ip):
            return src_ip.strip()

    return _detect_local_ipv4_sync(hass)


def _get_ha_http_port_and_ssl(hass: HomeAssistant) -> tuple[int, bool]:
    """Resolve Home Assistant's HTTP listener port and SSL flag."""
    api = getattr(getattr(hass, "config", None), "api", None)
    api_port = getattr(api, "port", None)
    http_port = getattr(getattr(hass, "http", None), "server_port", None)
    port = int(api_port or http_port or 8123)
    use_ssl = bool(getattr(api, "use_ssl", False))
    return port, use_ssl


def _rewrite_mdns_url_to_lan_ip(base_url: str, lan_ip: str | None) -> str:
    """Rewrite plain-HTTP `.local` / single-label hostnames to LAN IPv4 so Google Cast can connect."""
    if not lan_ip or not _is_valid_non_loopback_ipv4(lan_ip):
        return base_url
    parsed = urlparse(base_url)
    if parsed.scheme != "http" or not parsed.hostname:
        return base_url
    if _is_cast_unresolvable_local_hostname(parsed.hostname):
        port_part = f":{parsed.port}" if parsed.port else ""
        return f"http://{lan_ip}{port_part}"
    return base_url


def validate_local_base_url(raw_url: str | None) -> str | None:
    """Validate an explicit local LAN HTTP(S) base URL and reject Nabu Casa cloud URLs."""
    if raw_url is None:
        return None
    cleaned = str(raw_url).strip().rstrip("/")
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or not parsed.hostname:
        raise ValueError("Internal URL must be a valid http:// or https:// base URL.")
    host = parsed.hostname.lower()
    if any(host.endswith(suffix) for suffix in CLOUD_HOST_SUFFIXES):
        raise ValueError("Cloud URLs are not allowed for local sleep audio streaming.")
    return f"{parsed.scheme}://{parsed.netloc}"


def _resolve_local_lan_base_url_with_ip(
    hass: HomeAssistant,
    internal_url_override: str | None = None,
    detected_lan_ip: str | None = None,
) -> str:
    """Resolve a Cast-safe internal LAN base URL (never Nabu Casa cloud, avoiding `.local` mDNS)."""
    override = validate_local_base_url(internal_url_override)
    if override:
        return override

    port, use_ssl = _get_ha_http_port_and_ssl(hass)

    try:
        resolved = get_url(
            hass,
            allow_internal=True,
            allow_external=False,
            allow_cloud=False,
            prefer_external=False,
            allow_ip=True,
        )
        validated = validate_local_base_url(resolved)
        if validated:
            return _rewrite_mdns_url_to_lan_ip(validated, detected_lan_ip)
    except (NoURLAvailableError, ValueError):
        pass

    # If plain HTTP (no TLS cert hostname mismatch), prefer direct LAN IPv4 for Google Cast
    if not use_ssl and detected_lan_ip and _is_valid_non_loopback_ipv4(detected_lan_ip):
        return f"http://{detected_lan_ip}:{port}"

    # Support local split-DNS TLS setups (e.g. https://ha.home.example.com:8123) while still rejecting cloud
    try:
        resolved_ext = get_url(
            hass,
            allow_internal=True,
            allow_external=True,
            allow_cloud=False,
            prefer_external=False,
            allow_ip=True,
        )
        validated_ext = validate_local_base_url(resolved_ext)
        if validated_ext:
            return _rewrite_mdns_url_to_lan_ip(validated_ext, detected_lan_ip)
    except (NoURLAvailableError, ValueError):
        pass

    # Fallback for headless container / loopback test harnesses without a default route
    return f"http://127.0.0.1:{port}"


def resolve_local_lan_base_url(
    hass: HomeAssistant, internal_url_override: str | None = None
) -> str:
    """Synchronous LAN base URL resolver used by Config Flow validation and unit tests."""
    lan_ip = _detect_local_ipv4_sync(hass)
    return _resolve_local_lan_base_url_with_ip(hass, internal_url_override, lan_ip)


async def async_resolve_local_lan_base_url(
    hass: HomeAssistant, internal_url_override: str | None = None
) -> str:
    """Async Cast-safe LAN base URL resolver using Home Assistant's network adapter discovery."""
    override = validate_local_base_url(internal_url_override)
    if override:
        return override
    lan_ip = await _async_detect_local_ipv4(hass)
    return _resolve_local_lan_base_url_with_ip(hass, None, lan_ip)


@dataclass
class ManagedSubscriber:
    """Runtime watchdog & timer state for one subscribed media_player speaker."""

    entity_id: str
    subscriber_id: str
    stream_token: str
    fade_in_seconds: int
    watchdog_mode: str
    duration_minutes: int | None
    last_known_volume: float | None = None
    pre_mute_volume: float | None = None
    volume_muted_for_recovery: bool = False
    state: str = SubscriberState.STARTING.value
    reconnect_count: int = 0
    consecutive_failures: int = 0
    saw_unavailable: bool = False
    abnormal_http_drop: bool = False
    disarmed: bool = False
    launching: bool = True
    has_played: bool = False
    stream_ever_connected: bool = False
    launch_completed_monotonic: float = field(default_factory=time.monotonic)
    joined_at: float = field(default_factory=time.time)
    unsub_state_listener: Callable[[], None] | None = None
    timer_task: asyncio.Task[None] | None = None
    recovery_task: asyncio.Task[None] | None = None
    startup_task: asyncio.Task[None] | None = None
    drop_grace_task: asyncio.Task[None] | None = None

    def to_public_dict(self) -> dict[str, Any]:
        """Serialize safe public status fields (omitting stream_token and signed URLs)."""
        return {
            "entity_id": self.entity_id,
            "subscriber_id": self.subscriber_id[:8],
            "state": self.state,
            "fade_in_seconds": self.fade_in_seconds,
            "watchdog_mode": self.watchdog_mode,
            "duration_minutes": self.duration_minutes,
            "reconnect_count": self.reconnect_count,
        }


class SpeakerWatchdogManager:
    """Manage per-speaker LIVE WAV launch, sleep timers, and silent Cast recovery."""

    def __init__(
        self,
        hass: HomeAssistant,
        broadcaster: SharedBroadcastManager,
        *,
        on_state_change: Callable[[], None] | None = None,
        on_wake_snapshot: Callable[[], asyncio.Future[SoundscapeParams]] | Any = None,
        chime_silence_seconds: float = CAST_CHIME_SILENCE_SECONDS,
        reconnect_ramp_seconds: float = RECONNECT_VOLUME_RAMP_SECONDS,
        reconnect_ramp_steps: int = RECONNECT_VOLUME_RAMP_STEPS,
        base_backoff_seconds: float = 2.0,
        startup_timeout_seconds: float = STARTUP_STREAM_CONNECT_TIMEOUT_SECONDS,
        http_drop_grace_seconds: float = ABNORMAL_HTTP_DROP_GRACE_SECONDS,
    ) -> None:
        self.hass = hass
        self.broadcaster = broadcaster
        self._on_state_change = on_state_change
        self._on_wake_snapshot = on_wake_snapshot

        self._chime_silence_seconds = max(0.0, float(chime_silence_seconds))
        self._reconnect_ramp_seconds = max(0.0, float(reconnect_ramp_seconds))
        self._reconnect_ramp_steps = max(1, int(reconnect_ramp_steps))
        self._base_backoff_seconds = max(0.0, float(base_backoff_seconds))
        self._startup_timeout_seconds = max(0.0, float(startup_timeout_seconds))
        self._http_drop_grace_seconds = max(0.0, float(http_drop_grace_seconds))

        self._subscribers: dict[str, ManagedSubscriber] = {}
        self._total_reconnects: int = 0
        self._last_error: str | None = None
        self._recent_events: deque[dict[str, Any]] = deque(maxlen=40)
        self._config_getter: Callable[[], dict[str, Any]] = lambda: {}
        self._lock = asyncio.Lock()

    def set_config_getter(self, getter: Callable[[], dict[str, Any]]) -> None:
        """Bind callback returning merged station configuration & options."""
        self._config_getter = getter

    @property
    def total_reconnects(self) -> int:
        """Return total watchdog reconnects across the current/last broadcast session."""
        return self._total_reconnects

    @property
    def last_error(self) -> str | None:
        """Return the most recent speaker stream startup or recovery failure message, if any."""
        return self._last_error

    @property
    def active_speakers(self) -> list[str]:
        """Return sorted list of currently subscribed media_player entity IDs."""
        return sorted(self._subscribers.keys())

    @property
    def subscribers_public(self) -> list[dict[str, Any]]:
        """Return public subscriber status dicts for sensors and WebSocket clients."""
        return [
            self._subscribers[eid].to_public_dict()
            for eid in sorted(self._subscribers.keys())
        ]

    @property
    def recent_events(self) -> list[dict[str, Any]]:
        """Return recent watchdog events for redacted diagnostics."""
        return list(self._recent_events)

    def _record_event(self, entity_id: str, event_type: str, detail: str = "") -> None:
        self._recent_events.append(
            {
                "timestamp": round(time.time(), 2),
                "entity_id": entity_id,
                "event": event_type,
                "detail": detail,
            }
        )

    def _emit_change(self) -> None:
        if self._on_state_change is not None:
            self._on_state_change()

    async def _async_build_signed_stream_url(
        self, cursor: SubscriberCursor
    ) -> tuple[str, str]:
        """Build Cast-safe local LAN signed `/api/aether_noise/stream/<id>/<token>.wav?authSig=...` URL."""
        cfg = self._config_getter()
        base_url = await async_resolve_local_lan_base_url(
            self.hass, cfg.get(CONF_INTERNAL_URL_OVERRIDE)
        )
        raw_path = (
            f"/api/aether_noise/stream/{cursor.subscriber_id}/{cursor.stream_token}.wav"
        )
        try:
            # Prefer Home Assistant's built-in "Home Assistant Content" system user for
            # external speakers (Cast/Sonos/DLNA) so playback never depends on browser WS tokens.
            use_content_user = HTTP_AUTH_STORAGE_KEY in self.hass.data
            signed_path = async_sign_path(
                self.hass,
                raw_path,
                timedelta(seconds=STREAM_SIGN_EXPIRATION_SECONDS),
                use_content_user=use_content_user,
            )
        except Exception:
            signed_path = raw_path
        return f"{base_url}{signed_path}", base_url

    async def _async_set_speaker_volume(
        self, entity_id: str, volume_level: float
    ) -> bool:
        """Safely invoke `media_player.volume_set` without crashing if unsupported."""
        clamped = round(clamp_float(volume_level, 0.0, 1.0), 3)
        try:
            await self.hass.services.async_call(
                "media_player",
                "volume_set",
                {"entity_id": entity_id, "volume_level": clamped},
                blocking=True,
            )
            return True
        except Exception as err:
            _LOGGER.debug(
                "Volume set skipped or unsupported on %s (level=%.2f): %s",
                entity_id,
                clamped,
                err,
            )
            return False

    async def _async_restore_pre_mute_volume(
        self, managed: ManagedSubscriber, entity_id: str
    ) -> None:
        """Restore the speaker's pre-mute volume when exiting an unfinished recovery."""
        if not managed.volume_muted_for_recovery:
            return
        target_vol = managed.pre_mute_volume
        managed.volume_muted_for_recovery = False
        managed.pre_mute_volume = None
        if target_vol is not None and target_vol > 0.0:
            managed.last_known_volume = target_vol
            await self._async_set_speaker_volume(entity_id, target_vol)

    def _read_current_speaker_volume(self, entity_id: str) -> float | None:
        """Passively read a speaker's current `volume_level` attribute without modifying it."""
        st = self.hass.states.get(entity_id)
        if st is None:
            return None
        raw_vol = st.attributes.get("volume_level")
        if isinstance(raw_vol, (int, float)) and math.isfinite(float(raw_vol)):
            return clamp_float(float(raw_vol), 0.0, 1.0)
        return None

    async def _async_play_live_stream(self, entity_id: str, stream_url: str) -> None:
        """Start local HTTP WAV playback with Cast `stream_type: LIVE` metadata."""
        await self.hass.services.async_call(
            "media_player",
            "play_media",
            {
                "entity_id": entity_id,
                "media_content_id": stream_url,
                "media_content_type": "audio/wav",
                "extra": {
                    "stream_type": "LIVE",
                    "title": STATION_TITLE,
                },
            },
            blocking=True,
        )

    def _cancel_task(self, task: asyncio.Task[None] | None) -> None:
        current = asyncio.current_task()
        if task is not None and not task.done() and task is not current:
            task.cancel()

    def _arm_startup_verification(
        self, managed: ManagedSubscriber, base_url: str
    ) -> None:
        """Verify that the target speaker connects to the HTTP stream or enters `playing`."""
        self._cancel_task(managed.startup_task)
        managed.startup_task = None
        if self._startup_timeout_seconds <= 0.0:
            return
        if managed.has_played or managed.stream_ever_connected:
            return
        managed.startup_task = self.hass.async_create_background_task(
            self._async_verify_startup_playback(
                managed.entity_id,
                managed.stream_token,
                base_url,
            ),
            name=f"aether_noise_startup_verify_{managed.entity_id}",
        )

    async def _async_verify_startup_playback(
        self,
        entity_id: str,
        expected_token: str,
        base_url: str,
    ) -> None:
        """Detect when a Cast/LAN speaker boots its receiver app (`Off -> Idle`) but cannot reach HA's URL."""
        try:
            await asyncio.sleep(self._startup_timeout_seconds)
            managed = self._subscribers.get(entity_id)
            if (
                managed is None
                or managed.disarmed
                or managed.stream_token != expected_token
                or managed.state == SubscriberState.RECOVERING.value
            ):
                return

            cur = self.broadcaster.get_subscriber_by_entity(entity_id)
            st_obj = self.hass.states.get(entity_id)
            cur_ha_state = st_obj.state.strip().lower() if st_obj else "unknown"
            if cur_ha_state == "playing":
                managed.has_played = True
                managed.state = SubscriberState.PLAYING.value
                self._emit_change()
                return

            if (
                managed.has_played
                or managed.stream_ever_connected
                or (cur is not None and cur.stream_connected)
            ):
                return

            msg = (
                f"{entity_id} did not connect to {base_url} within "
                f"{int(round(self._startup_timeout_seconds))}s (state={cur_ha_state}). "
                "Verify Home Assistant's Local Network URL is reachable from the speaker VLAN/subnet."
            )
            _LOGGER.warning("Aether Noise stream startup timed out: %s", msg)
            self._last_error = msg
            self._record_event(
                entity_id,
                "startup_stream_connect_timeout",
                f"state={cur_ha_state}, base_url={base_url}",
            )
            managed.abnormal_http_drop = True
            self._schedule_recovery(entity_id, reason="startup_stream_connect_timeout")
        except asyncio.CancelledError:
            return

    def _sync_post_launch_entity_state(self, managed: ManagedSubscriber) -> None:
        """Inspect `hass.states` immediately after `play_media` returns."""
        managed.launching = False
        managed.launch_completed_monotonic = time.monotonic()
        st_obj = self.hass.states.get(managed.entity_id)
        st_val = st_obj.state.strip().lower() if st_obj is not None else ""
        if st_val == "playing":
            managed.has_played = True
            managed.state = SubscriberState.PLAYING.value
            self._last_error = None
            self._cancel_task(managed.startup_task)
            managed.startup_task = None
        elif managed.stream_ever_connected:
            managed.state = SubscriberState.PLAYING.value
            self._last_error = None
        else:
            # Receiver app is still loading (e.g. Cast `off -> idle -> buffering`)
            managed.state = SubscriberState.STARTING.value

    def validate_targets_and_capacity(self, entity_ids: list[str]) -> list[str]:
        """Normalize and deduplicate loaded `media_player.*` target IDs and enforce `max_subscribers`."""
        candidates: list[str] = []
        for eid in entity_ids:
            if not isinstance(eid, str):
                continue
            cleaned = eid.strip()
            if cleaned.startswith("media_player.") and cleaned not in candidates:
                candidates.append(cleaned)
        if not candidates:
            raise HomeAssistantError("At least one media_player target is required.")

        missing = [eid for eid in candidates if self.hass.states.get(eid) is None]
        if missing:
            raise HomeAssistantError(
                f"Unknown or unloaded media_player target: {', '.join(missing)}."
            )
        targets = candidates

        cfg = self._config_getter()
        max_subs = int(
            clamp_float(
                float(cfg.get(CONF_MAX_SUBSCRIBERS, DEFAULT_MAX_SUBSCRIBERS)),
                MIN_MAX_SUBSCRIBERS,
                MAX_MAX_SUBSCRIBERS,
            )
        )
        new_targets = [eid for eid in targets if eid not in self._subscribers]
        if len(self._subscribers) + len(new_targets) > max_subs:
            raise HomeAssistantError(
                f"Cannot exceed max_subscribers limit ({max_subs} concurrent speakers)."
            )
        return targets

    async def async_start_speakers(
        self,
        entity_ids: list[str],
        *,
        duration_minutes: int | None = None,
        fade_in_seconds: int | None = None,
        watchdog_mode: str | None = None,
        params_override: SoundscapeParams | None = None,
    ) -> list[str]:
        """Wake shared DSP station if dormant and start LIVE streaming with PCM fade-in."""
        targets = self.validate_targets_and_capacity(entity_ids)
        cfg = self._config_getter()

        async with self._lock:
            targets = self.validate_targets_and_capacity(targets)

            self._last_error = None

            if not self.broadcaster.is_broadcasting:
                self._total_reconnects = 0
                if params_override is not None:
                    params = SoundscapeParams(**params_override.to_dict())
                elif self._on_wake_snapshot is not None:
                    params = await self._on_wake_snapshot()
                else:
                    params = self.broadcaster.effective_params
            else:
                if params_override is not None:
                    params = SoundscapeParams(**params_override.to_dict())
                    await self.hass.async_add_executor_job(
                        self.broadcaster.update_params,
                        params,
                    )
                else:
                    params = self.broadcaster.effective_params

            resolved_fade_in = int(
                clamp_float(
                    float(
                        fade_in_seconds
                        if fade_in_seconds is not None
                        else cfg.get(CONF_FADE_IN_SECONDS, DEFAULT_FADE_IN_SECONDS)
                    ),
                    MIN_FADE_IN_SECONDS,
                    MAX_FADE_IN_SECONDS,
                )
            )
            resolved_mode = str(
                watchdog_mode
                or cfg.get(CONF_WATCHDOG_MODE)
                or DEFAULT_WATCHDOG_MODE
            )
            if resolved_mode not in (
                WatchdogMode.STRICT.value,
                WatchdogMode.AGGRESSIVE.value,
            ):
                resolved_mode = DEFAULT_WATCHDOG_MODE

            resolved_duration: int | None = None
            if duration_minutes is not None:
                dur_int = int(
                    clamp_float(
                        float(duration_minutes),
                        MIN_DURATION_MINUTES,
                        MAX_DURATION_MINUTES,
                    )
                )
                if dur_int > 0:
                    resolved_duration = dur_int

            started: list[str] = []
            for entity_id in targets:
                observed_vol = self._read_current_speaker_volume(entity_id)
                existing = self._subscribers.get(entity_id)
                if existing is not None and not existing.disarmed:
                    st_now = self.hass.states.get(entity_id)
                    ha_playing = (
                        st_now is not None
                        and st_now.state.strip().lower() in ("playing", "buffering")
                    )
                    cur_existing = self.broadcaster.get_subscriber_by_entity(entity_id)
                    http_alive = bool(cur_existing and cur_existing.stream_connected)

                    if (
                        observed_vol is not None
                        and not existing.volume_muted_for_recovery
                        and existing.state != SubscriberState.RECOVERING.value
                    ):
                        existing.last_known_volume = observed_vol
                    existing.watchdog_mode = resolved_mode
                    existing.duration_minutes = resolved_duration
                    self._arm_sleep_timer(existing)

                    if ha_playing or http_alive:
                        # Idempotent refresh on genuinely active speaker
                        self._record_event(entity_id, "refreshed", f"mode={resolved_mode}")
                        started.append(entity_id)
                        continue

                    # Speaker was still idle/stuck during startup -> re-issue fresh LIVE stream
                    if (
                        existing.recovery_task is not None
                        and existing.recovery_task is not asyncio.current_task()
                    ):
                        rec_task = existing.recovery_task
                        existing.recovery_task = None
                        if not rec_task.done():
                            rec_task.cancel()
                        await asyncio.gather(rec_task, return_exceptions=True)

                    existing.pre_mute_volume = None
                    existing.volume_muted_for_recovery = False
                    post_restore_vol = self._read_current_speaker_volume(entity_id)
                    if post_restore_vol is not None:
                        existing.last_known_volume = post_restore_vol

                    rotated = self.broadcaster.rotate_reconnect_token(
                        entity_id, fade_in_seconds=resolved_fade_in
                    )
                    if rotated is not None:
                        self._cancel_task(existing.drop_grace_task)
                        existing.drop_grace_task = None
                        existing.stream_token = rotated.stream_token
                        existing.launching = True
                        existing.has_played = False
                        existing.stream_ever_connected = False
                        existing.consecutive_failures = 0
                        existing.saw_unavailable = False
                        existing.abnormal_http_drop = False
                        existing.state = SubscriberState.STARTING.value
                        stream_url, base_url = await self._async_build_signed_stream_url(
                            rotated
                        )
                        await self._async_play_live_stream(entity_id, stream_url)
                        self._sync_post_launch_entity_state(existing)
                        self._arm_startup_verification(existing, base_url)
                        self._record_event(
                            entity_id, "restarted_idle_subscriber", f"mode={resolved_mode}"
                        )
                        started.append(entity_id)
                        continue

                cursor = await self.hass.async_add_executor_job(
                    partial(
                        self.broadcaster.subscribe_speaker,
                        entity_id,
                        params,
                        fade_in_seconds=resolved_fade_in,
                    )
                )
                managed = ManagedSubscriber(
                    entity_id=entity_id,
                    subscriber_id=cursor.subscriber_id,
                    stream_token=cursor.stream_token,
                    fade_in_seconds=resolved_fade_in,
                    watchdog_mode=resolved_mode,
                    duration_minutes=resolved_duration,
                    last_known_volume=observed_vol,
                    launching=True,
                    has_played=False,
                    stream_ever_connected=False,
                )
                managed.unsub_state_listener = async_track_state_change_event(
                    self.hass,
                    [entity_id],
                    self._make_state_listener(entity_id),
                )
                self._subscribers[entity_id] = managed
                self._arm_sleep_timer(managed)

                stream_url, base_url = await self._async_build_signed_stream_url(cursor)
                try:
                    await self._async_play_live_stream(entity_id, stream_url)
                    self._sync_post_launch_entity_state(managed)
                    self._arm_startup_verification(managed, base_url)
                    self._record_event(
                        entity_id,
                        "started",
                        f"mode={resolved_mode}, base={base_url}",
                    )
                    started.append(entity_id)
                except Exception as err:
                    _LOGGER.warning(
                        "Initial play_media failed for %s (%s); cleaning up subscriber",
                        entity_id,
                        err,
                    )
                    self._last_error = f"Failed starting Aether Noise on {entity_id}: {err}"
                    await self._async_cleanup_single_locked(
                        entity_id, call_media_stop=False
                    )
                    raise HomeAssistantError(
                        f"Failed starting Aether Noise on {entity_id}: {err}"
                    ) from err

        self._emit_change()
        return started

    def _arm_sleep_timer(self, managed: ManagedSubscriber) -> None:
        """Schedule or cancel a per-speaker automatic sleep fade-out timer."""
        self._cancel_task(managed.timer_task)
        managed.timer_task = None
        if managed.duration_minutes and managed.duration_minutes > 0:
            managed.timer_task = self.hass.async_create_background_task(
                self._async_run_sleep_timer(
                    managed.entity_id, managed.duration_minutes
                ),
                name=f"aether_noise_sleep_timer_{managed.entity_id}",
            )

    async def _async_run_sleep_timer(
        self, entity_id: str, duration_minutes: int
    ) -> None:
        """Wait for `duration_minutes`, then perform a gentle `default_fade_out_minutes` fade-out."""
        try:
            await asyncio.sleep(max(0.1, duration_minutes * 60.0))
            cfg = self._config_getter()
            fade_minutes = clamp_float(
                float(
                    cfg.get(
                        CONF_DEFAULT_FADE_OUT_MINUTES, DEFAULT_FADE_OUT_MINUTES
                    )
                ),
                MIN_FADE_OUT_MINUTES,
                MAX_FADE_OUT_MINUTES,
            )
            await self.async_stop_speakers(
                [entity_id], fade_out_seconds=fade_minutes * 60.0
            )
        except asyncio.CancelledError:
            return

    def _make_state_listener(
        self, entity_id: str
    ) -> Callable[[Event[EventStateChangedData]], None]:
        """Create a state-change callback enforcing Strict vs. Aggressive stop detection."""

        @callback
        def _listener(event: Event[EventStateChangedData]) -> None:
            managed = self._subscribers.get(entity_id)
            if managed is None or managed.disarmed:
                return

            new_state_obj = event.data.get("new_state")
            if new_state_obj is None:
                return
            if (
                managed.state != SubscriberState.RECOVERING.value
                and not managed.volume_muted_for_recovery
            ):
                raw_vol = new_state_obj.attributes.get("volume_level")
                if isinstance(raw_vol, (int, float)) and math.isfinite(float(raw_vol)):
                    managed.last_known_volume = clamp_float(float(raw_vol), 0.0, 1.0)
            old_state_obj = event.data.get("old_state")
            new_state = new_state_obj.state.strip().lower()
            old_state = (
                old_state_obj.state.strip().lower()
                if old_state_obj is not None
                else None
            )

            # Ignore attribute-only updates (e.g. Cast updating volume_level or media_title while still `idle`)
            if old_state == new_state and new_state not in ("playing", "buffering"):
                return

            if new_state == "playing":
                managed.has_played = True
                self._last_error = None
                self._cancel_task(managed.startup_task)
                managed.startup_task = None
                self._cancel_task(managed.drop_grace_task)
                managed.drop_grace_task = None
                if managed.state != SubscriberState.RECOVERING.value:
                    managed.state = SubscriberState.PLAYING.value
                    managed.consecutive_failures = 0
                    managed.saw_unavailable = False
                    managed.abnormal_http_drop = False
                    self._emit_change()
                return

            if new_state == "buffering":
                # Receiver is actively loading our WAV stream; wait for `playing` before arming Strict voice-stop
                if (
                    managed.state != SubscriberState.RECOVERING.value
                    and managed.state != SubscriberState.PLAYING.value
                ):
                    managed.state = SubscriberState.STARTING.value
                    self._emit_change()
                return

            if new_state in UNAVAILABLE_MEDIA_STATES:
                managed.saw_unavailable = True
                self._record_event(entity_id, "unavailable_detected", new_state)
                self._schedule_recovery(entity_id, reason=f"state_{new_state}")
                return

            if new_state in STOPPED_MEDIA_STATES:
                if managed.state == SubscriberState.RECOVERING.value:
                    return

                # Crucial Google Cast cold-start guard:
                # Launching Default Media Receiver (`CC1AD845`) ALWAYS transitions `off -> idle`
                # (and emits `idle` metadata updates) for 1-6 s BEFORE connecting to the HTTP WAV stream.
                # Never mistake pre-playback startup `idle`/`off`/`standby` transitions for a user voice-stop!
                if managed.launching or not managed.has_played:
                    if managed.saw_unavailable or managed.abnormal_http_drop:
                        self._record_event(
                            entity_id,
                            "startup_abnormal_recover_trigger",
                            f"{old_state}->{new_state}",
                        )
                        self._schedule_recovery(
                            entity_id, reason=f"startup_abnormal_{new_state}"
                        )
                    else:
                        self._record_event(
                            entity_id,
                            "startup_transient_ignored",
                            f"{old_state}->{new_state}",
                        )
                    return

                if managed.watchdog_mode == WatchdogMode.AGGRESSIVE.value:
                    self._record_event(
                        entity_id, "aggressive_recover_trigger", new_state
                    )
                    self._schedule_recovery(
                        entity_id, reason=f"aggressive_{new_state}"
                    )
                elif managed.saw_unavailable or managed.abnormal_http_drop:
                    self._record_event(
                        entity_id,
                        "strict_drop_recover_trigger",
                        f"state={new_state}",
                    )
                    self._schedule_recovery(
                        entity_id, reason=f"strict_abnormal_{new_state}"
                    )
                else:
                    # Voice-stop friendly Strict mode: clean `playing -> idle/paused/off` unsubscribes quietly
                    self._record_event(
                        entity_id, "voice_or_clean_stop_unsubscribed", new_state
                    )
                    self.hass.async_create_background_task(
                        self._async_handle_clean_external_stop(entity_id),
                        name=f"aether_noise_clean_stop_{entity_id}",
                    )

        return _listener

    @callback
    def notify_stream_connected(
        self, entity_id: str, subscriber_id: str
    ) -> None:
        """Record active HTTP stream connection from target media_player."""
        managed = self._subscribers.get(entity_id)
        if managed is None or managed.subscriber_id != subscriber_id:
            return
        managed.stream_ever_connected = True
        managed.abnormal_http_drop = False
        self._last_error = None
        self._cancel_task(managed.startup_task)
        managed.startup_task = None
        self._cancel_task(managed.drop_grace_task)
        managed.drop_grace_task = None
        if (
            not managed.disarmed
            and managed.state == SubscriberState.STARTING.value
        ):
            managed.state = SubscriberState.PLAYING.value
            self._emit_change()

    @callback
    def notify_stream_disconnected(
        self,
        entity_id: str,
        subscriber_id: str,
        *,
        abnormal: bool,
    ) -> None:
        """Handle unexpected HTTP socket drop (e.g. Wi-Fi micro-blip) with brief probe grace."""
        managed = self._subscribers.get(entity_id)
        if (
            managed is None
            or managed.disarmed
            or managed.subscriber_id != subscriber_id
        ):
            return
        if not abnormal:
            return

        managed.abnormal_http_drop = True
        self._record_event(entity_id, "abnormal_http_drop")
        if self._http_drop_grace_seconds <= 0.0:
            self._schedule_recovery(entity_id, reason="abnormal_http_socket_drop")
            return

        self._cancel_task(managed.drop_grace_task)
        managed.drop_grace_task = self.hass.async_create_background_task(
            self._async_confirm_abnormal_http_drop(
                entity_id, subscriber_id, managed.stream_token
            ),
            name=f"aether_noise_drop_grace_{entity_id}",
        )

    async def _async_confirm_abnormal_http_drop(
        self,
        entity_id: str,
        subscriber_id: str,
        expected_token: str,
    ) -> None:
        """Wait briefly before rotating stream_token in case receiver immediately re-opens GET."""
        try:
            await asyncio.sleep(self._http_drop_grace_seconds)
            managed = self._subscribers.get(entity_id)
            if (
                managed is None
                or managed.disarmed
                or managed.subscriber_id != subscriber_id
                or managed.stream_token != expected_token
            ):
                return
            cur = self.broadcaster.get_subscriber(subscriber_id)
            if cur is not None and cur.stream_connected:
                managed.abnormal_http_drop = False
                return
            st_obj = self.hass.states.get(entity_id)
            st_val = st_obj.state.strip().lower() if st_obj else ""
            # If user cleanly voice-stopped (`playing -> idle`) during the socket close race,
            # let Strict mode stop cleanly when no unavailable event occurred and speaker already played.
            if (
                managed.watchdog_mode == WatchdogMode.STRICT.value
                and managed.has_played
                and not managed.saw_unavailable
                and st_val in STOPPED_MEDIA_STATES
            ):
                self._record_event(
                    entity_id, "voice_stop_after_http_close", st_val
                )
                await self._async_handle_clean_external_stop(entity_id)
                return
            self._schedule_recovery(entity_id, reason="abnormal_http_socket_drop")
        except asyncio.CancelledError:
            return

    @callback
    def _schedule_recovery(self, entity_id: str, *, reason: str) -> None:
        managed = self._subscribers.get(entity_id)
        if managed is None or managed.disarmed:
            return
        if managed.recovery_task is not None and not managed.recovery_task.done():
            return
        if not managed.volume_muted_for_recovery and managed.pre_mute_volume is None:
            current_vol = self._read_current_speaker_volume(entity_id)
            if current_vol is not None:
                managed.last_known_volume = current_vol
            if managed.last_known_volume is not None:
                managed.pre_mute_volume = managed.last_known_volume
        self._cancel_task(managed.startup_task)
        managed.startup_task = None
        managed.state = SubscriberState.RECOVERING.value
        managed.recovery_task = self.hass.async_create_background_task(
            self._async_recover_speaker(entity_id, reason=reason),
            name=f"aether_noise_recover_{entity_id}",
        )
        self._emit_change()

    async def _async_recover_speaker(
        self, entity_id: str, *, reason: str
    ) -> None:
        """Execute silent-volume Cast reconnect (0.0 vol -> play_media(LIVE) -> chime wait -> ramp)."""
        managed_ref = self._subscribers.get(entity_id)
        try:
            while True:
                managed = self._subscribers.get(entity_id)
                if managed is None or managed.disarmed:
                    return
                managed_ref = managed

                cfg = self._config_getter()
                max_retries = int(
                    clamp_float(
                        float(
                            cfg.get(
                                CONF_WATCHDOG_MAX_RETRIES,
                                DEFAULT_WATCHDOG_MAX_RETRIES,
                            )
                        ),
                        MIN_WATCHDOG_RETRIES,
                        MAX_WATCHDOG_RETRIES,
                    )
                )

                if managed.consecutive_failures >= max_retries:
                    msg = (
                        f"Aether Noise disarmed {entity_id} after {max_retries} failed stream "
                        f"attempts ({reason}). Check speaker connectivity and Local Network URL."
                    )
                    _LOGGER.warning("%s", msg)
                    self._last_error = msg
                    self._record_event(
                        entity_id,
                        "watchdog_disarmed_max_retries",
                        f"retries={max_retries}, reason={reason}",
                    )
                    if managed.volume_muted_for_recovery:
                        await asyncio.shield(
                            self.hass.async_create_task(
                                self._async_restore_pre_mute_volume(managed, entity_id)
                            )
                        )
                    async with self._lock:
                        await self._async_cleanup_single_locked(
                            entity_id, call_media_stop=False
                        )
                    self._emit_change()
                    return

                attempt = managed.consecutive_failures + 1
                managed.consecutive_failures = attempt
                backoff = self._base_backoff_seconds * (2 ** (attempt - 1))
                if backoff > 0.0:
                    await asyncio.sleep(min(backoff, 45.0))

                managed = self._subscribers.get(entity_id)
                if managed is None or managed.disarmed:
                    return
                managed_ref = managed

                cursor = self.broadcaster.rotate_reconnect_token(
                    entity_id, fade_in_seconds=managed.fade_in_seconds
                )
                if cursor is None:
                    return
                self._cancel_task(managed.drop_grace_task)
                managed.drop_grace_task = None
                managed.stream_token = cursor.stream_token
                managed.launching = True
                managed.has_played = False
                managed.stream_ever_connected = False
                managed.saw_unavailable = False
                managed.abnormal_http_drop = False
                if (
                    not managed.volume_muted_for_recovery
                    and managed.pre_mute_volume is None
                ):
                    current_vol = self._read_current_speaker_volume(entity_id)
                    if current_vol is not None:
                        managed.last_known_volume = current_vol
                    managed.pre_mute_volume = managed.last_known_volume
                saved_volume = managed.pre_mute_volume
                stream_url, base_url = await self._async_build_signed_stream_url(
                    cursor
                )

                try:
                    # 1. If speaker exposes volume_level, mute to 0.0 BEFORE play_media to defeat Cast "bloop" chime
                    if saved_volume is not None and saved_volume > 0.0:
                        was_muted = managed.volume_muted_for_recovery
                        managed.volume_muted_for_recovery = True
                        if not await self._async_set_speaker_volume(entity_id, 0.0):
                            managed.volume_muted_for_recovery = was_muted

                    # 2. Launch LIVE local WAV stream
                    await self._async_play_live_stream(entity_id, stream_url)
                    managed.launching = False
                    managed.launch_completed_monotonic = time.monotonic()

                    managed.reconnect_count += 1
                    self._total_reconnects += 1
                    self._record_event(
                        entity_id,
                        "reconnected_silently",
                        f"attempt={attempt}, reason={reason}, base={base_url}",
                    )

                    # 3. Wait past the ~2 s Cast connection chime window and restore speaker's own volume
                    if (
                        managed.volume_muted_for_recovery
                        and saved_volume is not None
                        and saved_volume > 0.0
                    ):
                        if self._chime_silence_seconds > 0.0:
                            await asyncio.sleep(self._chime_silence_seconds)

                        steps = self._reconnect_ramp_steps
                        step_delay = (
                            self._reconnect_ramp_seconds / steps if steps > 0 else 0.0
                        )
                        for step_idx in range(1, steps + 1):
                            if managed.disarmed or entity_id not in self._subscribers:
                                return
                            frac = 0.5 - 0.5 * math.cos(
                                math.pi * (step_idx / steps)
                            )
                            step_ok = await self._async_set_speaker_volume(
                                entity_id, saved_volume * frac
                            )
                            if step_idx == steps and step_ok:
                                managed.last_known_volume = saved_volume
                                managed.volume_muted_for_recovery = False
                                managed.pre_mute_volume = None
                            if step_delay > 0.0 and step_idx < steps:
                                await asyncio.sleep(step_delay)

                    st_after = self.hass.states.get(entity_id)
                    st_after_val = (
                        st_after.state.strip().lower() if st_after else ""
                    )
                    if st_after_val == "playing":
                        managed.has_played = True

                    cur_after = self.broadcaster.get_subscriber_by_entity(entity_id)
                    stream_ok = bool(
                        managed.has_played
                        or managed.stream_ever_connected
                        or (cur_after is not None and cur_after.stream_connected)
                    )

                    if not stream_ok and self._startup_timeout_seconds > 0.0:
                        # Speaker accepted play_media but hasn't fetched the HTTP WAV stream yet;
                        # keep consecutive_failures intact and arm startup verification to retry/disarm if dead.
                        managed.state = SubscriberState.STARTING.value
                        self._arm_startup_verification(managed, base_url)
                        self._emit_change()
                        return

                    managed.saw_unavailable = False
                    managed.abnormal_http_drop = False
                    managed.consecutive_failures = 0
                    managed.state = SubscriberState.PLAYING.value
                    self._last_error = None
                    self._emit_change()
                    return
                except asyncio.CancelledError:
                    raise
                except Exception as err:
                    managed.launching = False
                    _LOGGER.warning(
                        "Aether Noise reconnect attempt %d/%d failed for %s: %s",
                        attempt,
                        max_retries,
                        entity_id,
                        err,
                    )
                    self._record_event(
                        entity_id,
                        "reconnect_attempt_failed",
                        f"attempt={attempt}: {err}",
                    )
        except asyncio.CancelledError:
            return
        finally:
            if managed_ref is not None:
                if managed_ref.volume_muted_for_recovery:
                    with suppress(Exception):
                        await asyncio.shield(
                            self.hass.async_create_task(
                                self._async_restore_pre_mute_volume(managed_ref, entity_id)
                            )
                        )
                managed_ref.pre_mute_volume = None

    async def _async_handle_clean_external_stop(self, entity_id: str) -> None:
        """Unsubscribe a speaker cleanly when stopped by voice in Strict mode."""
        async with self._lock:
            await self._async_cleanup_single_locked(entity_id, call_media_stop=False)
        self._emit_change()

    async def async_stop_speakers(
        self,
        entity_ids: list[str] | None = None,
        *,
        fade_out_seconds: float = DEFAULT_STOP_FADE_SECONDS,
    ) -> list[str]:
        """Disarm watchdogs immediately, apply smooth fade-out, stop media_players, and auto-sleep."""
        clamped_fade = max(
            MIN_STOP_FADE_SECONDS,
            float(fade_out_seconds),
        )
        # Allow sleep-timer fade-outs up to 60 min while capping manual immediate stop calls cleanly
        if entity_ids is not None:
            targets = [eid for eid in entity_ids if eid in self._subscribers]
        else:
            targets = list(self._subscribers.keys())

        if not targets:
            return []

        recovery_tasks_to_await: list[asyncio.Task[None]] = []
        current = asyncio.current_task()
        for eid in targets:
            managed = self._subscribers.get(eid)
            if managed is None:
                continue
            managed.disarmed = True
            managed.state = SubscriberState.FADING_OUT.value
            self._cancel_task(managed.timer_task)
            managed.timer_task = None
            if (
                managed.recovery_task is not None
                and managed.recovery_task is not current
            ):
                rec_task = managed.recovery_task
                managed.recovery_task = None
                if not rec_task.done():
                    rec_task.cancel()
                recovery_tasks_to_await.append(rec_task)
            self._cancel_task(managed.startup_task)
            managed.startup_task = None
            self._cancel_task(managed.drop_grace_task)
            managed.drop_grace_task = None
            self.broadcaster.begin_fade_out(eid, clamped_fade)

        if recovery_tasks_to_await:
            await asyncio.gather(*recovery_tasks_to_await, return_exceptions=True)

        self._emit_change()

        # Wait gently for stream audio fade-out (capped when stream is not actively connected)
        connected_any = any(
            bool(
                (cur := self.broadcaster.get_subscriber_by_entity(eid))
                and cur.stream_connected
            )
            for eid in targets
        )
        if clamped_fade > 0.0 and connected_any:
            await asyncio.sleep(min(clamped_fade, MAX_FADE_OUT_MINUTES * 60.0))
        elif clamped_fade > 0.0:
            # Brief yield when no active HTTP reader is attached
            await asyncio.sleep(min(clamped_fade, 0.05))

        stopped: list[str] = []
        async with self._lock:
            for eid in targets:
                if eid in self._subscribers:
                    await self._async_cleanup_single_locked(
                        eid, call_media_stop=True
                    )
                    stopped.append(eid)

        self._emit_change()
        return stopped

    async def _async_cleanup_single_locked(
        self, entity_id: str, *, call_media_stop: bool
    ) -> None:
        """Detach listeners, cancel background tasks, stop media_player, and revoke stream token."""
        managed = self._subscribers.pop(entity_id, None)
        rec_task_to_await: asyncio.Task[None] | None = None
        if managed is not None:
            managed.disarmed = True
            if managed.unsub_state_listener is not None:
                with suppress(Exception):
                    managed.unsub_state_listener()
                managed.unsub_state_listener = None
            if (
                managed.recovery_task is not None
                and managed.recovery_task is not asyncio.current_task()
            ):
                rec_task_to_await = managed.recovery_task
                managed.recovery_task = None
                if not rec_task_to_await.done():
                    rec_task_to_await.cancel()
            for task in (
                managed.timer_task,
                managed.startup_task,
                managed.drop_grace_task,
            ):
                self._cancel_task(task)

        if rec_task_to_await is not None:
            await asyncio.gather(rec_task_to_await, return_exceptions=True)

        await self.hass.async_add_executor_job(
            self.broadcaster.unsubscribe_speaker,
            entity_id,
        )

        if call_media_stop:
            with suppress(Exception):
                await self.hass.services.async_call(
                    "media_player",
                    "media_stop",
                    {"entity_id": entity_id},
                    blocking=True,
                )
        self._record_event(entity_id, "stopped")

    async def async_shutdown(self) -> None:
        """Cleanly cancel all tasks, detach all state listeners, and shut down broadcaster on unload."""
        async with self._lock:
            entity_ids = list(self._subscribers.keys())
            tasks_to_await: list[asyncio.Task[None]] = []
            current = asyncio.current_task()
            for eid in entity_ids:
                managed = self._subscribers.pop(eid, None)
                if managed is None:
                    continue
                managed.disarmed = True
                if managed.unsub_state_listener is not None:
                    with suppress(Exception):
                        managed.unsub_state_listener()
                    managed.unsub_state_listener = None
                for task in (
                    managed.timer_task,
                    managed.recovery_task,
                    managed.startup_task,
                    managed.drop_grace_task,
                ):
                    if task is not None and not task.done() and task is not current:
                        task.cancel()
                        tasks_to_await.append(task)

            if tasks_to_await:
                await asyncio.gather(*tasks_to_await, return_exceptions=True)

            await self.hass.async_add_executor_job(self.broadcaster.shutdown)
