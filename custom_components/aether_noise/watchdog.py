"""Per-speaker sleep-safe subscriber controller, volume clamping, and Cast watchdog."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import timedelta
import logging
import math
import time
from typing import Any
from urllib.parse import urlparse

from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.network import NoURLAvailableError, get_url

from .broadcast import SharedBroadcastManager, SubscriberCursor
from .const import (
    CAST_CHIME_SILENCE_SECONDS,
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_DEFAULT_SLEEP_VOLUME,
    CONF_FADE_IN_SECONDS,
    CONF_INTERNAL_URL_OVERRIDE,
    CONF_MAX_SUBSCRIBERS,
    CONF_WATCHDOG_MAX_RETRIES,
    CONF_WATCHDOG_MODE,
    DEFAULT_FADE_IN_SECONDS,
    DEFAULT_FADE_OUT_MINUTES,
    DEFAULT_MAX_SUBSCRIBERS,
    DEFAULT_SLEEP_VOLUME,
    DEFAULT_STOP_FADE_SECONDS,
    DEFAULT_WATCHDOG_MAX_RETRIES,
    DEFAULT_WATCHDOG_MODE,
    MAX_DURATION_MINUTES,
    MAX_FADE_IN_SECONDS,
    MAX_FADE_OUT_MINUTES,
    MAX_MAX_SUBSCRIBERS,
    MAX_SLEEP_VOLUME,
    MAX_STOP_FADE_SECONDS,
    MAX_WATCHDOG_RETRIES,
    MIN_DURATION_MINUTES,
    MIN_FADE_IN_SECONDS,
    MIN_FADE_OUT_MINUTES,
    MIN_MAX_SUBSCRIBERS,
    MIN_SLEEP_VOLUME,
    MIN_STOP_FADE_SECONDS,
    MIN_WATCHDOG_RETRIES,
    RECONNECT_VOLUME_RAMP_SECONDS,
    RECONNECT_VOLUME_RAMP_STEPS,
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


def resolve_local_lan_base_url(
    hass: HomeAssistant, internal_url_override: str | None = None
) -> str:
    """Resolve Home Assistant's internal LAN base URL (never external or Nabu Casa cloud)."""
    override = validate_local_base_url(internal_url_override)
    if override:
        return override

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
            return validated
    except (NoURLAvailableError, ValueError):
        pass

    # Fallback for headless container / loopback test harnesses without a default route
    port = getattr(getattr(hass, "http", None), "server_port", None) or 8123
    return f"http://127.0.0.1:{port}"


@dataclass
class ManagedSubscriber:
    """Runtime watchdog & timer state for one subscribed media_player speaker."""

    entity_id: str
    subscriber_id: str
    stream_token: str
    target_volume: float
    fade_in_seconds: int
    watchdog_mode: str
    duration_minutes: int | None
    state: str = SubscriberState.STARTING.value
    reconnect_count: int = 0
    consecutive_failures: int = 0
    saw_unavailable: bool = False
    abnormal_http_drop: bool = False
    disarmed: bool = False
    has_played: bool = False
    joined_at: float = field(default_factory=time.time)
    unsub_state_listener: Callable[[], None] | None = None
    timer_task: asyncio.Task[None] | None = None
    recovery_task: asyncio.Task[None] | None = None

    def to_public_dict(self) -> dict[str, Any]:
        """Serialize safe public status fields (omitting stream_token and signed URLs)."""
        return {
            "entity_id": self.entity_id,
            "subscriber_id": self.subscriber_id[:8],
            "state": self.state,
            "target_volume": round(self.target_volume, 2),
            "fade_in_seconds": self.fade_in_seconds,
            "watchdog_mode": self.watchdog_mode,
            "duration_minutes": self.duration_minutes,
            "reconnect_count": self.reconnect_count,
        }


