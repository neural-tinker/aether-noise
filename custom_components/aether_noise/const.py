"""Constants, mixer enums, safety bounds, and service UI schemas for Aether Noise."""

from __future__ import annotations

from enum import StrEnum
from typing import Final

DOMAIN: Final = "aether_noise"
VERSION: Final = "1.0.6"
CARD_SLUG: Final = "aether-noise"
STATION_TITLE: Final = "Aether Noise"

STORAGE_VERSION: Final = 1
STORAGE_KEY: Final = "aether_noise"
MAX_CARD_SETTINGS_ENTRIES: Final = 128
MAX_PRESETS: Final = 64
MAX_PRESET_NAME_LENGTH: Final = 48
DEFAULT_PRESET_ID: Final = "default"
DEFAULT_PRESET_NAME: Final = "Default"

STATIC_URL_BASE: Final = "/aether_noise_static"
FRONTEND_SCRIPT_URL: Final = f"{STATIC_URL_BASE}/{CARD_SLUG}.js?v={VERSION}"

STREAM_URL_PATTERN: Final = "/api/aether_noise/stream/{subscriber_id}/{token}.wav"
STREAM_SIGN_EXPIRATION_SECONDS: Final = 86400

PREVIEW_URL_PATTERN: Final = "/api/aether_noise/preview/{preview_id}.wav"
PREVIEW_DURATION_SECONDS: Final = 12.0
PREVIEW_SIGN_EXPIRATION_SECONDS: Final = 120
MAX_PREVIEW_CACHE_ENTRIES: Final = 3

EXPORT_DIR_NAME: Final = "aether_noise_exports"
EXPORT_MP3_FILENAME: Final = "export.mp3"
EXPORT_META_FILENAME: Final = "export.json"
EXPORT_DOWNLOAD_FILENAME: Final = "aether-noise-offline.mp3"
EXPORT_URL_PATH: Final = f"/api/aether_noise/export/{EXPORT_DOWNLOAD_FILENAME}"
EXPORT_SIGN_EXPIRATION_SECONDS: Final = 600
EXPORT_BITRATE_OPTIONS: Final[tuple[int, ...]] = (96, 128, 192)
EXPORT_DEFAULT_BITRATE_KBPS: Final = 128
EXPORT_DEFAULT_DURATION_MINUTES: Final = 60
EXPORT_MIN_DURATION_MINUTES: Final = 1
EXPORT_MAX_DURATION_MINUTES: Final = 120
EXPORT_DEFAULT_DURATION_SECONDS: Final = 3600
EXPORT_CHUNK_SECONDS: Final = 4.0
EXPORT_CROSSFADE_SECONDS: Final = 1.5

# Audio DSP & Broadcast Ring-Buffer Constants (22.05 kHz 16-bit mono PCM)
SAMPLE_RATE: Final = 22050
CHANNELS: Final = 1
BITS_PER_SAMPLE: Final = 16
BYTES_PER_SAMPLE: Final = 2

FFT_WINDOW_SAMPLES: Final = 4096
FFT_HOP_SAMPLES: Final = 2048

RING_BUFFER_TARGET_SECONDS: Final = 24.0
RING_BUFFER_CAPACITY_SECONDS: Final = 30.0
LIFEBOAT_DURATION_SECONDS: Final = 4.0
LIFEBOAT_ACTIVATE_THRESHOLD_SECONDS: Final = 5.0
LIFEBOAT_RECOVER_THRESHOLD_SECONDS: Final = 8.0
LIFEBOAT_CROSSFADE_SECONDS: Final = 0.25

HTTP_INITIAL_BURST_SECONDS: Final = 3.5
HTTP_CHUNK_SECONDS: Final = 0.25

AUTO_FADE_RAMP_TOTAL_SECONDS: Final = 45.0 * 60.0

# Hard Safety Bounds
MIN_WARMTH: Final = 0.0
MAX_WARMTH: Final = 100.0
MIN_ALPHA: Final = 0.0
MAX_ALPHA: Final = 2.2

MIN_FAN_MIX: Final = 0.0
MAX_FAN_MIX: Final = 100.0

MIN_NATURE_MIX: Final = 0.0
MAX_NATURE_MIX: Final = 100.0

MIN_FREQUENCY_LEVEL: Final = 0.0
MAX_FREQUENCY_LEVEL: Final = 25.0

MIN_TELEMETRY_DRIFT: Final = 0.0
MAX_TELEMETRY_DRIFT: Final = 100.0

MIN_FADE_IN_SECONDS: Final = 2
MAX_FADE_IN_SECONDS: Final = 15

