"""Daily telemetry snapshotter and deterministic parameter drift calculator."""

from __future__ import annotations

from dataclasses import dataclass
import datetime as dt
from datetime import timedelta
import hashlib
import math
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from .const import (
    ACTIVE_NATURE_SOURCES,
    CONF_ACTIVITY_ENTITIES,
    CONF_BASE_TYPE,
    CONF_FAN_MIX,
    CONF_FREQUENCY_LEVEL,
    CONF_INDOOR_TEMP_ENTITY,
    CONF_NATURE_LAYER,
    CONF_NATURE_LAYERS,
    CONF_NATURE_LEVELS,
    CONF_NATURE_MIX,
    CONF_OUTDOOR_TEMP_ENTITY,
    CONF_SLEEP_FREQUENCY,
    CONF_TELEMETRY_DRIFT,
    CONF_WARMTH,
    CONF_WEATHER_ENTITY,
    DEFAULT_BASE_TYPE,
    DEFAULT_FAN_MIX,
    DEFAULT_FREQUENCY_LEVEL,
    DEFAULT_NATURE_LAYER,
    DEFAULT_NATURE_LEVELS,
    DEFAULT_NATURE_MIX,
    DEFAULT_SLEEP_FREQUENCY,
    DEFAULT_TELEMETRY_DRIFT,
    DEFAULT_WARMTH,
    LEGACY_NATURE_ALIASES,
    MAX_FAN_MIX,
    MAX_FREQUENCY_LEVEL,
    MAX_NATURE_MIX,
    MAX_TELEMETRY_DRIFT,
    MAX_WARMTH,
    MIN_FAN_MIX,
    MIN_FREQUENCY_LEVEL,
    MIN_NATURE_MIX,
    MIN_TELEMETRY_DRIFT,
    MIN_WARMTH,
)
from .engine import SoundscapeParams, clamp_float, warmth_to_alpha

UNAVAILABLE_STATES = frozenset({"unknown", "unavailable", "none", ""})

RAINY_CONDITIONS = frozenset(
    {"rainy", "pouring", "hail", "snowy-rainy", "lightning-rainy"}
)
STORMY_CONDITIONS = frozenset({"lightning", "lightning-rainy", "exceptional"})
WINDY_CONDITIONS = frozenset({"windy", "windy-variant"})


@dataclass(slots=True)
class TelemetrySnapshot:
    """Resolved nightly seed, sampled household telemetry, and effective DSP parameters."""

    seed: int
    date_iso: str
    reroll_offset: int
    telemetry_inputs: dict[str, Any]
    effective_params: SoundscapeParams

    def to_dict(self) -> dict[str, Any]:
        """Convert snapshot to a JSON-serializable service/sensor payload."""
        return {
            "seed": self.seed,
            "date": self.date_iso,
            "reroll_offset": self.reroll_offset,
            "telemetry_inputs": dict(self.telemetry_inputs),
            "effective_params": self.effective_params.to_dict(),
        }


def compute_daily_seed(target_date: dt.date, reroll_offset: int = 0) -> int:
    """Derive a deterministic 31-bit integer seed from calendar date and reroll counter."""
    payload = f"aether_noise:{target_date.isoformat()}:{int(reroll_offset)}"
    digest = hashlib.sha256(payload.encode("utf-8")).digest()
    seed = int.from_bytes(digest[:4], "big") & 0x7FFFFFFF
    return seed if seed != 0 else 1


def _parse_numeric_state(hass: HomeAssistant, entity_id: str | None) -> float | None:
    """Read a finite float from an entity state, returning None if missing/unavailable."""
    if not entity_id or not isinstance(entity_id, str):
        return None
    state_obj = hass.states.get(entity_id.strip())
    if state_obj is None or state_obj.state.strip().lower() in UNAVAILABLE_STATES:
        return None
    try:
        val = float(state_obj.state)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val):
        return None
    unit = str(state_obj.attributes.get("unit_of_measurement") or "").strip()
    if unit in ("°F", "F"):
        val = (val - 32.0) * (5.0 / 9.0)
    return val


