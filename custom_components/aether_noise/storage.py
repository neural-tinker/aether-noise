"""Station coordinator, `.storage/aether_noise` persistence, and real-time pub/sub."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress
import copy
from pathlib import Path
import re
import secrets
import shutil
import time
from typing import Any

from homeassistant.auth.models import User
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_DOMAIN, ATTR_SERVICE, EVENT_SERVICE_REGISTERED
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.service import async_set_service_schema
from homeassistant.helpers.storage import STORAGE_DIR, Store
from homeassistant.util import dt as dt_util

from .broadcast import SharedBroadcastManager
from .const import (
    ACTIVE_NATURE_SOURCES,
    BASE_TYPE_OPTIONS,
    BaseType,
    CARD_SLUG,
    CONF_BASE_TYPE,
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_FADE_IN_SECONDS,
    CONF_FAN_MIX,
    CONF_FREQUENCY_LEVEL,
    CONF_MAX_SUBSCRIBERS,
    CONF_NATURE_LAYER,
    CONF_NATURE_LAYERS,
    CONF_NATURE_LEVELS,
    CONF_NATURE_MIX,
    CONF_SLEEP_FREQUENCY,
    CONF_TELEMETRY_DRIFT,
    CONF_WARMTH,
    CONF_WATCHDOG_MAX_RETRIES,
    CONF_WATCHDOG_MODE,
    DEFAULT_FAN_MIX,
    DEFAULT_GLOBAL_SETTINGS,
    DEFAULT_NATURE_LEVELS,
    DEFAULT_PRESET_ID,
    DEFAULT_PRESET_NAME,
    DEFAULT_PRESET_SETTINGS,
    DEFAULT_STATION_SETTINGS,
    DEFAULT_STOP_FADE_SECONDS,
    DOMAIN,
    EXPORT_BITRATE_OPTIONS,
    EXPORT_DEFAULT_BITRATE_KBPS,
    EXPORT_DEFAULT_DURATION_SECONDS,
    EXPORT_DOWNLOAD_FILENAME,
    EXPORT_MAX_DURATION_MINUTES,
    EXPORT_MIN_DURATION_MINUTES,
    EXPORT_URL_PATH,
    LEGACY_NATURE_ALIASES,
    MAX_CARD_SETTINGS_ENTRIES,
    MAX_FADE_IN_SECONDS,
    MAX_FADE_OUT_MINUTES,
    MAX_FAN_MIX,
    MAX_FREQUENCY_LEVEL,
    MAX_MAX_SUBSCRIBERS,
    MAX_NATURE_MIX,
    MAX_PRESET_NAME_LENGTH,
    MAX_PRESETS,
    MAX_PREVIEW_CACHE_ENTRIES,
    MAX_TELEMETRY_DRIFT,
    MAX_WARMTH,
    MAX_WATCHDOG_RETRIES,
    MIN_FADE_IN_SECONDS,
    MIN_FADE_OUT_MINUTES,
    MIN_FAN_MIX,
    MIN_FREQUENCY_LEVEL,
    MIN_MAX_SUBSCRIBERS,
    MIN_NATURE_MIX,
    MIN_TELEMETRY_DRIFT,
    MIN_WARMTH,
    MIN_WATCHDOG_RETRIES,
    NATURE_LAYER_OPTIONS,
    NatureLayer,
    PRESET_MIXER_KEYS,
    PREVIEW_DURATION_SECONDS,
    PREVIEW_SIGN_EXPIRATION_SECONDS,
    SERVICE_START,
    SLEEP_FREQUENCY_OPTIONS,
    STORAGE_KEY,
    STORAGE_VERSION,
    StationStatus,
    WATCHDOG_MODE_OPTIONS,
    build_start_ui_description,
)
from .engine import (
    SoundscapeParams,
    build_preview_wav_bytes,
    clamp_float,
    warmth_to_alpha,
)
from .export import OfflineExportManager, resolve_export_dir
from .telemetry import TelemetrySnapshot, async_snapshot_telemetry, compute_daily_seed
from .watchdog import SpeakerWatchdogManager

SAFE_ID_RE = re.compile(r"[^a-zA-Z0-9_:-]+")
PRESET_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _now_ms() -> int:
    return int(time.time() * 1000)


def _sanitize_slot_id(raw: Any, fallback: str = "default") -> str:
    cleaned = SAFE_ID_RE.sub("_", str(raw or "").strip())[:80]
    return cleaned if cleaned else fallback


def _clean_preset_name(raw_name: Any) -> str:
    """Validate and normalize a user-supplied preset display name."""
    cleaned = " ".join(str(raw_name or "").strip().split())
    if not cleaned:
        raise ValueError("Preset name cannot be empty.")
    if len(cleaned) > MAX_PRESET_NAME_LENGTH:
        raise ValueError(
            f"Preset name must be {MAX_PRESET_NAME_LENGTH} characters or fewer."
        )
    return cleaned


def _generate_preset_id(name: str, existing_ids: set[str]) -> str:
    """Create a deterministic collision-free preset ID from a display name."""
    slug = PRESET_SLUG_RE.sub("_", name.strip().lower()).strip("_")[:36] or "custom"
    base_id = f"preset_{slug}"
    if base_id not in existing_ids and base_id != DEFAULT_PRESET_ID:
        return base_id
    for _ in range(16):
        cand = f"{base_id}_{secrets.token_hex(2)}"
        if cand not in existing_ids and cand != DEFAULT_PRESET_ID:
            return cand
    return f"preset_{secrets.token_hex(6)}"


def _normalize_station_settings(
    raw: dict[str, Any] | None,
    *,
    explicit_updates: set[str] | None = None,
) -> dict[str, Any]:
    """Validate and clamp station mixer & guardrail settings."""
    src = raw if isinstance(raw, dict) else {}
    changed = explicit_updates or set()
    out = copy.deepcopy(DEFAULT_STATION_SETTINGS)

    if src.get(CONF_BASE_TYPE) in BASE_TYPE_OPTIONS:
        out[CONF_BASE_TYPE] = str(src[CONF_BASE_TYPE])
    if CONF_WARMTH in src:
        out[CONF_WARMTH] = round(
            clamp_float(float(src[CONF_WARMTH]), MIN_WARMTH, MAX_WARMTH), 2
        )
    if CONF_FAN_MIX in src:
        out[CONF_FAN_MIX] = round(
            clamp_float(float(src[CONF_FAN_MIX]), MIN_FAN_MIX, MAX_FAN_MIX), 2
        )

    raw_layer = str(src.get(CONF_NATURE_LAYER) or out[CONF_NATURE_LAYER]).strip().lower()
    raw_layer = LEGACY_NATURE_ALIASES.get(raw_layer, raw_layer)
    if raw_layer in NATURE_LAYER_OPTIONS:
        out[CONF_NATURE_LAYER] = raw_layer

    norm_levels = {
        key: float(DEFAULT_NATURE_LEVELS[key]) for key in ACTIVE_NATURE_SOURCES
    }
    raw_levels = src.get(CONF_NATURE_LEVELS)
    if isinstance(raw_levels, dict):
        if (
            "rain_thunder" in raw_levels
            and NatureLayer.THUNDER.value not in raw_levels
        ):
            norm_levels[NatureLayer.THUNDER.value] = round(
                clamp_float(
                    float(raw_levels["rain_thunder"]),
                    MIN_NATURE_MIX,
                    MAX_NATURE_MIX,
                ),
                2,
            )
        for key in ACTIVE_NATURE_SOURCES:
            if key in raw_levels and raw_levels[key] is not None:
                norm_levels[key] = round(
                    clamp_float(
                        float(raw_levels[key]),
                        MIN_NATURE_MIX,
                        MAX_NATURE_MIX,
                    ),
                    2,
                )

    raw_layers = src.get(CONF_NATURE_LAYERS)
    if CONF_NATURE_LAYER in changed and CONF_NATURE_LAYERS not in changed:
        norm_layers = (
            []
            if out[CONF_NATURE_LAYER] == NatureLayer.NONE.value
            else [str(out[CONF_NATURE_LAYER])]
        )
    elif isinstance(raw_layers, (list, tuple)):
        norm_layers = []
        for item in raw_layers:
            mapped = LEGACY_NATURE_ALIASES.get(
                str(item or "").strip().lower(),
                str(item or "").strip().lower(),
            )
            if mapped in ACTIVE_NATURE_SOURCES and mapped not in norm_layers:
                norm_layers.append(mapped)
        if norm_layers:
            if out[CONF_NATURE_LAYER] not in norm_layers:
                out[CONF_NATURE_LAYER] = norm_layers[0]
        else:
            out[CONF_NATURE_LAYER] = NatureLayer.NONE.value
    else:
        norm_layers = (
            []
            if out[CONF_NATURE_LAYER] == NatureLayer.NONE.value
            else [str(out[CONF_NATURE_LAYER])]
        )

    if CONF_NATURE_MIX in src:
        out[CONF_NATURE_MIX] = round(
            clamp_float(float(src[CONF_NATURE_MIX]), MIN_NATURE_MIX, MAX_NATURE_MIX), 2
        )

    if CONF_NATURE_MIX in changed and CONF_NATURE_LEVELS not in changed and norm_layers:
        if len(norm_layers) == 1:
            norm_levels[norm_layers[0]] = float(out[CONF_NATURE_MIX])
        else:
            cur_max = max(norm_levels[k] for k in norm_layers)
            if cur_max <= 1e-3:
                for key in norm_layers:
                    norm_levels[key] = float(out[CONF_NATURE_MIX])
            else:
                scale = float(out[CONF_NATURE_MIX]) / cur_max
                for key in norm_layers:
                    norm_levels[key] = round(
                        clamp_float(norm_levels[key] * scale, MIN_NATURE_MIX, MAX_NATURE_MIX),
                        2,
                    )
    elif not isinstance(raw_levels, dict) and norm_layers:
        for key in norm_layers:
            norm_levels[key] = float(out[CONF_NATURE_MIX])
    elif norm_layers:
        out[CONF_NATURE_MIX] = round(max(norm_levels[k] for k in norm_layers), 2)

    out[CONF_NATURE_LAYERS] = norm_layers
    out[CONF_NATURE_LEVELS] = norm_levels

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


def _extract_preset_mixer_settings(
    raw: dict[str, Any] | None,
    *,
    explicit_updates: set[str] | None = None,
) -> dict[str, Any]:
    """Extract normalized 4-section soundscape mixer fields for a preset."""
    normalized = _normalize_station_settings(raw, explicit_updates=explicit_updates)
    return {key: copy.deepcopy(normalized[key]) for key in PRESET_MIXER_KEYS}


def _build_default_preset_entry() -> dict[str, Any]:
    """Build the immutable, undeletable factory Default preset entry."""
    return {
        "id": DEFAULT_PRESET_ID,
        "name": DEFAULT_PRESET_NAME,
        "builtin": True,
        "updated_at": 0,
        "settings": _extract_preset_mixer_settings(DEFAULT_PRESET_SETTINGS),
    }


def _preset_mixer_matches(
    mixer_a: dict[str, Any] | None,
    mixer_b: dict[str, Any] | None,
) -> bool:
    """Return True when two mixer dictionaries represent the same active 4-section soundscape."""
    a = _extract_preset_mixer_settings(mixer_a)
    b = _extract_preset_mixer_settings(mixer_b)

    if a[CONF_BASE_TYPE] != b[CONF_BASE_TYPE]:
        return False
    if a[CONF_BASE_TYPE] != BaseType.NONE.value:
        if abs(float(a[CONF_WARMTH]) - float(b[CONF_WARMTH])) > 0.05:
            return False
    if a[CONF_BASE_TYPE] == BaseType.NOISE_FAN_BLEND.value:
        if abs(float(a[CONF_FAN_MIX]) - float(b[CONF_FAN_MIX])) > 0.05:
            return False

    a_layers = list(a[CONF_NATURE_LAYERS])
    b_layers = list(b[CONF_NATURE_LAYERS])
    if sorted(a_layers) != sorted(b_layers):
        return False
    for layer_key in a_layers:
        a_lvl = float(a[CONF_NATURE_LEVELS].get(layer_key, 0.0))
        b_lvl = float(b[CONF_NATURE_LEVELS].get(layer_key, 0.0))
        if abs(a_lvl - b_lvl) > 0.05:
            return False

    if a[CONF_SLEEP_FREQUENCY] != b[CONF_SLEEP_FREQUENCY]:
        return False
    if a[CONF_SLEEP_FREQUENCY] != "off":
        if abs(float(a[CONF_FREQUENCY_LEVEL]) - float(b[CONF_FREQUENCY_LEVEL])) > 0.05:
            return False

    if abs(float(a[CONF_TELEMETRY_DRIFT]) - float(b[CONF_TELEMETRY_DRIFT])) > 0.05:
        return False
    return True


def _normalize_presets_list(raw_list: Any) -> list[dict[str, Any]]:
    """Normalize persisted presets, guaranteeing the read-only factory Default preset first."""
    default_entry = _build_default_preset_entry()
    presets: list[dict[str, Any]] = [default_entry]
    seen_ids: set[str] = {DEFAULT_PRESET_ID}
    seen_names: set[str] = {DEFAULT_PRESET_NAME.lower()}

    if not isinstance(raw_list, list):
        return presets

    for item in raw_list:
        if not isinstance(item, dict):
            continue
        if len(presets) >= MAX_PRESETS:
            break
        raw_id = _sanitize_slot_id(item.get("id"), "")
        if not raw_id or raw_id.lower() == DEFAULT_PRESET_ID or item.get("builtin") is True:
            continue
        try:
            clean_name = _clean_preset_name(item.get("name"))
        except ValueError:
            continue
        name_lower = clean_name.lower()
        if name_lower in seen_names:
            continue
        preset_id = raw_id if raw_id not in seen_ids else _generate_preset_id(clean_name, seen_ids)
        seen_ids.add(preset_id)
        seen_names.add(name_lower)
        raw_settings = item.get("settings")
        presets.append(
            {
                "id": preset_id,
                "name": clean_name,
                "builtin": False,
                "updated_at": int(item.get("updated_at") or _now_ms()),
                "settings": _extract_preset_mixer_settings(
                    raw_settings if isinstance(raw_settings, dict) else None
                ),
            }
        )
    return presets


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
    """Completely remove `.storage/aether_noise` and `.storage/aether_noise_exports` on integration removal."""
    store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    with suppress(Exception):
        await store.async_remove()
    json_path = Path(hass.config.path(STORAGE_DIR, STORAGE_KEY))
    export_dir = resolve_export_dir(hass)

    def _cleanup_disk() -> None:
        json_path.unlink(missing_ok=True)
        shutil.rmtree(export_dir, ignore_errors=True)

    await hass.async_add_executor_job(_cleanup_disk)


class AetherNoiseStationCoordinator:
    """Central runtime coordinator linking ConfigEntry, Store, Broadcaster, Watchdog, Exporter, Entities, and WS."""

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

        # Transient one-time `aether_noise.random` session state (never persisted to `.storage`)
        self._ephemeral_mixer: dict[str, Any] | None = None
        self._ephemeral_params: SoundscapeParams | None = None

        # Short-TTL bounded browser/Companion App preview WAV clips (`preview_id -> (expires_mono, wav_bytes)`)
        self._preview_cache: dict[str, tuple[float, bytes]] = {}

        self._data: dict[str, Any] = {
            "schema_version": STORAGE_VERSION,
            "revision": 1,
            "global_settings": dict(DEFAULT_GLOBAL_SETTINGS),
            "station_settings": dict(DEFAULT_STATION_SETTINGS),
            "presets": [_build_default_preset_entry()],
            "active_preset_id": DEFAULT_PRESET_ID,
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
        self.exporter = OfflineExportManager(
            hass,
            on_change=self._notify_subscribers,
        )

    @property
    def random_override_active(self) -> bool:
        """Return True while an ephemeral `aether_noise.random` stream session is active."""
        return bool(
            self.broadcaster.is_broadcasting
            and self._ephemeral_mixer is not None
            and self._ephemeral_params is not None
        )

    def _clear_ephemeral_override_if_dormant(self) -> None:
        """Revert transient `aether_noise.random` overrides as soon as streaming stops."""
        if not self.broadcaster.is_broadcasting:
            self._ephemeral_mixer = None
            self._ephemeral_params = None

    def get_preview_wav(self, preview_id: str) -> bytes | None:
        """Return cached finite preview WAV bytes if present and unexpired."""
        now = time.monotonic()
        expired = [k for k, (exp, _) in self._preview_cache.items() if now >= exp]
        for k in expired:
            self._preview_cache.pop(k, None)
        entry = self._preview_cache.get(preview_id)
        if entry is None:
            return None
        return entry[1]

    async def async_create_preview_clip(self, params: SoundscapeParams) -> str:
        """Synthesize a 12 s seamless 3-layer preview WAV clip in an executor job and cache briefly."""
        wav_bytes = await self.hass.async_add_executor_job(
            build_preview_wav_bytes,
            SoundscapeParams(**params.to_dict()),
            PREVIEW_DURATION_SECONDS,
        )
        now = time.monotonic()
        expired = [k for k, (exp, _) in self._preview_cache.items() if now >= exp]
        for k in expired:
            self._preview_cache.pop(k, None)

        while len(self._preview_cache) >= MAX_PREVIEW_CACHE_ENTRIES:
            oldest_key = min(
                self._preview_cache.keys(),
                key=lambda k: self._preview_cache[k][0],
            )
            self._preview_cache.pop(oldest_key, None)

        preview_id = secrets.token_hex(16)
        self._preview_cache[preview_id] = (
            now + PREVIEW_SIGN_EXPIRATION_SECONDS + 30.0,
            wav_bytes,
        )
        return f"/api/aether_noise/preview/{preview_id}.wav"

    def attach_entry(self, entry: ConfigEntry) -> None:
        """Bind or update the active ConfigEntry and sync option overrides."""
        self.entry = entry
        entry_merged = {**dict(entry.data), **dict(entry.options)}
        current = dict(self._data["station_settings"])
        for opt_key in (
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

    @callback
    def refresh_start_service_schema(self, *, notify_clients: bool = False) -> None:
        """Synchronize `aether_noise.start` preset dropdown options with saved presets."""
        with suppress(Exception):
            if self.hass.services.has_service(DOMAIN, SERVICE_START):
                async_set_service_schema(
                    self.hass,
                    DOMAIN,
                    SERVICE_START,
                    build_start_ui_description(self.preset_names),
                )
                if notify_clients:
                    self.hass.bus.async_fire(
                        EVENT_SERVICE_REGISTERED,
                        {ATTR_DOMAIN: DOMAIN, ATTR_SERVICE: SERVICE_START},
                    )

    @property
    def presets(self) -> list[dict[str, Any]]:
        """Return a deep copy of all presets (undeletable factory Default always first)."""
        raw = self._data.get("presets")
        normalized = _normalize_presets_list(raw)
        return copy.deepcopy(normalized)

    @property
    def preset_names(self) -> list[str]:
        """Return ordered display names of all presets."""
        return [str(item["name"]) for item in self.presets]

    @property
    def active_preset_id(self) -> str:
        """Return the currently selected preset ID (falling back to `default`)."""
        cand = str(self._data.get("active_preset_id") or DEFAULT_PRESET_ID).strip()
        for item in self._data.get("presets") or []:
            if isinstance(item, dict) and item.get("id") == cand:
                return cand
        return DEFAULT_PRESET_ID

    def get_active_preset_entry(self) -> dict[str, Any]:
        """Return the active preset dictionary (always valid, falling back to `Default`)."""
        active_id = self.active_preset_id
        for item in self.presets:
            if item["id"] == active_id:
                return item
        return _build_default_preset_entry()

    def resolve_preset(self, identifier: str | None) -> dict[str, Any] | None:
        """Resolve a preset by exact ID, case-insensitive ID, or case-insensitive display name."""
        query = str(identifier or "").strip()
        if not query:
            return None
        q_lower = query.lower()
        all_presets = self.presets
        for item in all_presets:
            if item["id"] == query:
                return item
        for item in all_presets:
            if str(item["id"]).lower() == q_lower or str(item["name"]).lower() == q_lower:
                return item
        return None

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
                    if "admin_lock" in stored["global_settings"]:
                        g_settings["admin_lock"] = bool(
                            stored["global_settings"]["admin_lock"]
                        )
                    if "admin_control_only" in stored["global_settings"]:
                        g_settings["admin_control_only"] = bool(
                            stored["global_settings"]["admin_control_only"]
                        )
                st_settings = _normalize_station_settings(
                    stored.get("station_settings")
                )
                presets = _normalize_presets_list(stored.get("presets"))
                valid_preset_ids = {str(p["id"]) for p in presets}
                raw_active_id = str(
                    stored.get("active_preset_id") or DEFAULT_PRESET_ID
                ).strip()
                active_preset_id = (
                    raw_active_id
                    if raw_active_id in valid_preset_ids
                    else DEFAULT_PRESET_ID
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
                    "presets": presets,
                    "active_preset_id": active_preset_id,
                    "card_settings": card_settings,
                    "processed_ops": list(self._processed_ops),
                }
            else:
                self._data["presets"] = [_build_default_preset_entry()]
                self._data["active_preset_id"] = DEFAULT_PRESET_ID
            if self.entry is not None:
                self.attach_entry(self.entry)
            await self.exporter.async_initialize()
            self._loaded = True

        self.refresh_start_service_schema()
        await self.async_refresh_telemetry_preview()

    async def _async_wake_telemetry_params(self) -> SoundscapeParams:
        """Snapshot daily telemetry once when the broadcast wakes from dormant state."""
        if self._ephemeral_params is not None:
            self._ensure_pulse_timer()
            return SoundscapeParams(**self._ephemeral_params.to_dict())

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

    def _generate_random_ephemeral_soundscape(
        self,
    ) -> tuple[dict[str, Any], SoundscapeParams]:
        """Randomize a one-time sleep-safe 3-layer soundscape without mutating saved defaults."""
        rng = secrets.SystemRandom()
        prev_seed = (
            self._ephemeral_params.seed
            if self._ephemeral_params is not None
            else (self._last_snapshot.seed if self._last_snapshot is not None else 0)
        )
        seed = rng.randint(1, 0x7FFFFFFF)
        if seed == prev_seed:
            seed = ((seed + 7919) & 0x7FFFFFFF) or 1

        active_base_choices = [
            b for b in BASE_TYPE_OPTIONS if b != BaseType.NONE.value
        ]
        base_type = rng.choice(active_base_choices)
        warmth = round(rng.uniform(20.0, 95.0), 1)
        fan_mix = round(rng.uniform(30.0, 75.0), 1)
        nature_layer = rng.choice(NATURE_LAYER_OPTIONS)
        nature_layers = (
            []
            if nature_layer == NatureLayer.NONE.value
            else [nature_layer]
        )
        nature_mix = (
            0.0
            if not nature_layers
            else round(rng.uniform(18.0, 85.0), 1)
        )
        nature_levels = {
            key: (nature_mix if key in nature_layers else float(DEFAULT_NATURE_LEVELS[key]))
            for key in ACTIVE_NATURE_SOURCES
        }
        sleep_frequency = rng.choice(SLEEP_FREQUENCY_OPTIONS)
        frequency_level = (
            0.0
            if sleep_frequency == "off"
            else round(rng.uniform(6.0, MAX_FREQUENCY_LEVEL), 1)
        )
        telemetry_drift = round(rng.uniform(0.0, 85.0), 1)
        alpha = warmth_to_alpha(warmth)

        params = SoundscapeParams(
            seed=seed,
            base_type=base_type,
            warmth=warmth,
            fan_mix=fan_mix,
            noise_alpha=alpha,
            nature_layer=nature_layer,
            nature_layers=nature_layers,
            nature_levels=nature_levels,
            nature_mix=nature_mix,
            sleep_frequency=sleep_frequency,
            frequency_level=frequency_level,
            fan_fundamental_hz=round(rng.uniform(56.0, 68.0), 2),
            ocean_cycle_seconds=round(rng.uniform(9.0, 14.5), 2),
            carrier_hz=round(rng.uniform(112.0, 138.0), 2),
            thunder_rate_per_min=round(rng.uniform(1.2, 3.0), 2),
        )
        ephemeral_mixer = {
            CONF_BASE_TYPE: base_type,
            CONF_WARMTH: warmth,
            CONF_FAN_MIX: fan_mix,
            CONF_NATURE_LAYER: nature_layer,
            CONF_NATURE_LAYERS: nature_layers,
            CONF_NATURE_LEVELS: nature_levels,
            CONF_NATURE_MIX: nature_mix,
            CONF_SLEEP_FREQUENCY: sleep_frequency,
            CONF_FREQUENCY_LEVEL: frequency_level,
            CONF_TELEMETRY_DRIFT: telemetry_drift,
        }
        return ephemeral_mixer, params

    async def _async_update_broadcaster_params(self, params: SoundscapeParams) -> None:
        """Hot-update active broadcaster DSP parameters and rebuild lifeboat in the executor."""
        await self.hass.async_add_executor_job(self.broadcaster.update_params, params)

    async def async_select_preset(self, identifier: str) -> dict[str, Any]:
        """Select a saved preset by ID or display name and apply its 4-section mixer settings."""
        await self.async_load()
        resolved = self.resolve_preset(identifier)
        if resolved is None:
            raise KeyError(f"Unknown preset '{identifier}'.")

        async with self._lock:
            merged = copy.deepcopy(self._data["station_settings"])
            preset_settings = _extract_preset_mixer_settings(resolved.get("settings"))
            merged.update(preset_settings)
            self._data["station_settings"] = _normalize_station_settings(
                merged,
                explicit_updates=set(preset_settings.keys()),
            )
            self._data["active_preset_id"] = str(resolved["id"])
            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)

        self._ephemeral_mixer = None
        self._ephemeral_params = None
        snap = await self.async_refresh_telemetry_preview()
        if self.broadcaster.is_broadcasting:
            await self._async_update_broadcaster_params(snap.effective_params)
        self._notify_subscribers()
        return self.get_active_preset_entry()

    async def async_save_preset(
        self,
        *,
        name: str | None = None,
        preset_id: str | None = None,
        settings_override: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Create a new custom preset or overwrite an existing custom preset (Default is read-only)."""
        await self.async_load()
        target_id = str(preset_id or "").strip()
        schema_changed = False
        saved_entry: dict[str, Any] | None = None
        mixer_patched = False

        async with self._lock:
            presets = _normalize_presets_list(self._data.get("presets"))
            merged_station = copy.deepcopy(self._data["station_settings"])
            explicit_keys: set[str] = set()
            if isinstance(settings_override, dict):
                filtered_override = {
                    k: v
                    for k, v in settings_override.items()
                    if k in PRESET_MIXER_KEYS
                }
                if filtered_override:
                    merged_station.update(filtered_override)
                    explicit_keys.update(filtered_override.keys())
                    mixer_patched = True

            normalized_station = _normalize_station_settings(
                merged_station,
                explicit_updates=explicit_keys if explicit_keys else None,
            )
            self._data["station_settings"] = normalized_station
            mixer_snapshot = _extract_preset_mixer_settings(normalized_station)

            if target_id:
                if target_id.lower() == DEFAULT_PRESET_ID:
                    raise ValueError(
                        "The Default preset is read-only; save as a new preset instead."
                    )
                found: dict[str, Any] | None = None
                for item in presets:
                    if item["id"] == target_id:
                        found = item
                        break
                if found is None:
                    raise KeyError(f"Preset '{target_id}' not found.")
                if found.get("builtin"):
                    raise ValueError(
                        "The Default preset is read-only; save as a new preset instead."
                    )

                if name is not None and str(name).strip():
                    clean_name = _clean_preset_name(name)
                    if clean_name.lower() == DEFAULT_PRESET_NAME.lower():
                        raise ValueError(
                            f"'{DEFAULT_PRESET_NAME}' is reserved for the built-in preset."
                        )
                    for other in presets:
                        if (
                            other["id"] != target_id
                            and str(other["name"]).lower() == clean_name.lower()
                        ):
                            raise ValueError(
                                f"A preset named '{clean_name}' already exists."
                            )
                    if found["name"] != clean_name:
                        found["name"] = clean_name
                        schema_changed = True

                found["settings"] = mixer_snapshot
                found["updated_at"] = _now_ms()
                self._data["presets"] = presets
                self._data["active_preset_id"] = found["id"]
                saved_entry = copy.deepcopy(found)
            else:
                clean_name = _clean_preset_name(name)
                if clean_name.lower() == DEFAULT_PRESET_NAME.lower():
                    raise ValueError(
                        f"'{DEFAULT_PRESET_NAME}' is reserved for the built-in preset."
                    )
                for existing in presets:
                    if str(existing["name"]).lower() == clean_name.lower():
                        raise ValueError(
                            f"A preset named '{clean_name}' already exists."
                        )
                if len(presets) >= MAX_PRESETS:
                    raise ValueError(
                        f"Maximum of {MAX_PRESETS} presets reached; delete an unused preset first."
                    )
                existing_ids = {str(p["id"]) for p in presets}
                new_id = _generate_preset_id(clean_name, existing_ids)
                new_entry = {
                    "id": new_id,
                    "name": clean_name,
                    "builtin": False,
                    "updated_at": _now_ms(),
                    "settings": mixer_snapshot,
                }
                presets.append(new_entry)
                self._data["presets"] = presets
                self._data["active_preset_id"] = new_id
                saved_entry = copy.deepcopy(new_entry)
                schema_changed = True

            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)

        if mixer_patched:
            self._ephemeral_mixer = None
            self._ephemeral_params = None
            snap = await self.async_refresh_telemetry_preview()
            if self.broadcaster.is_broadcasting:
                await self._async_update_broadcaster_params(snap.effective_params)

        if schema_changed:
            self.refresh_start_service_schema(notify_clients=True)
        self._notify_subscribers()
        assert saved_entry is not None
        return saved_entry

    async def async_rename_preset(
        self, preset_id: str, new_name: str
    ) -> dict[str, Any]:
        """Rename a custom preset (protecting the built-in Default preset)."""
        await self.async_load()
        target_id = str(preset_id or "").strip()
        if not target_id or target_id.lower() == DEFAULT_PRESET_ID:
            raise ValueError("The Default preset cannot be renamed.")
        clean_name = _clean_preset_name(new_name)
        if clean_name.lower() == DEFAULT_PRESET_NAME.lower():
            raise ValueError(
                f"'{DEFAULT_PRESET_NAME}' is reserved for the built-in preset."
            )

        updated_entry: dict[str, Any] | None = None
        async with self._lock:
            presets = _normalize_presets_list(self._data.get("presets"))
            target_entry: dict[str, Any] | None = None
            for item in presets:
                if item["id"] == target_id:
                    target_entry = item
                elif str(item["name"]).lower() == clean_name.lower():
                    raise ValueError(
                        f"A preset named '{clean_name}' already exists."
                    )
            if target_entry is None:
                raise KeyError(f"Preset '{target_id}' not found.")
            if target_entry.get("builtin"):
                raise ValueError("The Default preset cannot be renamed.")

            target_entry["name"] = clean_name
            target_entry["updated_at"] = _now_ms()
            self._data["presets"] = presets
            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)
            updated_entry = copy.deepcopy(target_entry)

        self.refresh_start_service_schema(notify_clients=True)
        self._notify_subscribers()
        assert updated_entry is not None
        return updated_entry

    async def async_delete_preset(self, preset_id: str) -> str:
        """Delete a custom preset (protecting Default and reverting to Default if active)."""
        await self.async_load()
        target_id = str(preset_id or "").strip()
        if not target_id or target_id.lower() == DEFAULT_PRESET_ID:
            raise ValueError("The Default preset cannot be deleted.")

        reverted_to_default = False
        async with self._lock:
            presets = _normalize_presets_list(self._data.get("presets"))
            remaining: list[dict[str, Any]] = []
            deleted_found = False
            for item in presets:
                if item["id"] == target_id:
                    if item.get("builtin"):
                        raise ValueError("The Default preset cannot be deleted.")
                    deleted_found = True
                    continue
                remaining.append(item)
            if not deleted_found:
                raise KeyError(f"Preset '{target_id}' not found.")

            self._data["presets"] = remaining
            if self._data.get("active_preset_id") == target_id:
                self._data["active_preset_id"] = DEFAULT_PRESET_ID
                default_mixer = _build_default_preset_entry()["settings"]
                merged = copy.deepcopy(self._data["station_settings"])
                merged.update(default_mixer)
                self._data["station_settings"] = _normalize_station_settings(
                    merged,
                    explicit_updates=set(default_mixer.keys()),
                )
                reverted_to_default = True

            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)

        if reverted_to_default:
            self._ephemeral_mixer = None
            self._ephemeral_params = None
            snap = await self.async_refresh_telemetry_preview()
            if self.broadcaster.is_broadcasting:
                await self._async_update_broadcaster_params(snap.effective_params)

        self.refresh_start_service_schema(notify_clients=True)
        self._notify_subscribers()
        return target_id

    async def async_start_station(
        self,
        entity_ids: list[str],
        *,
        preset: str | None = None,
        duration_minutes: int | None = None,
        fade_in_seconds: int | None = None,
        watchdog_mode: str | None = None,
    ) -> list[str]:
        """Start streaming using a named/ID preset (or current saved station settings when omitted)."""
        await self.async_load()
        targets = self.watchdog.validate_targets_and_capacity(entity_ids)

        resolved_preset: dict[str, Any] | None = None
        if preset is not None and str(preset).strip():
            preset_query = str(preset).strip()
            resolved_preset = self.resolve_preset(preset_query)
            if resolved_preset is None:
                raise HomeAssistantError(
                    f"Unknown Aether Noise preset '{preset_query}'."
                )

        was_random = self.random_override_active
        preset_applied = False
        if resolved_preset is not None:
            await self.async_select_preset(resolved_preset["id"])
            preset_applied = True
        else:
            self._ephemeral_mixer = None
            self._ephemeral_params = None

        params_override: SoundscapeParams | None = None
        if self.broadcaster.is_broadcasting and was_random and not preset_applied:
            snap = await self.async_refresh_telemetry_preview()
            params_override = snap.effective_params

        started = await self.watchdog.async_start_speakers(
            targets,
            duration_minutes=duration_minutes,
            fade_in_seconds=fade_in_seconds,
            watchdog_mode=watchdog_mode,
            params_override=params_override,
        )
        self._ensure_pulse_timer()
        self._notify_subscribers()
        return started

    async def async_start_random(
        self,
        entity_ids: list[str],
        *,
        duration_minutes: int | None = None,
        fade_in_seconds: int | None = None,
        watchdog_mode: str | None = None,
    ) -> list[str]:
        """Randomize settings for a one-time streaming session without overwriting saved defaults."""
        await self.async_load()
        targets = self.watchdog.validate_targets_and_capacity(entity_ids)

        prev_mixer = self._ephemeral_mixer
        prev_params = self._ephemeral_params
        ephemeral_mixer, ephemeral_params = self._generate_random_ephemeral_soundscape()
        self._ephemeral_mixer = ephemeral_mixer
        self._ephemeral_params = ephemeral_params

        try:
            started = await self.watchdog.async_start_speakers(
                targets,
                duration_minutes=duration_minutes,
                fade_in_seconds=fade_in_seconds,
                watchdog_mode=watchdog_mode,
                params_override=ephemeral_params,
            )
        except Exception:
            if self.broadcaster.is_broadcasting:
                self._ephemeral_mixer = prev_mixer
                self._ephemeral_params = prev_params
            else:
                self._ephemeral_mixer = None
                self._ephemeral_params = None
            raise

        self._ensure_pulse_timer()
        self._notify_subscribers()
        return started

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
            self._clear_ephemeral_override_if_dormant()
            self._ensure_pulse_timer()
        self._notify_subscribers()

    @callback
    def _handle_runtime_state_change(self) -> None:
        self._clear_ephemeral_override_if_dormant()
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
        """Return a copy of persisted default station mixer & guardrail parameters."""
        return copy.deepcopy(self._data["station_settings"])

    @property
    def last_snapshot(self) -> TelemetrySnapshot | None:
        """Return the most recent resolved TelemetrySnapshot."""
        return self._last_snapshot

    def get_station_status_payload(self) -> dict[str, Any]:
        """Build the unified live station status dictionary for sensors, card UI, and diagnostics."""
        self._clear_ephemeral_override_if_dormant()
        st = self._data["station_settings"]
        is_bcast = self.broadcaster.is_broadcasting
        is_random = bool(
            is_bcast
            and self._ephemeral_mixer is not None
            and self._ephemeral_params is not None
        )
        active_mixer = (
            self._ephemeral_mixer
            if is_random and self._ephemeral_mixer is not None
            else st
        )

        presets = self.presets
        active_preset = self.get_active_preset_entry()
        active_preset_modified = not _preset_mixer_matches(
            active_mixer, active_preset.get("settings")
        )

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
                    fan_mix=st.get(CONF_FAN_MIX, DEFAULT_FAN_MIX),
                    nature_layer=st[CONF_NATURE_LAYER],
                    nature_layers=list(st.get(CONF_NATURE_LAYERS) or []),
                    nature_levels=dict(st.get(CONF_NATURE_LEVELS) or DEFAULT_NATURE_LEVELS),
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
            "random_override_active": is_random,
            "presets": presets,
            "active_preset_id": active_preset["id"],
            "active_preset_name": active_preset["name"],
            "active_preset_modified": active_preset_modified,
            "base_type": active_mixer[CONF_BASE_TYPE],
            "warmth": active_mixer[CONF_WARMTH],
            "fan_mix": active_mixer.get(CONF_FAN_MIX, DEFAULT_FAN_MIX),
            "nature_layer": active_mixer[CONF_NATURE_LAYER],
            "nature_layers": list(active_mixer.get(CONF_NATURE_LAYERS) or []),
            "nature_levels": dict(
                active_mixer.get(CONF_NATURE_LEVELS) or DEFAULT_NATURE_LEVELS
            ),
            "nature_mix": active_mixer[CONF_NATURE_MIX],
            "sleep_frequency": active_mixer[CONF_SLEEP_FREQUENCY],
            "frequency_level": active_mixer[CONF_FREQUENCY_LEVEL],
            "telemetry_drift": active_mixer[CONF_TELEMETRY_DRIFT],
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
            "offline_export": self.exporter.get_status_payload(active_mixer),
        }

    async def async_generate_offline_export(
        self,
        *,
        bitrate_kbps: int = EXPORT_DEFAULT_BITRATE_KBPS,
        duration_seconds: float = EXPORT_DEFAULT_DURATION_SECONDS,
        wait: bool = True,
    ) -> dict[str, Any]:
        """Render or overwrite the single-slot offline MP3 export for the active station mix."""
        await self.async_load()
        if (
            self.random_override_active
            and self._ephemeral_params is not None
            and self._ephemeral_mixer is not None
        ):
            params = SoundscapeParams(**self._ephemeral_params.to_dict())
            mixer_snapshot = copy.deepcopy(self._ephemeral_mixer)
        else:
            snap = await self.async_refresh_telemetry_preview()
            params = SoundscapeParams(**snap.effective_params.to_dict())
            mixer_snapshot = copy.deepcopy(self._data["station_settings"])

        return await self.exporter.async_generate_export(
            params=params,
            mixer_snapshot=mixer_snapshot,
            bitrate_kbps=int(bitrate_kbps),
            duration_seconds=float(duration_seconds),
            wait=wait,
        )

    async def async_delete_offline_export(self) -> bool:
        """Delete the saved single-slot offline MP3 export and sidecar JSON."""
        await self.async_load()
        return await self.exporter.async_delete_export()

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
        """Update persisted station mixer/guardrail parameters and hot-sync active DSP."""
        await self.async_load()
        async with self._lock:
            merged = copy.deepcopy(self._data["station_settings"])
            merged.update(updates)
            self._data["station_settings"] = _normalize_station_settings(
                merged,
                explicit_updates=set(updates.keys()),
            )
            self._data["revision"] = int(self._data["revision"]) + 1
            await self._store.async_save(self._data)

        self._ephemeral_mixer = None
        self._ephemeral_params = None
        snap = await self.async_refresh_telemetry_preview()
        if self.broadcaster.is_broadcasting:
            await self._async_update_broadcaster_params(snap.effective_params)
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
            if self.random_override_active and self._ephemeral_params is not None:
                updated_random = SoundscapeParams(
                    **{
                        **self._ephemeral_params.to_dict(),
                        "seed": snap.seed,
                    }
                )
                self._ephemeral_params = updated_random
                await self._async_update_broadcaster_params(updated_random)
            else:
                await self._async_update_broadcaster_params(snap.effective_params)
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
        card_settings_locked = bool(
            self._data["global_settings"].get("admin_lock", True)
        )
        admin_control_locked = bool(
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
                if "admin_lock" in payload:
                    self._data["global_settings"]["admin_lock"] = bool(
                        payload["admin_lock"]
                    )
                if "admin_control_only" in payload:
                    self._data["global_settings"]["admin_control_only"] = bool(
                        payload["admin_control_only"]
                    )
                self._data["revision"] = int(self._data["revision"]) + 1
                self._record_op_locked(op_id)
                await self._store.async_save(self._data)
            self._notify_subscribers()
            return self.get_state_for_user(user_id), {"revision": self._data["revision"]}

        if action == "update_card_settings":
            if (card_settings_locked or admin_control_locked) and not is_admin:
                raise Unauthorized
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

        if action == "get_export_download_url":
            valid_export = await self.exporter.async_get_valid_mp3_file()
            if valid_export is None:
                raise KeyError("No saved offline MP3 export exists.")
            _mp3_path, exp_meta = valid_export
            gen_ms = int(exp_meta.get("generated_at_ms") or _now_ms())
            shash = str(exp_meta.get("settings_hash") or "")[:8]
            cache_ver = f"{gen_ms}_{shash}" if shash else str(gen_ms)
            meta["export_raw_path"] = f"{EXPORT_URL_PATH}?v={cache_ver}"
            meta["cache_version"] = cache_ver
            meta["filename"] = EXPORT_DOWNLOAD_FILENAME
            meta["size_bytes"] = int(exp_meta.get("size_bytes") or 0)
            return self.get_state_for_user(user_id), meta

        if admin_control_locked and not is_admin:
            raise Unauthorized

        if action == "select_preset":
            raw_identifier = payload.get("preset_id") or payload.get("preset")
            if not isinstance(raw_identifier, str) or not raw_identifier.strip():
                raise ValueError("preset_id or preset name is required.")
            selected = await self.async_select_preset(raw_identifier.strip())
            meta["preset"] = selected
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "save_preset":
            raw_pid = payload.get("preset_id")
            raw_name = payload.get("name")
            raw_settings = payload.get("settings")
            saved = await self.async_save_preset(
                name=str(raw_name) if raw_name is not None else None,
                preset_id=str(raw_pid).strip() if raw_pid else None,
                settings_override=(
                    dict(raw_settings) if isinstance(raw_settings, dict) else None
                ),
            )
            meta["preset"] = saved
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "rename_preset":
            raw_pid = str(payload.get("preset_id") or "").strip()
            raw_name = payload.get("name")
            if not raw_pid:
                raise ValueError("preset_id is required.")
            renamed = await self.async_rename_preset(
                raw_pid,
                str(raw_name) if raw_name is not None else "",
            )
            meta["preset"] = renamed
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "delete_preset":
            raw_pid = str(payload.get("preset_id") or "").strip()
            if not raw_pid:
                raise ValueError("preset_id is required.")
            deleted_id = await self.async_delete_preset(raw_pid)
            meta["deleted_preset_id"] = deleted_id
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "update_mixer":
            allowed_keys = {
                CONF_BASE_TYPE,
                CONF_WARMTH,
                CONF_FAN_MIX,
                CONF_NATURE_LAYER,
                CONF_NATURE_LAYERS,
                CONF_NATURE_LEVELS,
                CONF_NATURE_MIX,
                CONF_SLEEP_FREQUENCY,
                CONF_FREQUENCY_LEVEL,
                CONF_TELEMETRY_DRIFT,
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
            preview_dict = snap.to_dict()
            preview_params = snap.effective_params
            if (
                drift_ov is None
                and self.random_override_active
                and self._ephemeral_params is not None
            ):
                preview_params = self._ephemeral_params
                preview_dict["seed"] = preview_params.seed
                preview_dict["effective_params"] = preview_params.to_dict()

            if payload.get("include_audio"):
                meta["preview_raw_path"] = await self.async_create_preview_clip(
                    preview_params
                )
            meta["preview"] = preview_dict
            return self.get_state_for_user(user_id), meta

        if action in ("start_speakers", "random_speakers"):
            raw_targets = payload.get("entity_ids") or payload.get("entity_id") or []
            if isinstance(raw_targets, str):
                raw_targets = [raw_targets]
            if not isinstance(raw_targets, list):
                raise ValueError("entity_ids must be a list of media_player entity IDs")
            try:
                if action == "random_speakers":
                    started = await self.async_start_random(
                        [str(x) for x in raw_targets],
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
                else:
                    started = await self.async_start_station(
                        [str(x) for x in raw_targets],
                        preset=(
                            str(payload["preset"]).strip()
                            if payload.get("preset")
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
            if action == "random_speakers" and self._ephemeral_params is not None:
                meta["random_params"] = self._ephemeral_params.to_dict()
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
            self._clear_ephemeral_override_if_dormant()
            meta["stopped"] = stopped
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "generate_export":
            raw_bitrate = payload.get("bitrate_kbps", EXPORT_DEFAULT_BITRATE_KBPS)
            try:
                bitrate_kbps = int(raw_bitrate)
            except (TypeError, ValueError) as err:
                raise ValueError("Invalid bitrate_kbps value") from err
            if bitrate_kbps not in EXPORT_BITRATE_OPTIONS:
                raise ValueError(
                    f"bitrate_kbps must be one of {list(EXPORT_BITRATE_OPTIONS)}"
                )

            if payload.get("duration_seconds") is not None:
                dur_sec = clamp_float(
                    float(payload["duration_seconds"]),
                    5.0,
                    float(EXPORT_MAX_DURATION_MINUTES * 60),
                )
            elif payload.get("duration_minutes") is not None:
                dur_min = clamp_float(
                    float(payload["duration_minutes"]),
                    float(EXPORT_MIN_DURATION_MINUTES),
                    float(EXPORT_MAX_DURATION_MINUTES),
                )
                dur_sec = round(dur_min * 60.0, 2)
            else:
                dur_sec = float(EXPORT_DEFAULT_DURATION_SECONDS)

            wait_done = bool(payload.get("wait", False))
            res_meta = await self.async_generate_offline_export(
                bitrate_kbps=bitrate_kbps,
                duration_seconds=dur_sec,
                wait=wait_done,
            )
            meta["export"] = res_meta
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        if action == "delete_export":
            deleted = await self.async_delete_offline_export()
            meta["deleted"] = deleted
            async with self._lock:
                self._record_op_locked(op_id)
            return self.get_state_for_user(user_id), meta

        raise ValueError(f"Unsupported mutation action: {action}")

    def _record_op_locked(self, op_id: str | None) -> None:
        if op_id:
            self._processed_ops.append(op_id)
            self._data["processed_ops"] = list(self._processed_ops)

    async def async_unload(self) -> None:
        """Stop pulse timer, tear down watchdogs, exporter, and DSP worker thread, and detach listeners."""
        if self._unsub_pulse is not None:
            with suppress(Exception):
                self._unsub_pulse()
            self._unsub_pulse = None
        self._preview_cache.clear()
        self._ephemeral_mixer = None
        self._ephemeral_params = None
        await self.exporter.async_shutdown()
        await self.watchdog.async_shutdown()
        self._listeners.clear()