MIN_FADE_OUT_MINUTES: Final = 1
MAX_FADE_OUT_MINUTES: Final = 60

MIN_STOP_FADE_SECONDS: Final = 0.0
MAX_STOP_FADE_SECONDS: Final = 30.0

MIN_DURATION_MINUTES: Final = 0
MAX_DURATION_MINUTES: Final = 720

MIN_WATCHDOG_RETRIES: Final = 0
MAX_WATCHDOG_RETRIES: Final = 10

MIN_MAX_SUBSCRIBERS: Final = 1
MAX_MAX_SUBSCRIBERS: Final = 12

# Silent Cast Reconnect & Startup Verification Timing
CAST_CHIME_SILENCE_SECONDS: Final = 2.0
RECONNECT_VOLUME_RAMP_SECONDS: Final = 7.0
RECONNECT_VOLUME_RAMP_STEPS: Final = 7
STARTUP_STREAM_CONNECT_TIMEOUT_SECONDS: Final = 20.0
ABNORMAL_HTTP_DROP_GRACE_SECONDS: Final = 1.5


class BaseType(StrEnum):
    """Primary masking layer types."""

    NONE = "none"
    COLORED_NOISE = "colored_noise"
    BOX_FAN = "box_fan"
    NOISE_FAN_BLEND = "noise_fan_blend"


class NatureLayer(StrEnum):
    """Organic non-repeating nature modulation layers."""

    NONE = "none"
    OCEAN = "ocean"
    RAIN = "rain"
    THUNDER = "thunder"
    WIND = "wind"


class SleepFrequency(StrEnum):
    """Monaural sleep frequency modulation modes (strictly mono-safe in v1)."""

    OFF = "off"
    THETA = "theta"
    DELTA = "delta"
    WARM_DRONE = "warm_drone"
    AUTO_FADE_RAMP = "auto_fade_ramp"


class WatchdogMode(StrEnum):
    """Speaker stream recovery policies."""

    STRICT = "strict"
    AGGRESSIVE = "aggressive"


class StationStatus(StrEnum):
    """Station broadcast lifecycle states."""

    DORMANT = "dormant"
    BROADCASTING = "broadcasting"


class SubscriberState(StrEnum):
    """Per-speaker subscriber states."""

    STARTING = "starting"
    PLAYING = "playing"
    RECOVERING = "recovering"
    FADING_OUT = "fading_out"


BASE_TYPE_OPTIONS: Final[list[str]] = [item.value for item in BaseType]
NATURE_LAYER_OPTIONS: Final[list[str]] = [item.value for item in NatureLayer]
ACTIVE_NATURE_SOURCES: Final[tuple[str, ...]] = (
    NatureLayer.OCEAN.value,
    NatureLayer.RAIN.value,
    NatureLayer.THUNDER.value,
    NatureLayer.WIND.value,
)
LEGACY_NATURE_ALIASES: Final[dict[str, str]] = {
    "rain_thunder": NatureLayer.THUNDER.value,
}
SLEEP_FREQUENCY_OPTIONS: Final[list[str]] = [item.value for item in SleepFrequency]
WATCHDOG_MODE_OPTIONS: Final[list[str]] = [item.value for item in WatchdogMode]

# Config Entry & Station Parameter Keys
CONF_WEATHER_ENTITY: Final = "weather_entity"
CONF_OUTDOOR_TEMP_ENTITY: Final = "outdoor_temp_entity"
CONF_INDOOR_TEMP_ENTITY: Final = "indoor_temp_entity"
CONF_ACTIVITY_ENTITIES: Final = "activity_entities"
CONF_INTERNAL_URL_OVERRIDE: Final = "internal_url_override"

CONF_BASE_TYPE: Final = "base_type"
CONF_WARMTH: Final = "warmth"
CONF_FAN_MIX: Final = "fan_mix"
CONF_NATURE_LAYER: Final = "nature_layer"
CONF_NATURE_LAYERS: Final = "nature_layers"
CONF_NATURE_LEVELS: Final = "nature_levels"
CONF_NATURE_MIX: Final = "nature_mix"
CONF_SLEEP_FREQUENCY: Final = "sleep_frequency"
CONF_FREQUENCY_LEVEL: Final = "frequency_level"
CONF_TELEMETRY_DRIFT: Final = "telemetry_drift"
CONF_FADE_IN_SECONDS: Final = "fade_in_seconds"
CONF_DEFAULT_FADE_OUT_MINUTES: Final = "default_fade_out_minutes"
CONF_WATCHDOG_MODE: Final = "watchdog_mode"
CONF_WATCHDOG_MAX_RETRIES: Final = "watchdog_max_retries"
CONF_MAX_SUBSCRIBERS: Final = "max_subscribers"