def _read_weather_inputs(
    hass: HomeAssistant, weather_entity: str | None
) -> dict[str, Any]:
    """Read optional weather condition, wind speed, and outdoor temperature fallback."""
    info: dict[str, Any] = {
        "condition": None,
        "wind_speed": None,
        "weather_temperature_c": None,
    }
    if not weather_entity or not isinstance(weather_entity, str):
        return info
    state_obj = hass.states.get(weather_entity.strip())
    if state_obj is None or state_obj.state.strip().lower() in UNAVAILABLE_STATES:
        return info

    info["condition"] = state_obj.state.strip().lower()
    raw_temp = state_obj.attributes.get("temperature")
    if isinstance(raw_temp, (int, float)) and math.isfinite(float(raw_temp)):
        temp_c = float(raw_temp)
        temp_unit = str(state_obj.attributes.get("temperature_unit") or "").strip()
        if temp_unit in ("°F", "F"):
            temp_c = (temp_c - 32.0) * (5.0 / 9.0)
        info["weather_temperature_c"] = round(temp_c, 2)

    raw_wind = state_obj.attributes.get("wind_speed")
    if isinstance(raw_wind, (int, float)) and math.isfinite(float(raw_wind)):
        info["wind_speed"] = round(float(raw_wind), 2)
    return info


async def _async_compute_activity_score(
    hass: HomeAssistant, activity_entities: list[str]
) -> tuple[float | None, int]:
    """Sample past-24h binary_sensor transitions via Recorder (with live-state fallback)."""
    valid_ids = [
        ent.strip()
        for ent in (activity_entities or [])
        if isinstance(ent, str) and ent.strip()
    ]
    if not valid_ids:
        return None, 0

    # Try Recorder history if loaded; never fail if Recorder is disabled or unavailable
    recorder_transitions: int | None = None
    if "recorder" in hass.config.components:
        try:
            from homeassistant.components.recorder import get_instance
            from homeassistant.components.recorder.history import (
                get_significant_states,
            )

            end_time = dt_util.utcnow()
            start_time = end_time - timedelta(hours=24)
            instance = get_instance(hass)
            history_map = await instance.async_add_executor_job(
                get_significant_states,
                hass,
                start_time,
                end_time,
                valid_ids,
                None,
                True,
                True,
            )
            if isinstance(history_map, dict):
                total_on = 0
                sampled = 0
                for ent_id in valid_ids:
                    states = history_map.get(ent_id) or []
                    if states:
                        sampled += 1
                    total_on += sum(
                        1
                        for st in states
                        if getattr(st, "state", "").lower() == "on"
                    )
                if sampled > 0:
                    # Normalize ~24 activations per sensor per day -> 1.0
                    denom = max(1.0, sampled * 24.0)
                    return round(clamp_float(total_on / denom, 0.0, 1.0), 3), sampled
                recorder_transitions = 0
        except Exception:
            recorder_transitions = None

    # Graceful live-state fallback when Recorder has no rows or is not active
    available_count = 0
    active_now = 0
    for ent_id in valid_ids:
        st = hass.states.get(ent_id)
        if st is None or st.state.strip().lower() in UNAVAILABLE_STATES:
            continue
        available_count += 1
        if st.state.strip().lower() == "on":
            active_now += 1

    if available_count == 0:
        return None, 0
    if recorder_transitions == 0 and active_now == 0:
        return 0.0, available_count
    return round(clamp_float(active_now / available_count, 0.0, 1.0), 3), available_count