class SpeakerWatchdogManager:
    """Manage per-speaker volume clamping, LIVE WAV launch, sleep timers, and silent Cast recovery."""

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
    ) -> None:
        self.hass = hass
        self.broadcaster = broadcaster
        self._on_state_change = on_state_change
        self._on_wake_snapshot = on_wake_snapshot

        self._chime_silence_seconds = max(0.0, float(chime_silence_seconds))
        self._reconnect_ramp_seconds = max(0.0, float(reconnect_ramp_seconds))
        self._reconnect_ramp_steps = max(1, int(reconnect_ramp_steps))
        self._base_backoff_seconds = max(0.0, float(base_backoff_seconds))

        self._subscribers: dict[str, ManagedSubscriber] = {}
        self._total_reconnects: int = 0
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

    def _build_signed_stream_url(self, cursor: SubscriberCursor) -> str:
        """Build local LAN signed `/api/aether_noise/stream/<id>/<token>.wav?authSig=...` URL."""
        cfg = self._config_getter()
        base_url = resolve_local_lan_base_url(
            self.hass, cfg.get(CONF_INTERNAL_URL_OVERRIDE)
        )
        raw_path = (
            f"/api/aether_noise/stream/{cursor.subscriber_id}/{cursor.stream_token}.wav"
        )
        try:
            signed_path = async_sign_path(
                self.hass,
                raw_path,
                timedelta(seconds=STREAM_SIGN_EXPIRATION_SECONDS),
            )
        except Exception:
            signed_path = raw_path
        return f"{base_url}{signed_path}"

    async def _async_set_speaker_volume(
        self, entity_id: str, volume_level: float
    ) -> None:
        """Safely invoke `media_player.volume_set` without crashing if unsupported."""
        clamped = round(clamp_float(volume_level, 0.0, 1.0), 3)
        try:
            await self.hass.services.async_call(
                "media_player",
                "volume_set",
                {"entity_id": entity_id, "volume_level": clamped},
                blocking=True,
            )
        except Exception as err:
            _LOGGER.debug(
                "Volume set skipped or unsupported on %s (level=%.2f): %s",
                entity_id,
                clamped,
                err,
            )

    async def _async_clamp_daytime_volume(
        self,
        entity_id: str,
        sleep_volume: float,
        *,
        explicit_override: bool,
    ) -> float:
        """Clamp target speaker's volume to `sleep_volume` ceiling BEFORE `play_media`."""
        ceiling = clamp_float(sleep_volume, MIN_SLEEP_VOLUME, MAX_SLEEP_VOLUME)
        st = self.hass.states.get(entity_id)
        current_vol: float | None = None
        if st is not None:
            raw_vol = st.attributes.get("volume_level")
            if isinstance(raw_vol, (int, float)):
                current_vol = float(raw_vol)

        if explicit_override:
            target = ceiling
            await self._async_set_speaker_volume(entity_id, target)
            return target

        if current_vol is None or current_vol > ceiling:
            await self._async_set_speaker_volume(entity_id, ceiling)
            return ceiling

        return max(MIN_SLEEP_VOLUME, current_vol)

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

    async def async_start_speakers(
        self,
        entity_ids: list[str],
        *,
        sleep_volume: float | None = None,
        duration_minutes: int | None = None,
        fade_in_seconds: int | None = None,
        watchdog_mode: str | None = None,
    ) -> list[str]:
        """Wake shared DSP station if dormant, clamp volumes, and start LIVE streaming."""
        targets = [
            eid.strip()
            for eid in entity_ids
            if isinstance(eid, str) and eid.strip().startswith("media_player.")
        ]
        if not targets:
            raise HomeAssistantError("At least one media_player target is required.")

        cfg = self._config_getter()
        max_subs = int(
            clamp_float(
                float(cfg.get(CONF_MAX_SUBSCRIBERS, DEFAULT_MAX_SUBSCRIBERS)),
                MIN_MAX_SUBSCRIBERS,
                MAX_MAX_SUBSCRIBERS,
            )
        )

        async with self._lock:
            new_targets = [eid for eid in targets if eid not in self._subscribers]
            if len(self._subscribers) + len(new_targets) > max_subs:
                raise HomeAssistantError(
                    f"Cannot exceed max_subscribers limit ({max_subs} concurrent speakers)."
                )

            if not self.broadcaster.is_broadcasting:
                self._total_reconnects = 0
                if self._on_wake_snapshot is not None:
                    params = await self._on_wake_snapshot()
                else:
                    params = self.broadcaster.effective_params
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

            explicit_vol = sleep_volume is not None
            resolved_vol_ceiling = clamp_float(
                float(
                    sleep_volume
                    if sleep_volume is not None
                    else cfg.get(CONF_DEFAULT_SLEEP_VOLUME, DEFAULT_SLEEP_VOLUME)
                ),
                MIN_SLEEP_VOLUME,
                MAX_SLEEP_VOLUME,
            )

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
                existing = self._subscribers.get(entity_id)
                if existing is not None and not existing.disarmed:
                    # Idempotent refresh on already-subscribed speaker
                    target_vol = await self._async_clamp_daytime_volume(
                        entity_id,
                        resolved_vol_ceiling,
                        explicit_override=explicit_vol,
                    )
                    existing.target_volume = target_vol
                    existing.watchdog_mode = resolved_mode
                    existing.duration_minutes = resolved_duration
                    self._arm_sleep_timer(existing)
                    self._record_event(
                        entity_id, "refreshed", f"vol={target_vol:.2f}"
                    )
                    started.append(entity_id)
                    continue

                target_vol = await self._async_clamp_daytime_volume(
                    entity_id,
                    resolved_vol_ceiling,
                    explicit_override=explicit_vol,
                )
                cursor = self.broadcaster.subscribe_speaker(
                    entity_id,
                    params,
                    fade_in_seconds=resolved_fade_in,
                )
                managed = ManagedSubscriber(
                    entity_id=entity_id,
                    subscriber_id=cursor.subscriber_id,
                    stream_token=cursor.stream_token,
                    target_volume=target_vol,
                    fade_in_seconds=resolved_fade_in,
                    watchdog_mode=resolved_mode,
                    duration_minutes=resolved_duration,
                )
                managed.unsub_state_listener = async_track_state_change_event(
                    self.hass,
                    [entity_id],
                    self._make_state_listener(entity_id),
                )
                self._subscribers[entity_id] = managed
                self._arm_sleep_timer(managed)

                stream_url = self._build_signed_stream_url(cursor)
                try:
                    await self._async_play_live_stream(entity_id, stream_url)
                    managed.state = SubscriberState.PLAYING.value
                    self._record_event(
                        entity_id, "started", f"mode={resolved_mode}, vol={target_vol:.2f}"
                    )
                    started.append(entity_id)
                except Exception as err:
                    _LOGGER.warning(
                        "Initial play_media failed for %s (%s); cleaning up subscriber",
                        entity_id,
                        err,
                    )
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
        if managed.timer_task is not None and not managed.timer_task.done():
            managed.timer_task.cancel()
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
            new_state = new_state_obj.state.strip().lower()

            if new_state in ("playing", "buffering"):
                managed.has_played = True
                if managed.state != SubscriberState.RECOVERING.value:
                    managed.state = SubscriberState.PLAYING.value
                    managed.consecutive_failures = 0
                    managed.saw_unavailable = False
                    managed.abnormal_http_drop = False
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
                    # Voice-stop friendly Strict mode: clean idle/paused transition unsubscribes quietly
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
        if managed is not None and managed.subscriber_id == subscriber_id:
            managed.abnormal_http_drop = False

    @callback
    def notify_stream_disconnected(
        self,
        entity_id: str,
        subscriber_id: str,
        *,
        abnormal: bool,
    ) -> None:
        """Handle unexpected HTTP socket drop (e.g. Wi-Fi micro-blip) in Strict/Aggressive modes."""
        managed = self._subscribers.get(entity_id)
        if (
            managed is None
            or managed.disarmed
            or managed.subscriber_id != subscriber_id
        ):
            return
        if abnormal:
            managed.abnormal_http_drop = True
            self._record_event(entity_id, "abnormal_http_drop")
            self._schedule_recovery(entity_id, reason="abnormal_http_socket_drop")

    @callback
    def _schedule_recovery(self, entity_id: str, *, reason: str) -> None:
        managed = self._subscribers.get(entity_id)
        if managed is None or managed.disarmed:
            return
        if managed.recovery_task is not None and not managed.recovery_task.done():
            return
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
        try:
            while True:
                managed = self._subscribers.get(entity_id)
                if managed is None or managed.disarmed:
                    return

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
                    _LOGGER.warning(
                        "Aether Noise watchdog exhausted %d retries for %s (reason=%s; possible Cast ISP/receiver outage). Disarming speaker.",
                        max_retries,
                        entity_id,
                        reason,
                    )
                    self._record_event(
                        entity_id,
                        "watchdog_disarmed_max_retries",
                        f"retries={max_retries}, reason={reason}",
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

                cursor = self.broadcaster.rotate_reconnect_token(
                    entity_id, fade_in_seconds=managed.fade_in_seconds
                )
                if cursor is None:
                    return
                managed.stream_token = cursor.stream_token
                saved_volume = managed.target_volume
                stream_url = self._build_signed_stream_url(cursor)

                try:
                    # 1. Mute speaker to 0.0 BEFORE play_media to defeat the Google Cast "bloop" chime
                    await self._async_set_speaker_volume(entity_id, 0.0)

                    # 2. Launch LIVE local WAV stream
                    await self._async_play_live_stream(entity_id, stream_url)

                    managed.reconnect_count += 1
                    self._total_reconnects += 1
                    self._record_event(
                        entity_id,
                        "reconnected_silently",
                        f"attempt={attempt}, reason={reason}",
                    )

                    # 3. Wait past the ~2 s Cast connection chime window at 0.0 volume
                    if self._chime_silence_seconds > 0.0:
                        await asyncio.sleep(self._chime_silence_seconds)

                    # 4. Smoothly ramp hardware volume back to saved target sleep volume over 6-8 s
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
                        await self._async_set_speaker_volume(
                            entity_id, saved_volume * frac
                        )
                        if step_delay > 0.0 and step_idx < steps:
                            await asyncio.sleep(step_delay)

                    managed.saw_unavailable = False
                    managed.abnormal_http_drop = False
                    managed.consecutive_failures = 0
                    managed.state = SubscriberState.PLAYING.value
                    self._emit_change()
                    return
                except asyncio.CancelledError:
                    raise
                except Exception as err:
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

        for eid in targets:
            managed = self._subscribers.get(eid)
            if managed is None:
                continue
            managed.disarmed = True
            managed.state = SubscriberState.FADING_OUT.value
            if managed.timer_task is not None and not managed.timer_task.done():
                if managed.timer_task is not asyncio.current_task():
                    managed.timer_task.cancel()
            if (
                managed.recovery_task is not None
                and not managed.recovery_task.done()
            ):
                managed.recovery_task.cancel()
            self.broadcaster.begin_fade_out(eid, clamped_fade)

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
        if managed is not None:
            managed.disarmed = True
            if managed.unsub_state_listener is not None:
                with suppress(Exception):
                    managed.unsub_state_listener()
                managed.unsub_state_listener = None
            current = asyncio.current_task()
            for task in (managed.timer_task, managed.recovery_task):
                if task is not None and not task.done() and task is not current:
                    task.cancel()

        self.broadcaster.unsubscribe_speaker(entity_id)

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
                for task in (managed.timer_task, managed.recovery_task):
                    if task is not None and not task.done() and task is not current:
                        task.cancel()
                        tasks_to_await.append(task)

            if tasks_to_await:
                await asyncio.gather(*tasks_to_await, return_exceptions=True)

            self.broadcaster.shutdown()