# Service Names & Attributes
SERVICE_START: Final = "start"
SERVICE_RANDOM: Final = "random"
SERVICE_STOP: Final = "stop"
SERVICE_PREVIEW_SOUNDSCAPE: Final = "preview_soundscape"
SERVICE_GENERATE_EXPORT: Final = "generate_export"
SERVICE_DELETE_EXPORT: Final = "delete_export"

ATTR_PRESET: Final = "preset"
ATTR_DURATION_MINUTES: Final = "duration_minutes"
ATTR_FADE_IN_SECONDS: Final = "fade_in_seconds"
ATTR_FADE_OUT_SECONDS: Final = "fade_out_seconds"
ATTR_WATCHDOG_MODE: Final = "watchdog_mode"
ATTR_TELEMETRY_DRIFT: Final = "telemetry_drift"
ATTR_BITRATE_KBPS: Final = "bitrate_kbps"

PRESET_MIXER_KEYS: Final[tuple[str, ...]] = (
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
)

# Suggested Defaults
DEFAULT_BASE_TYPE: Final = "colored_noise"
DEFAULT_WARMTH: Final = 65.0
DEFAULT_FAN_MIX: Final = 50.0
DEFAULT_NATURE_LAYER: Final = "ocean"
DEFAULT_NATURE_MIX: Final = 35.0
DEFAULT_NATURE_LEVELS: Final[dict[str, float]] = {
    "ocean": 35.0,
    "rain": 50.0,
    "thunder": 35.0,
    "wind": 35.0,
}
DEFAULT_SLEEP_FREQUENCY: Final = "off"
DEFAULT_FREQUENCY_LEVEL: Final = 15.0
DEFAULT_TELEMETRY_DRIFT: Final = 40.0
DEFAULT_FADE_IN_SECONDS: Final = 5
DEFAULT_FADE_OUT_MINUTES: Final = 15
DEFAULT_STOP_FADE_SECONDS: Final = 5.0
DEFAULT_WATCHDOG_MODE: Final = "strict"
DEFAULT_WATCHDOG_MAX_RETRIES: Final = 4
DEFAULT_MAX_SUBSCRIBERS: Final = 6

DEFAULT_PRESET_SETTINGS: Final[dict[str, object]] = {
    "base_type": DEFAULT_BASE_TYPE,
    "warmth": DEFAULT_WARMTH,
    "fan_mix": DEFAULT_FAN_MIX,
    "nature_layer": DEFAULT_NATURE_LAYER,
    "nature_layers": [DEFAULT_NATURE_LAYER],
    "nature_levels": dict(DEFAULT_NATURE_LEVELS),
    "nature_mix": DEFAULT_NATURE_MIX,
    "sleep_frequency": DEFAULT_SLEEP_FREQUENCY,
    "frequency_level": DEFAULT_FREQUENCY_LEVEL,
    "telemetry_drift": DEFAULT_TELEMETRY_DRIFT,
}

DEFAULT_PRESET_ENTRY: Final[dict[str, object]] = {
    "id": DEFAULT_PRESET_ID,
    "name": DEFAULT_PRESET_NAME,
    "builtin": True,
    "updated_at": 0,
    "settings": dict(DEFAULT_PRESET_SETTINGS),
}

DEFAULT_STATION_SETTINGS: Final[dict[str, object]] = {
    "base_type": DEFAULT_BASE_TYPE,
    "warmth": DEFAULT_WARMTH,
    "fan_mix": DEFAULT_FAN_MIX,
    "nature_layer": DEFAULT_NATURE_LAYER,
    "nature_layers": [DEFAULT_NATURE_LAYER],
    "nature_levels": dict(DEFAULT_NATURE_LEVELS),
    "nature_mix": DEFAULT_NATURE_MIX,
    "sleep_frequency": DEFAULT_SLEEP_FREQUENCY,
    "frequency_level": DEFAULT_FREQUENCY_LEVEL,
    "telemetry_drift": DEFAULT_TELEMETRY_DRIFT,
    "fade_in_seconds": DEFAULT_FADE_IN_SECONDS,
    "default_fade_out_minutes": DEFAULT_FADE_OUT_MINUTES,
    "watchdog_mode": DEFAULT_WATCHDOG_MODE,
    "watchdog_max_retries": DEFAULT_WATCHDOG_MAX_RETRIES,
    "max_subscribers": DEFAULT_MAX_SUBSCRIBERS,
}

DEFAULT_GLOBAL_SETTINGS: Final[dict[str, object]] = {
    "admin_lock": True,
    "admin_control_only": False,
}