def compute_soundscape_from_inputs(
    manual_settings: dict[str, Any],
    *,
    target_date: dt.date,
    reroll_offset: int = 0,
    weather_condition: str | None = None,
    wind_speed: float | None = None,
    outdoor_temp_c: float | None = None,
    indoor_temp_c: float | None = None,
    activity_score: float | None = None,
    sampled_activity_sensors: int = 0,
    telemetry_drift_override: float | None = None,
) -> TelemetrySnapshot:
    """Pure deterministic resolver mapping manual mixer + telemetry inputs -> SoundscapeParams."""
    seed = compute_daily_seed(target_date, reroll_offset=reroll_offset)

    drift_raw = (
        telemetry_drift_override
        if telemetry_drift_override is not None
        else manual_settings.get(CONF_TELEMETRY_DRIFT, DEFAULT_TELEMETRY_DRIFT)
    )
    drift_pct = clamp_float(float(drift_raw), MIN_TELEMETRY_DRIFT, MAX_TELEMETRY_DRIFT)
    drift_scale = drift_pct / 100.0

    base_type = str(manual_settings.get(CONF_BASE_TYPE) or DEFAULT_BASE_TYPE)
    base_warmth = clamp_float(
        float(manual_settings.get(CONF_WARMTH, DEFAULT_WARMTH)),
        MIN_WARMTH,
        MAX_WARMTH,
    )
    base_fan_mix = clamp_float(
        float(manual_settings.get(CONF_FAN_MIX, DEFAULT_FAN_MIX)),
        MIN_FAN_MIX,
        MAX_FAN_MIX,
    )

    raw_nature_layer = str(
        manual_settings.get(CONF_NATURE_LAYER) or DEFAULT_NATURE_LAYER
    ).strip().lower()
    nature_layer = LEGACY_NATURE_ALIASES.get(raw_nature_layer, raw_nature_layer)

    raw_layers = manual_settings.get(CONF_NATURE_LAYERS)
    if isinstance(raw_layers, (list, tuple)):
        nature_layers: list[str] = []
        for item in raw_layers:
            norm_item = LEGACY_NATURE_ALIASES.get(
                str(item or "").strip().lower(),
                str(item or "").strip().lower(),
            )
            if norm_item in ACTIVE_NATURE_SOURCES and norm_item not in nature_layers:
                nature_layers.append(norm_item)
        if not nature_layers:
            nature_layer = "none"
        elif nature_layer not in nature_layers:
            nature_layer = nature_layers[0]
    else:
        nature_layers = (
            []
            if nature_layer == "none"
            else ([nature_layer] if nature_layer in ACTIVE_NATURE_SOURCES else [DEFAULT_NATURE_LAYER])
        )
        if not nature_layers:
            nature_layer = "none"

    base_nature_mix = clamp_float(
        float(manual_settings.get(CONF_NATURE_MIX, DEFAULT_NATURE_MIX)),
        MIN_NATURE_MIX,
        MAX_NATURE_MIX,
    )
    raw_levels = manual_settings.get(CONF_NATURE_LEVELS)
    base_nature_levels = {
        key: float(DEFAULT_NATURE_LEVELS[key]) for key in ACTIVE_NATURE_SOURCES
    }
    if isinstance(raw_levels, dict):
        for key in ACTIVE_NATURE_SOURCES:
            if key in raw_levels and raw_levels[key] is not None:
                base_nature_levels[key] = clamp_float(
                    float(raw_levels[key]),
                    MIN_NATURE_MIX,
                    MAX_NATURE_MIX,
                )
        if nature_layers:
            base_nature_mix = max(base_nature_levels[k] for k in nature_layers)
    else:
        for key in nature_layers:
            base_nature_levels[key] = base_nature_mix

    sleep_freq = str(
        manual_settings.get(CONF_SLEEP_FREQUENCY) or DEFAULT_SLEEP_FREQUENCY
    )
    base_freq_level = clamp_float(
        float(manual_settings.get(CONF_FREQUENCY_LEVEL, DEFAULT_FREQUENCY_LEVEL)),
        MIN_FREQUENCY_LEVEL,
        MAX_FREQUENCY_LEVEL,
    )

    # Deterministic date-seeded micro-offsets in [-1.0, 1.0]
    u1 = (((seed >> 3) & 0xFFFF) / 32767.5) - 1.0
    u2 = (((seed >> 11) & 0xFFFF) / 32767.5) - 1.0
    u3 = (((seed >> 17) & 0xFFFF) / 32767.5) - 1.0

    warmth_nudge = u1 * 6.0
    nature_mix_nudge = u2 * 8.0
    fan_hz_nudge = u3 * 4.0
    ocean_cycle_nudge = u1 * 2.2
    carrier_hz_nudge = u2 * 8.0
    thunder_rate = 1.8 + u3 * 0.6

    temp_delta_c: float | None = None
    if indoor_temp_c is not None and outdoor_temp_c is not None:
        temp_delta_c = round(indoor_temp_c - outdoor_temp_c, 2)
        # Chilly outdoor nights relative to bedroom nudge soundscape deeper/warmer
        warmth_nudge += clamp_float(temp_delta_c * 0.65, -8.0, 12.0)
    elif outdoor_temp_c is not None:
        warmth_nudge += clamp_float((16.0 - outdoor_temp_c) * 0.5, -8.0, 10.0)

    cond = (weather_condition or "").strip().lower() or None
    if cond in STORMY_CONDITIONS:
        nature_mix_nudge += 12.0
        warmth_nudge += 5.0
        thunder_rate = 2.8
    elif cond in RAINY_CONDITIONS:
        nature_mix_nudge += 9.0
        warmth_nudge += 3.0
    elif cond in WINDY_CONDITIONS:
        nature_mix_nudge += 6.0
        ocean_cycle_nudge -= 1.2

    if wind_speed is not None and math.isfinite(wind_speed):
        ocean_cycle_nudge -= clamp_float((wind_speed - 12.0) * 0.08, -1.5, 2.0)

    if activity_score is not None and math.isfinite(activity_score):
        # Busy household days nudge deeper brown masking (+warmth) and slightly calmer surf
        centered_act = clamp_float(activity_score, 0.0, 1.0) - 0.35
        warmth_nudge += centered_act * 11.0
        ocean_cycle_nudge += centered_act * 1.8

    scaled_warmth_nudge = warmth_nudge * drift_scale
    scaled_nature_nudge = nature_mix_nudge * drift_scale
    scaled_fan_hz_nudge = fan_hz_nudge * drift_scale
    scaled_ocean_nudge = ocean_cycle_nudge * drift_scale
    scaled_carrier_nudge = carrier_hz_nudge * drift_scale

    effective_warmth = clamp_float(
        base_warmth + scaled_warmth_nudge,
        MIN_WARMTH,
        MAX_WARMTH,
    )
    effective_nature_levels = dict(base_nature_levels)
    for key in nature_layers:
        effective_nature_levels[key] = clamp_float(
            base_nature_levels[key] + scaled_nature_nudge,
            MIN_NATURE_MIX,
            MAX_NATURE_MIX,
        )

    effective_nature_mix = (
        0.0
        if not nature_layers
        else max(effective_nature_levels[key] for key in nature_layers)
    )
    effective_freq_level = clamp_float(
        base_freq_level,
        MIN_FREQUENCY_LEVEL,
        MAX_FREQUENCY_LEVEL,
    )

    params = SoundscapeParams(
        seed=seed,
        base_type=base_type,
        warmth=effective_warmth,
        fan_mix=base_fan_mix,
        noise_alpha=warmth_to_alpha(effective_warmth),
        nature_layer=nature_layer,
        nature_layers=nature_layers,
        nature_levels=effective_nature_levels,
        nature_mix=effective_nature_mix,
        sleep_frequency=sleep_freq,
        frequency_level=effective_freq_level,
        fan_fundamental_hz=62.0 + scaled_fan_hz_nudge,
        ocean_cycle_seconds=11.5 + scaled_ocean_nudge,
        carrier_hz=124.0 + scaled_carrier_nudge,
        thunder_rate_per_min=thunder_rate,
    )

    telemetry_inputs = {
        "telemetry_drift": round(drift_pct, 2),
        "weather_condition": cond,
        "wind_speed": wind_speed,
        "outdoor_temp_c": round(outdoor_temp_c, 2) if outdoor_temp_c is not None else None,
        "indoor_temp_c": round(indoor_temp_c, 2) if indoor_temp_c is not None else None,
        "temp_delta_c": temp_delta_c,
        "activity_score": activity_score,
        "sampled_activity_sensors": sampled_activity_sensors,
        "warmth_nudge_applied": round(effective_warmth - base_warmth, 2),
        "nature_mix_nudge_applied": (
            round(effective_nature_mix - base_nature_mix, 2) if nature_layers else 0.0
        ),
        "fan_hz_nudge_applied": round(scaled_fan_hz_nudge, 2),
        "ocean_cycle_nudge_applied": round(scaled_ocean_nudge, 2),
        "carrier_hz_nudge_applied": round(scaled_carrier_nudge, 2),
    }

    return TelemetrySnapshot(
        seed=seed,
        date_iso=target_date.isoformat(),
        reroll_offset=reroll_offset,
        telemetry_inputs=telemetry_inputs,
        effective_params=params,
    )


