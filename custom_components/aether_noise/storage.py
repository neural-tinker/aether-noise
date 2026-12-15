"""Station coordinator, `.storage/aether_noise` persistence, and real-time pub/sub."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress
import copy
from pathlib import Path
import re
import time
from typing import Any

from homeassistant.auth.models import User
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.storage import STORAGE_DIR, Store
from homeassistant.util import dt as dt_util

from .broadcast import SharedBroadcastManager
from .const import (
    BASE_TYPE_OPTIONS,
    CARD_SLUG,
    CONF_BASE_TYPE,
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_DEFAULT_SLEEP_VOLUME,
    CONF_FADE_IN_SECONDS,
    CONF_FREQUENCY_LEVEL,
    CONF_MAX_SUBSCRIBERS,
    CONF_NATURE_LAYER,
    CONF_NATURE_MIX,
    CONF_SLEEP_FREQUENCY,
    CONF_TELEMETRY_DRIFT,
    CONF_WARMTH,
    CONF_WATCHDOG_MAX_RETRIES,
    CONF_WATCHDOG_MODE,
    DEFAULT_GLOBAL_SETTINGS,
    DEFAULT_STATION_SETTINGS,
    DEFAULT_STOP_FADE_SECONDS,
    MAX_CARD_SETTINGS_ENTRIES,
    MAX_FADE_IN_SECONDS,
    MAX_FADE_OUT_MINUTES,
    MAX_FREQUENCY_LEVEL,
    MAX_MAX_SUBSCRIBERS,
    MAX_NATURE_MIX,
    MAX_SLEEP_VOLUME,
    MAX_TELEMETRY_DRIFT,
    MAX_WARMTH,
    MAX_WATCHDOG_RETRIES,
    MIN_FADE_IN_SECONDS,
    MIN_FADE_OUT_MINUTES,
    MIN_FREQUENCY_LEVEL,
    MIN_MAX_SUBSCRIBERS,
    MIN_NATURE_MIX,
    MIN_SLEEP_VOLUME,
    MIN_TELEMETRY_DRIFT,
    MIN_WARMTH,
    MIN_WATCHDOG_RETRIES,
    NATURE_LAYER_OPTIONS,
    SLEEP_FREQUENCY_OPTIONS,
    STORAGE_KEY,
    STORAGE_VERSION,
    StationStatus,
    WATCHDOG_MODE_OPTIONS,
)
from .engine import SoundscapeParams, clamp_float, warmth_to_alpha
from .telemetry import TelemetrySnapshot, async_snapshot_telemetry, compute_daily_seed
from .watchdog import SpeakerWatchdogManager

SAFE_ID_RE = re.compile(r"[^a-zA-Z0-9_:-]+")


def _now_ms() -> int:
    return int(time.time() * 1000)


def _sanitize_slot_id(raw: Any, fallback: str = "default") -> str:
    cleaned = SAFE_ID_RE.sub("_", str(raw or "").strip())[:80]
    return cleaned if cleaned else fallback


def _normalize_station_settings(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Validate and clamp station mixer & guardrail settings."""
    src = raw if isinstance(raw, dict) else {}
    out = dict(DEFAULT_STATION_SETTINGS)

    if src.get(CONF_BASE_TYPE) in BASE_TYPE_OPTIONS:
        out[CONF_BASE_TYPE] = str(src[CONF_BASE_TYPE])
    if CONF_WARMTH in src:
        out[CONF_WARMTH] = round(
            clamp_float(float(src[CONF_WARMTH]), MIN_WARMTH, MAX_WARMTH), 2
        )
    if src.get(CONF_NATURE_LAYER) in NATURE_LAYER_OPTIONS:
        out[CONF_NATURE_LAYER] = str(src[CONF_NATURE_LAYER])
    if CONF_NATURE_MIX in src:
        out[CONF_NATURE_MIX] = round(
            clamp_float(float(src[CONF_NATURE_MIX]), MIN_NATURE_MIX, MAX_NATURE_MIX), 2
        )
    if src.get(CONF_SLEEP_FREQUENCY) in SLEEP_FREQUENCY_OPTIONS:
        out[CONF_SLEEP_FREQUENCY] = str(src[CONF_SLEEP_FREQUENCY])
    if CONF_FREQUENCY_LEVEL in src:
        out[CONF_FREQUENCY_LEVEL] = round(
            clamp_float(
                float(src[CONF_FREQUENCY_LEVEL]),
                MIN_FREQUENCY_LEVEL,
                MAX_FREQUENCY_LEVEL,
            ),
            2,
        )
    if CONF_TELEMETRY_DRIFT in src:
        out[CONF_TELEMETRY_DRIFT] = round(
            clamp_float(
                float(src[CONF_TELEMETRY_DRIFT]),
                MIN_TELEMETRY_DRIFT,
                MAX_TELEMETRY_DRIFT,
            ),
            2,
        )
    if CONF_DEFAULT_SLEEP_VOLUME in src:
        out[CONF_DEFAULT_SLEEP_VOLUME] = round(
            clamp_float(
                float(src[CONF_DEFAULT_SLEEP_VOLUME]),
                MIN_SLEEP_VOLUME,
                MAX_SLEEP_VOLUME,
            ),
            2,
        )
    if CONF_FADE_IN_SECONDS in src:
        out[CONF_FADE_IN_SECONDS] = int(
            clamp_float(
                float(src[CONF_FADE_IN_SECONDS]),
                MIN_FADE_IN_SECONDS,
                MAX_FADE_IN_SECONDS,
            )
        )
    if CONF_DEFAULT_FADE_OUT_MINUTES in src:
        out[CONF_DEFAULT_FADE_OUT_MINUTES] = int(
            clamp_float(
                float(src[CONF_DEFAULT_FADE_OUT_MINUTES]),
                MIN_FADE_OUT_MINUTES,
                MAX_FADE_OUT_MINUTES,
            )
        )
    if src.get(CONF_WATCHDOG_MODE) in WATCHDOG_MODE_OPTIONS:
        out[CONF_WATCHDOG_MODE] = str(src[CONF_WATCHDOG_MODE])
    if CONF_WATCHDOG_MAX_RETRIES in src:
        out[CONF_WATCHDOG_MAX_RETRIES] = int(
            clamp_float(
                float(src[CONF_WATCHDOG_MAX_RETRIES]),
                MIN_WATCHDOG_RETRIES,
                MAX_WATCHDOG_RETRIES,
            )
        )
    if CONF_MAX_SUBSCRIBERS in src:
        out[CONF_MAX_SUBSCRIBERS] = int(
            clamp_float(
                float(src[CONF_MAX_SUBSCRIBERS]),
                MIN_MAX_SUBSCRIBERS,
                MAX_MAX_SUBSCRIBERS,
            )
        )
    return out