DEFAULT_OFFLINE_EXPORT_STATE: Final[dict[str, object]] = {
    "status": "none",
    "exists": False,
    "is_generating": False,
    "progress_pct": 0.0,
    "rendered_seconds": 0.0,
    "target_duration_seconds": float(EXPORT_DEFAULT_DURATION_SECONDS),
    "target_bitrate_kbps": EXPORT_DEFAULT_BITRATE_KBPS,
    "generated_at": None,
    "generated_at_ms": None,
    "duration_seconds": None,
    "bitrate_kbps": None,
    "sample_rate": SAMPLE_RATE,
    "size_bytes": 0,
    "settings_hash": None,
    "current_settings_hash": None,
    "current_settings_label": None,
    "matches_current": False,
    "settings_summary": None,
    "cache_version": None,
    "filename": EXPORT_DOWNLOAD_FILENAME,
    "last_error": None,
}

DEFAULT_STATE: Final[dict[str, object]] = {
    "revision": 1,
    "global_settings": {
        "admin_lock": True,
        "admin_control_only": False,
    },
    "station": {
        "status": "dormant",
        "is_broadcasting": False,
        "random_override_active": False,
        "presets": [dict(DEFAULT_PRESET_ENTRY)],
        "active_preset_id": DEFAULT_PRESET_ID,
        "active_preset_name": DEFAULT_PRESET_NAME,
        "active_preset_modified": False,
        "base_type": DEFAULT_BASE_TYPE,
        "warmth": DEFAULT_WARMTH,
        "fan_mix": DEFAULT_FAN_MIX,
        "nature_layer": DEFAULT_NATURE_LAYER,
        "nature_layers": [DEFAULT_NATURE_LAYER],
        "nature_levels": dict(DEFAULT_NATURE_LEVELS),
        "nature_mix": DEFAULT_NATURE_MIX,
        "sleep_frequency": DEFAULT_SLEEP_FREQUENCY,
        "frequency_level": DEFAULT_FREQUENCY_LEVEL,
        "telemetry_drift": DEFAULT_TELEMETRY_DRIFT,
        "fade_in_seconds": DEFAULT_FADE_IN_SECONDS,
        "default_fade_out_minutes": DEFAULT_FADE_OUT_MINUTES,
        "watchdog_mode": DEFAULT_WATCHDOG_MODE,
        "watchdog_max_retries": DEFAULT_WATCHDOG_MAX_RETRIES,
        "max_subscribers": DEFAULT_MAX_SUBSCRIBERS,
        "daily_seed": 0,
        "reroll_offset": 0,
        "noise_alpha": 1.43,
        "buffer_seconds": 0.0,
        "lifeboat_active": False,
        "subscriber_count": 0,
        "active_speakers": [],
        "subscribers": [],
        "watchdog_reconnects": 0,
        "last_error": None,
        "telemetry_summary": {},
        "effective_params": {},
        "offline_export": dict(DEFAULT_OFFLINE_EXPORT_STATE),
    },
    "card_settings": {},
}

# Literal UI Service Schemas for `async_set_service_schema` (auto-extracted into services.yaml on `/ha publish`)
START_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Start sleep soundscape",
    "description": "Apply a saved Aether Noise preset and start local LAN LIVE WAV streaming on the target speaker(s).",
    "target": {
        "entity": [
            {
                "domain": ["media_player"],
            }
        ]
    },
    "fields": {
        "preset": {
            "name": "Preset",
            "description": "Saved soundscape preset to play (defaults to Default when omitted).",
            "required": False,
            "default": "Default",
            "example": "Default",
            "selector": {
                "select": {
                    "options": ["Default"],
                    "custom_value": True,
                }
            },
        },
        "duration_minutes": {
            "name": "Sleep timer duration",
            "description": "Minutes until automatic fade-out begins (0 for forever until stopped, or 15 to 720 minutes).",
            "required": False,
            "default": 0,
            "example": 0,
            "selector": {
                "number": {
                    "min": 0,
                    "max": 720,
                    "step": 5,
                    "unit_of_measurement": "min",
                    "mode": "box",
                }
            },
        },
    },
}