async def async_snapshot_telemetry(
    hass: HomeAssistant,
    config_map: dict[str, Any],
    manual_settings: dict[str, Any],
    *,
    reroll_offset: int = 0,
    telemetry_drift_override: float | None = None,
    target_date: dt.date | None = None,
) -> TelemetrySnapshot:
    """Sample configured Home Assistant telemetry entities and compute tonight's soundscape."""
    resolved_date = target_date or dt_util.now().date()

    weather_info = _read_weather_inputs(hass, config_map.get(CONF_WEATHER_ENTITY))
    outdoor_temp_c = _parse_numeric_state(
        hass, config_map.get(CONF_OUTDOOR_TEMP_ENTITY)
    )
    if outdoor_temp_c is None:
        outdoor_temp_c = weather_info.get("weather_temperature_c")

    indoor_temp_c = _parse_numeric_state(hass, config_map.get(CONF_INDOOR_TEMP_ENTITY))
    raw_activities = config_map.get(CONF_ACTIVITY_ENTITIES)
    activity_list = raw_activities if isinstance(raw_activities, list) else []
    activity_score, sampled_count = await _async_compute_activity_score(
        hass, activity_list
    )

    return compute_soundscape_from_inputs(
        manual_settings,
        target_date=resolved_date,
        reroll_offset=reroll_offset,
        weather_condition=weather_info.get("condition"),
        wind_speed=weather_info.get("wind_speed"),
        outdoor_temp_c=outdoor_temp_c,
        indoor_temp_c=indoor_temp_c,
        activity_score=activity_score,
        sampled_activity_sensors=sampled_count,
        telemetry_drift_override=telemetry_drift_override,
    )