def _normalize_card_settings_map(raw_map: Any) -> dict[str, dict[str, Any]]:
    """Normalize bounded `card_settings` entries keyed by `<card_type>:<card_id>`."""
    if not isinstance(raw_map, dict):
        return {}
    normalized: dict[str, dict[str, Any]] = {}
    for raw_key, entry in raw_map.items():
        if not isinstance(entry, dict):
            continue
        card_type = _sanitize_slot_id(entry.get("card_type") or CARD_SLUG, CARD_SLUG)
        card_id = _sanitize_slot_id(
            entry.get("card_id")
            or (str(raw_key).split(":", 1)[1] if ":" in str(raw_key) else raw_key)
        )
        slot_key = f"{card_type}:{card_id}"
        settings = entry.get("settings")
        base_cfg = entry.get("base_config")
        normalized[slot_key] = {
            "card_type": card_type,
            "card_id": card_id,
            "updated_at": int(entry.get("updated_at") or _now_ms()),
            "settings": dict(settings) if isinstance(settings, dict) else {},
            "base_config": dict(base_cfg) if isinstance(base_cfg, dict) else {},
        }
    if len(normalized) > MAX_CARD_SETTINGS_ENTRIES:
        keep = set(
            sorted(
                normalized.keys(),
                key=lambda k: int(normalized[k].get("updated_at") or 0),
                reverse=True,
            )[:MAX_CARD_SETTINGS_ENTRIES]
        )
        normalized = {k: v for k, v in normalized.items() if k in keep}
    return normalized


async def async_remove_all_storage(hass: HomeAssistant) -> None:
    """Completely remove `.storage/aether_noise` on integration removal."""
    store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    with suppress(Exception):
        await store.async_remove()
    json_path = Path(hass.config.path(STORAGE_DIR, STORAGE_KEY))
    await hass.async_add_executor_job(lambda: json_path.unlink(missing_ok=True))