def build_start_ui_description(preset_names: list[str] | None = None) -> dict[str, object]:
    """Return a fresh `START_UI_DESCRIPTION` populated with all currently saved preset names."""
    options: list[str] = []
    for raw in preset_names or [DEFAULT_PRESET_NAME]:
        clean = str(raw or "").strip()
        if clean and clean not in options:
            options.append(clean)
    if DEFAULT_PRESET_NAME not in options:
        options.insert(0, DEFAULT_PRESET_NAME)
    return {
        "name": START_UI_DESCRIPTION["name"],
        "description": START_UI_DESCRIPTION["description"],
        "target": START_UI_DESCRIPTION["target"],
        "fields": {
            "preset": {
                "name": "Preset",
                "description": "Saved soundscape preset to play (defaults to Default when omitted).",
                "required": False,
                "default": DEFAULT_PRESET_NAME,
                "example": DEFAULT_PRESET_NAME,
                "selector": {
                    "select": {
                        "options": options,
                        "custom_value": True,
                    }
                },
            },
            "duration_minutes": START_UI_DESCRIPTION["fields"]["duration_minutes"],  # type: ignore[index]
        },
    }

RANDOM_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Start one-time random soundscape",
    "description": "Randomize all 3-layer soundscape parameters for this streaming session without overwriting saved defaults, reverting automatically once playback stops.",
    "target": {
        "entity": [
            {
                "domain": ["media_player"],
            }
        ]
    },
    "fields": {
        "duration_minutes": {
            "name": "Sleep timer duration",
            "description": "Minutes until automatic fade-out begins (0 for all-night playback until stopped, or 15 to 720 minutes).",
            "required": False,
            "default": 0,
            "example": 60,
            "selector": {
                "number": {
                    "min": 0,
                    "max": 720,
                    "step": 5,
                    "unit_of_measurement": "min",
                    "mode": "box",
                }
            },
        },
        "fade_in_seconds": {
            "name": "Fade-in duration",
            "description": "Cosine S-curve PCM fade-in duration in seconds (2 to 15).",
            "required": False,
            "example": 5,
            "selector": {
                "number": {
                    "min": 2,
                    "max": 15,
                    "step": 1,
                    "unit_of_measurement": "s",
                    "mode": "slider",
                }
            },
        },
        "watchdog_mode": {
            "name": "Watchdog mode",
            "description": "Strict (voice-stop friendly) or Aggressive (always recover until stopped from Home Assistant).",
            "required": False,
            "example": "strict",
            "selector": {
                "select": {
                    "options": ["strict", "aggressive"],
                }
            },
        },
    },
}

STOP_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Stop sleep soundscape",
    "description": "Disarm speaker watchdogs, apply a smooth fade-out, stop playback, and put the shared DSP engine back to sleep when zero subscribers remain.",
    "target": {
        "entity": [
            {
                "domain": ["media_player"],
            }
        ]
    },
    "fields": {
        "fade_out_seconds": {
            "name": "Fade-out duration",
            "description": "Immediate stop fade-out duration in seconds (0 to 30).",
            "required": False,
            "default": 5,
            "example": 5,
            "selector": {
                "number": {
                    "min": 0,
                    "max": 30,
                    "step": 1,
                    "unit_of_measurement": "s",
                    "mode": "slider",
                }
            },
        },
    },
}

PREVIEW_SOUNDSCAPE_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Preview tonight's soundscape",
    "description": "Compute and return tonight's deterministic daily seed, sampled telemetry inputs, and effective acoustic parameters without waking the audio engine.",
    "fields": {
        "telemetry_drift": {
            "name": "Telemetry drift override",
            "description": "Optional drift percentage override (0 to 100) for previewing telemetry influence.",
            "required": False,
            "example": 40,
            "selector": {
                "number": {
                    "min": 0,
                    "max": 100,
                    "step": 5,
                    "unit_of_measurement": "%",
                    "mode": "slider",
                }
            },
        },
    },
}

GENERATE_EXPORT_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Generate offline MP3 export",
    "description": "Render a single-slot seamless mono MP3 loop directly from NumPy through ffmpeg and atomically overwrite any previous offline export.",
    "fields": {
        "bitrate_kbps": {
            "name": "MP3 bitrate",
            "description": "Constant mono MP3 bitrate in kbps (96, 128, or 192).",
            "required": False,
            "default": 128,
            "example": 128,
            "selector": {
                "select": {
                    "options": ["96", "128", "192"],
                }
            },
        },
        "duration_minutes": {
            "name": "Export duration",
            "description": "Duration of the rendered offline loop in minutes (default 60 minutes for ~1 hour).",
            "required": False,
            "default": 60,
            "example": 60,
            "selector": {
                "number": {
                    "min": 1,
                    "max": 120,
                    "step": 5,
                    "unit_of_measurement": "min",
                    "mode": "box",
                }
            },
        },
    },
}

DELETE_EXPORT_UI_DESCRIPTION: Final[dict[str, object]] = {
    "name": "Delete offline MP3 export",
    "description": "Delete the saved single-slot offline MP3 export file and its metadata sidecar to reclaim disk space.",
    "fields": {},
}