class AetherNoiseStationCoordinator:
    """Central runtime coordinator linking ConfigEntry, Store, Broadcaster, Watchdog, Entities, and WS."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry | None = None,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._lock = asyncio.Lock()
        self._loaded = False
        self._listeners: set[Callable[[], None]] = set()
        self._processed_ops: deque[str] = deque(maxlen=256)
        self._unsub_pulse: Callable[[], None] | None = None

        self._reroll_offset: int = 0
        self._reroll_date_iso: str = dt_util.now().date().isoformat()
        self._last_snapshot: TelemetrySnapshot | None = None

        self._data: dict[str, Any] = {
            "schema_version": STORAGE_VERSION,
            "revision": 1,
            "global_settings": dict(DEFAULT_GLOBAL_SETTINGS),
            "station_settings": dict(DEFAULT_STATION_SETTINGS),
            "card_settings": {},
            "processed_ops": [],
        }

        self.broadcaster = SharedBroadcastManager()
        self.watchdog = SpeakerWatchdogManager(
            hass,
            self.broadcaster,
            on_state_change=self._handle_runtime_state_change,
            on_wake_snapshot=self._async_wake_telemetry_params,
        )
        self.watchdog.set_config_getter(self.get_merged_config)

    def attach_entry(self, entry: ConfigEntry) -> None:
        """Bind or update the active ConfigEntry and sync option overrides."""
        self.entry = entry
        entry_merged = {**dict(entry.data), **dict(entry.options)}
        current = dict(self._data["station_settings"])
        for opt_key in (
            CONF_DEFAULT_SLEEP_VOLUME,
            CONF_FADE_IN_SECONDS,
            CONF_DEFAULT_FADE_OUT_MINUTES,
            CONF_WATCHDOG_MODE,
            CONF_WATCHDOG_MAX_RETRIES,
            CONF_MAX_SUBSCRIBERS,
        ):
            if opt_key in entry_merged and entry_merged[opt_key] is not None:
                current[opt_key] = entry_merged[opt_key]
        self._data["station_settings"] = _normalize_station_settings(current)

    def get_merged_config(self) -> dict[str, Any]:
        """Return merged ConfigEntry data/options + live station settings."""
        merged: dict[str, Any] = {}
        if self.entry is not None:
            merged.update(dict(self.entry.data))
            merged.update(dict(self.entry.options))
        merged.update(self._data["station_settings"])
        return merged

    async def async_load(self) -> None:
        """Load persisted `.storage/aether_noise` settings once and compute initial preview snapshot."""
        if self._loaded:
            return
        async with self._lock:
            if self._loaded:
                return
            stored = await self._store.async_load()
            if isinstance(stored, dict):
                g_settings = dict(DEFAULT_GLOBAL_SETTINGS)
                if isinstance(stored.get("global_settings"), dict):
                    g_settings.update(stored["global_settings"])
                st_settings = _normalize_station_settings(
                    stored.get("station_settings")
                )
                card_settings = _normalize_card_settings_map(
                    stored.get("card_settings")
                )
                ops = [
                    str(op)
                    for op in (stored.get("processed_ops") or [])
                    if isinstance(op, str)
                ][-256:]
                self._processed_ops = deque(ops, maxlen=256)
                self._data = {
                    "schema_version": STORAGE_VERSION,
                    "revision": int(stored.get("revision") or 1),
                    "global_settings": g_settings,
                    "station_settings": st_settings,
                    "card_settings": card_settings,
                    "processed_ops": list(self._processed_ops),
                }
            if self.entry is not None:
                self.attach_entry(self.entry)
            self._loaded = True

        await self.async_refresh_telemetry_preview()

    async def _async_wake_telemetry_params(self) -> SoundscapeParams:
        """Snapshot daily telemetry once when the broadcast wakes from dormant state."""
        today_iso = dt_util.now().date().isoformat()
        if self._reroll_date_iso != today_iso:
            self._reroll_date_iso = today_iso
            self._reroll_offset = 0
        snapshot = await async_snapshot_telemetry(
            self.hass,
            self.get_merged_config(),
            self._data["station_settings"],
            reroll_offset=self._reroll_offset,
        )
        self._last_snapshot = snapshot
        self._ensure_pulse_timer()
        return snapshot.effective_params

    async def async_refresh_telemetry_preview(
        self, *, telemetry_drift_override: float | None = None
    ) -> TelemetrySnapshot:
        """Compute tonight's deterministic seed and effective parameters without waking DSP."""
        today_iso = dt_util.now().date().isoformat()
        if self._reroll_date_iso != today_iso:
            self._reroll_date_iso = today_iso
            self._reroll_offset = 0
        snapshot = await async_snapshot_telemetry(
            self.hass,
            self.get_merged_config(),
            self._data["station_settings"],
            reroll_offset=self._reroll_offset,
            telemetry_drift_override=telemetry_drift_override,
        )
        if telemetry_drift_override is None:
            self._last_snapshot = snapshot
        return snapshot

    @callback
    def _ensure_pulse_timer(self) -> None:
        """Run a 2 s diagnostic health update timer ONLY while actively broadcasting."""
        from datetime import timedelta

        if self.broadcaster.is_broadcasting:
            if self._unsub_pulse is None:
                self._unsub_pulse = async_track_time_interval(
                    self.hass,
                    self._handle_pulse_tick,
                    timedelta(seconds=2),
                )
        elif self._unsub_pulse is not None:
            with suppress(Exception):
                self._unsub_pulse()
            self._unsub_pulse = None

    @callback
    def _handle_pulse_tick(self, _now: Any) -> None:
        if not self.broadcaster.is_broadcasting:
            self._ensure_pulse_timer()
        self._notify_subscribers()

    @callback
    def _handle_runtime_state_change(self) -> None:
        self._ensure_pulse_timer()
        self._notify_subscribers()

    @callback
    def async_subscribe(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Subscribe an entity or WebSocket callback to station updates."""
        self._listeners.add(listener)

        @callback
        def _unsub() -> None:
            self._listeners.discard(listener)

        return _unsub

    @callback
    def _notify_subscribers(self) -> None:
        for listener in list(self._listeners):
            listener()

    @property
    def station_settings(self) -> dict[str, Any]:
        """Return a copy of current station mixer & guardrail parameters."""
        return dict(self._data["station_settings"])

    @property
    def last_snapshot(self) -> TelemetrySnapshot | None:
        """Return the most recent resolved TelemetrySnapshot."""
        return self._last_snapshot

    def get_station_status_payload(self) -> dict[str, Any]:
        """Build the unified live station status dictionary for sensors, card UI, and diagnostics."""
        st = self._data["station_settings"]
        is_bcast = self.broadcaster.is_broadcasting
        snap = self._last_snapshot
        today_seed = (
            snap.seed
            if snap is not None
            else compute_daily_seed(dt_util.now().date(), self._reroll_offset)
        )
        eff_params = (
            self.broadcaster.effective_params
            if is_bcast
            else (
                snap.effective_params
                if snap is not None
                else SoundscapeParams(
                    seed=today_seed,
                    base_type=st[CONF_BASE_TYPE],
                    warmth=st[CONF_WARMTH],
                    nature_layer=st[CONF_NATURE_LAYER],
                    nature_mix=st[CONF_NATURE_MIX],
                    sleep_frequency=st[CONF_SLEEP_FREQUENCY],
                    frequency_level=st[CONF_FREQUENCY_LEVEL],
                )
            )
        )
        active_speakers = self.watchdog.active_speakers
        return {
            "status": (
                StationStatus.BROADCASTING.value
                if is_bcast
                else StationStatus.DORMANT.value
            ),
            "is_broadcasting": is_bcast,
            "base_type": st[CONF_BASE_TYPE],
            "warmth": st[CONF_WARMTH],
            "nature_layer": st[CONF_NATURE_LAYER],
            "nature_mix": st[CONF_NATURE_MIX],
            "sleep_frequency": st[CONF_SLEEP_FREQUENCY],
            "frequency_level": st[CONF_FREQUENCY_LEVEL],
            "telemetry_drift": st[CONF_TELEMETRY_DRIFT],
            "default_sleep_volume": st[CONF_DEFAULT_SLEEP_VOLUME],
            "fade_in_seconds": st[CONF_FADE_IN_SECONDS],
            "default_fade_out_minutes": st[CONF_DEFAULT_FADE_OUT_MINUTES],
            "watchdog_mode": st[CONF_WATCHDOG_MODE],
            "watchdog_max_retries": st[CONF_WATCHDOG_MAX_RETRIES],
            "max_subscribers": st[CONF_MAX_SUBSCRIBERS],
            "daily_seed": eff_params.seed,
            "reroll_offset": self._reroll_offset,
            "noise_alpha": round(
                float(eff_params.noise_alpha or warmth_to_alpha(eff_params.warmth)),
                4,
            ),
            "buffer_seconds": self.broadcaster.buffer_seconds,
            "lifeboat_active": self.broadcaster.lifeboat_active,
            "subscriber_count": len(active_speakers),
            "active_speakers": active_speakers,
            "subscribers": self.watchdog.subscribers_public,
            "watchdog_reconnects": self.watchdog.total_reconnects,
            "last_error": self.watchdog.last_error,
            "telemetry_summary": dict(snap.telemetry_inputs) if snap else {},
            "effective_params": eff_params.to_dict(),
        }

    def get_state_for_user(self, _user_id: str | None = None) -> dict[str, Any]:
        """Return full JSON-serializable state for WebSocket `get_state` and `subscribe`."""
        return {
            "revision": self._data["revision"],
            "global_settings": copy.deepcopy(self._data["global_settings"]),
            "station": self.get_station_status_payload(),
            "card_settings": copy.deepcopy(self._data.get("card_settings", {})),
        }

    async def async_update_station_parameters(
        self, updates: dict[str, Any]
    ) -> dict[str, Any]:
        """Update one or more station mixer/guardrail parameters and hot-sync active DSP."""
        await self.async_load()
        async with self._lock:
            merged = dict(self._data["station_settings"])
            merged.update(updates)
            self._data["station_settings"] = _normalize_station_settings(merged)
            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)

        snap = await self.async_refresh_telemetry_preview()
        if self.broadcaster.is_broadcasting:
            self.broadcaster.update_params(snap.effective_params)
        self._notify_subscribers()
        return self.get_station_status_payload()

    async def async_reroll_seed(self) -> TelemetrySnapshot:
        """Advance tonight's deterministic seed offset and hot-update active DSP if awake."""
        await self.async_load()
        today_iso = dt_util.now().date().isoformat()
        if self._reroll_date_iso != today_iso:
            self._reroll_date_iso = today_iso
            self._reroll_offset = 1
        else:
            self._reroll_offset += 1

        snap = await self.async_refresh_telemetry_preview()
        if self.broadcaster.is_broadcasting:
            self.broadcaster.update_params(snap.effective_params)
        self._notify_subscribers()
        return snap

    async def async_mutate(
        self,
        *,
        user: User | None,
        action: str,
        payload: dict[str, Any],
        op_id: str | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Execute an ACL-checked WebSocket mutation from the bundled Lovelace card."""
        await self.async_load()
        user_id = user.id if user else None
        is_admin = bool(user and user.is_admin)
        admin_locked = bool(
            self._data["global_settings"].get("admin_control_only", False)
        )

        if op_id and op_id in self._processed_ops:
            return (
                self.get_state_for_user(user_id),
                {"deduplicated": True, "op_id": op_id},
            )

        meta: dict[str, Any] = {}

        if action == "update_global_settings":
            if not is_admin:
                raise Unauthorized
            async with self._lock:
                if "admin_control_only" in payload:
                    self._data["global_settings"]["admin_control_only"] = bool(
                        payload["admin_control_only"]
                    )
                self._data["revision"] = int(self._data["revision"]) + 1
                self._record_op_locked(op_id)
                await self._store.async_save(self._data)
            self._notify_subscribers()
            return self.get_state_for_user(user_id), {"revision": self._data["revision"]}

        if admin_locked and not is_admin:
            raise Unauthorized

        if action == "update_card_settings":
            async with self._lock:
                card_type = _sanitize_slot_id(
                    payload.get("card_type") or CARD_SLUG, CARD_SLUG
                )
                card_id = _sanitize_slot_id(payload.get("card_id") or "default")
                slot_key = f"{card_type}:{card_id}"
                raw_settings = payload.get("settings")
                raw_base = payload.get("base_config")
                card_map = self._data.setdefault("card_settings", {})
                card_map[slot_key] = {
                    "card_type": card_type,
                    "card_id": card_id,
                    "updated_at": _now_ms(),
                    "settings": (
                        dict(raw_settings) if isinstance(raw_settings, dict) else {}
                    ),
                    "base_config": (
                        dict(raw_base) if isinstance(raw_base, dict) else {}
                    ),
                }
                if len(card_map) > MAX_CARD_SETTINGS_ENTRIES:
                    oldest_keys = sorted(
                        card_map.keys(),
                        key=lambda k: int(card_map[k].get("updated_at") or 0),
                    )[: len(card_map) - MAX_CARD_SETTINGS_ENTRIES]
                    for old_key in oldest_keys:
                        card_map.pop(old_key, None)
                self._data["revision"] = int(self._data["revision"]) + 1
                self._record_op_locked(op_id)
                await self._store.async_save(self._data)
            self._notify_subscribers()
            return self.get_state_for_user(user_id), {"revision": self._data["revision"]}

        if action == "update_mixer":
            allowed_keys = {
                CONF_BASE_TYPE,
                CONF_WARMTH,
                CONF_NATURE_LAYER,
                CONF_NATURE_MIX,
                CONF_SLEEP_FREQUENCY,
                CONF_FREQUENCY_LEVEL,
                CONF_TELEMETRY_DRIFT,
                CONF_DEFAULT_SLEEP_VOLUME,
                CONF_DEFAULT_FADE_OUT_MINUTES,
                CONF_WATCHDOG_MODE,
            }
            filtered = {k: v for k, v in payload.items() if k in allowed_keys}
            if not filtered:
                raise ValueError("No valid station mixer fields supplied")
            await self.async_update_station_parameters(filtered)
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), {"revision": self._data["revision"]}

        if action == "reroll_seed":
            snap = await self.async_reroll_seed()
            meta["seed"] = snap.seed
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "preview_soundscape":
            drift_ov = payload.get("telemetry_drift")
            snap = await self.async_refresh_telemetry_preview(
                telemetry_drift_override=(
                    float(drift_ov) if drift_ov is not None else None
                )
            )
            meta["preview"] = snap.to_dict()
            return self.get_state_for_user(user_id), meta

        if action == "start_speakers":
            raw_targets = payload.get("entity_ids") or payload.get("entity_id") or []
            if isinstance(raw_targets, str):
                raw_targets = [raw_targets]
            if not isinstance(raw_targets, list):
                raise ValueError("entity_ids must be a list of media_player entity IDs")
            try:
                started = await self.watchdog.async_start_speakers(
                    [str(x) for x in raw_targets],
                    sleep_volume=(
                        float(payload["sleep_volume"])
                        if payload.get("sleep_volume") is not None
                        else None
                    ),
                    duration_minutes=(
                        int(payload["duration_minutes"])
                        if payload.get("duration_minutes") is not None
                        else None
                    ),
                    fade_in_seconds=(
                        int(payload["fade_in_seconds"])
                        if payload.get("fade_in_seconds") is not None
                        else None
                    ),
                    watchdog_mode=(
                        str(payload["watchdog_mode"])
                        if payload.get("watchdog_mode")
                        else None
                    ),
                )
            except HomeAssistantError as err:
                raise ValueError(str(err)) from err
            meta["started"] = started
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "stop_speakers":
            raw_targets = payload.get("entity_ids") or payload.get("entity_id")
            targets_list: list[str] | None = None
            if isinstance(raw_targets, str) and raw_targets.strip():
                targets_list = [raw_targets.strip()]
            elif isinstance(raw_targets, list) and raw_targets:
                targets_list = [str(x) for x in raw_targets]
            fade_sec = float(
                payload.get("fade_out_seconds", DEFAULT_STOP_FADE_SECONDS)
            )
            stopped = await self.watchdog.async_stop_speakers(
                targets_list, fade_out_seconds=fade_sec
            )
            meta["stopped"] = stopped
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        raise ValueError(f"Unsupported mutation action: {action}")

    def _record_op_locked(self, op_id: str | None) -> None:
        if op_id:
            self._processed_ops.append(op_id)
            self._data["processed_ops"] = list(self._processed_ops)

    async def async_unload(self) -> None:
        """Stop pulse timer, tear down watchdogs and DSP worker thread, and detach listeners."""
        if self._unsub_pulse is not None:
            with suppress(Exception):
                self._unsub_pulse()
            self._unsub_pulse = None
        await self.watchdog.async_shutdown()
        self._listeners.clear()
