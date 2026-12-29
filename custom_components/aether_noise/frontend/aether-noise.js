/*!
 * Aether Noise (aether-noise)
 * @version 1.0.8
 * @author neural-tinker
 * @license MIT
 * Copyright (c) 2026 neural-tinker
 * Bundled Lovelace card module for Home Assistant custom integration (HACS & HA Marketplace).
 */

const CARD_TAG = "aether-noise";
const EDITOR_TAG = `${CARD_TAG}-editor`;
const CARD_TITLE = "Aether Noise";
const CARD_VERSION = "1.0.8";
const CARD_DESCRIPTION =
  "Procedural sleep soundscape station with savable presets, 4-trace visualizer, dynamic multi-sound mixer, browser preview, offline 1h MP3 export, and multi-room LIVE WAV fan-out.";
const CARD_PREFIX = "aether_noise";
const STORAGE_PREFIX = "aether_noise_card";
const INTEGRATION_DOMAIN = "aether_noise";
const ASSET_BASE_URL = `/${INTEGRATION_DOMAIN}_static/assets`;
const SAVE_DEBOUNCE_MS = 400;
const MIXER_DEBOUNCE_MS = 180;

// 1-sample silent PCM WAV data URI used solely to unlock iOS/Companion App WebView user-gesture audio playback
const SILENT_UNLOCK_WAV_URI =
  "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==";

const INLINE_ASSETS = Object.freeze({});

const DEFAULT_CONFIG = Object.freeze({
  type: `custom:${CARD_TAG}`,
  card_id: null,
  admin_lock: true,
  admin_control_only: false,
  title: "Aether Noise",
  show_header: true,
  haptics: true,
  allow_layer_blending: false,
  default_speaker: "",
  show_visualizer: true,
  show_offline_export: true,
  show_diagnostics: true,
  height_mode: "auto",
  card_height: 680,
});

const EDITOR_SCHEMA = Object.freeze([
  {
    key: "admin_lock",
    label: "Admin Lock (Lock Card Settings to HA Admins)",
    type: "boolean",
    adminOnly: true,
    isAdminLock: true,
  },
  {
    key: "admin_control_only",
    label: "Admin Control Lock (Restrict Card Controls to HA Admins)",
    type: "boolean",
    adminOnly: true,
  },
  {
    key: "title",
    label: "Card Title",
    type: "text",
    placeholder: "Aether Noise",
  },
  {
    key: "show_header",
    label: "Show Header Bar",
    type: "boolean",
  },
  {
    key: "haptics",
    label: "Haptic Feedback",
    type: "boolean",
  },
  {
    key: "allow_layer_blending",
    label: "Allow Multi-Sound Layer Blending (Masking & Nature)",
    type: "boolean",
  },
  {
    key: "default_speaker",
    label: "Default Target Speaker",
    type: "entity",
    domain: "media_player",
    placeholder: "Select media_player...",
  },
  {
    key: "show_visualizer",
    label: "Show Acoustic Horizon Visualizer",
    type: "boolean",
  },
  {
    key: "show_offline_export",
    label: "Show Offline Travel MP3 Export",
    type: "boolean",
  },
  {
    key: "show_diagnostics",
    label: "Show Buffer & Telemetry Diagnostics",
    type: "boolean",
  },
  {
    key: "height_mode",
    label: "Card Height Mode",
    type: "select",
    options: [
      { value: "auto", label: "Auto (Grow with Sliders; Full-Screen on Panel & Cast)" },
      { value: "fullscreen", label: "Always Full-Screen Height" },
      { value: "fixed", label: "Always Fixed Height" },
    ],
  },
  {
    key: "card_height",
    label: "Base / Fixed Card Height",
    type: "range",
    min: 360,
    max: 860,
    step: 20,
    unit: "px",
  },
]);

const USER_SCOPED_KEYS = Object.freeze(
  new Set(EDITOR_SCHEMA.filter((f) => f.scope === "user").map((f) => f.key))
);

const BASE_TYPE_CHOICES = Object.freeze([
  { value: "none", label: "None", icon: "mdi:volume-off" },
  { value: "colored_noise", label: "Colored Noise", icon: "mdi:grain" },
  { value: "box_fan", label: "Box Fan", icon: "mdi:fan" },
  { value: "noise_fan_blend", label: "Noise + Fan", icon: "mdi:air-filter", blendShortcut: true },
]);

const ACTIVE_NATURE_KEYS = Object.freeze(["ocean", "rain", "thunder", "wind"]);

const NATURE_LAYER_CHOICES = Object.freeze([
  { value: "none", label: "None", icon: "mdi:volume-off" },
  { value: "ocean", label: "Ocean", icon: "mdi:waves" },
  { value: "rain", label: "Rain", icon: "mdi:weather-rainy" },
  { value: "thunder", label: "Thunder", icon: "mdi:weather-lightning" },
  { value: "wind", label: "Wind", icon: "mdi:weather-windy" },
]);

const SLEEP_FREQ_CHOICES = Object.freeze([
  { value: "off", label: "None", icon: "mdi:volume-off" },
  { value: "theta", label: "Theta 5.5 Hz", icon: "mdi:sine-wave" },
  { value: "delta", label: "Delta 2.5 Hz", icon: "mdi:weather-night" },
  { value: "warm_drone", label: "Warm Drone", icon: "mdi:circle-double" },
  { value: "auto_fade_ramp", label: "45m Auto-Ramp", icon: "mdi:timer-sand" },
]);

const TELEMETRY_MODE_CHOICES = Object.freeze([
  { value: "none", label: "None", icon: "mdi:volume-off" },
  { value: "nightly", label: "Nightly Drift", icon: "mdi:weather-partly-cloudy" },
]);

const DURATION_CHOICES = Object.freeze([
  { value: "0", label: "All Night" },
  { value: "30", label: "30 min" },
  { value: "60", label: "60 min" },
  { value: "90", label: "90 min" },
  { value: "120", label: "2 hours" },
  { value: "480", label: "8 hours" },
]);

const EXPORT_BITRATE_CHOICES = Object.freeze([
  { value: "96", label: "96 kbps" },
  { value: "128", label: "128 kbps" },
  { value: "192", label: "192 kbps" },
]);

const DEFAULT_NATURE_LEVELS = Object.freeze({
  ocean: 35,
  rain: 50,
  thunder: 35,
  wind: 35,
});

const DEFAULT_OFFLINE_EXPORT_STATE = Object.freeze({
  status: "none",
  exists: false,
  is_generating: false,
  progress_pct: 0,
  rendered_seconds: 0,
  target_duration_seconds: 3600,
  target_bitrate_kbps: 128,
  generated_at: null,
  generated_at_ms: null,
  duration_seconds: null,
  bitrate_kbps: null,
  sample_rate: 22050,
  size_bytes: 0,
  settings_hash: null,
  current_settings_hash: null,
  current_settings_label: null,
  matches_current: false,
  settings_summary: null,
  cache_version: null,
  filename: "aether-noise-offline.mp3",
  last_error: null,
});

const DEFAULT_PRESET_ID = "default";
const DEFAULT_PRESET_NAME = "Default";

const PRESET_MIXER_KEYS = Object.freeze([
  "base_type",
  "warmth",
  "fan_mix",
  "nature_layer",
  "nature_layers",
  "nature_levels",
  "nature_mix",
  "sleep_frequency",
  "frequency_level",
  "telemetry_drift",
]);

const DEFAULT_PRESET_SETTINGS = Object.freeze({
  base_type: "colored_noise",
  warmth: 65,
  fan_mix: 50,
  nature_layer: "ocean",
  nature_layers: Object.freeze(["ocean"]),
  nature_levels: DEFAULT_NATURE_LEVELS,
  nature_mix: 35,
  sleep_frequency: "off",
  frequency_level: 15,
  telemetry_drift: 40,
});

const DEFAULT_PRESET_ENTRY = Object.freeze({
  id: DEFAULT_PRESET_ID,
  name: DEFAULT_PRESET_NAME,
  builtin: true,
  updated_at: 0,
  settings: DEFAULT_PRESET_SETTINGS,
});

const DEFAULT_STATION_STATE = Object.freeze({
  status: "dormant",
  is_broadcasting: false,
  random_override_active: false,
  presets: [
    {
      id: DEFAULT_PRESET_ID,
      name: DEFAULT_PRESET_NAME,
      builtin: true,
      updated_at: 0,
      settings: {
        ...DEFAULT_PRESET_SETTINGS,
        nature_layers: ["ocean"],
        nature_levels: { ...DEFAULT_NATURE_LEVELS },
      },
    },
  ],
  active_preset_id: DEFAULT_PRESET_ID,
  active_preset_name: DEFAULT_PRESET_NAME,
  active_preset_modified: false,
  base_type: "colored_noise",
  warmth: 65,
  fan_mix: 50,
  nature_layer: "ocean",
  nature_layers: ["ocean"],
  nature_levels: { ...DEFAULT_NATURE_LEVELS },
  nature_mix: 35,
  sleep_frequency: "off",
  frequency_level: 15,
  telemetry_drift: 40,
  fade_in_seconds: 5,
  default_fade_out_minutes: 15,
  watchdog_mode: "strict",
  watchdog_max_retries: 4,
  max_subscribers: 6,
  daily_seed: 0,
  noise_alpha: 1.43,
  buffer_seconds: 0,
  lifeboat_active: false,
  subscriber_count: 0,
  active_speakers: [],
  subscribers: [],
  watchdog_reconnects: 0,
  last_error: null,
  telemetry_summary: {},
  effective_params: {},
  offline_export: { ...DEFAULT_OFFLINE_EXPORT_STATE },
});

const RAINY_CONDITIONS = new Set(["rainy", "pouring", "hail", "snowy-rainy", "lightning-rainy"]);
const STORMY_CONDITIONS = new Set(["lightning", "lightning-rainy", "exceptional"]);
const WINDY_CONDITIONS = new Set(["windy", "windy-variant"]);

/* -------------------------------------------------------------------------- */
/* Utility Helpers                                                            */
/* -------------------------------------------------------------------------- */

function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fallback for non-cloneable references
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function clampNum(val, low, high) {
  const n = Number(val);
  if (!Number.isFinite(n)) return low;
  return Math.min(high, Math.max(low, n));
}

function normalizeNatureKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "rain_thunder") return "thunder";
  return s;
}

function getActiveNatureLayers(station) {
  const st = station || DEFAULT_STATION_STATE;
  if (Array.isArray(st.nature_layers)) {
    const out = [];
    for (const item of st.nature_layers) {
      const k = normalizeNatureKey(item);
      if (ACTIVE_NATURE_KEYS.includes(k) && !out.includes(k)) {
        out.push(k);
      }
    }
    return out;
  }
  const single = normalizeNatureKey(st.nature_layer);
  return ACTIVE_NATURE_KEYS.includes(single) ? [single] : [];
}

function getNormalizedNatureLevels(station) {
  const st = station || DEFAULT_STATION_STATE;
  const baseMix = clampNum(st.nature_mix ?? 35, 0, 100);
  const out = { ...DEFAULT_NATURE_LEVELS };
  if (st.nature_levels && typeof st.nature_levels === "object") {
    if (
      st.nature_levels.rain_thunder !== undefined &&
      st.nature_levels.thunder === undefined
    ) {
      out.thunder = clampNum(st.nature_levels.rain_thunder, 0, 100);
    }
    for (const k of ACTIVE_NATURE_KEYS) {
      if (st.nature_levels[k] !== undefined && st.nature_levels[k] !== null) {
        out[k] = clampNum(st.nature_levels[k], 0, 100);
      }
    }
  } else {
    for (const k of getActiveNatureLayers(st)) {
      out[k] = baseMix;
    }
  }
  return out;
}

function extractPresetMixerSettings(source) {
  const st = source && typeof source === "object" ? source : DEFAULT_PRESET_SETTINGS;
  const validBases = new Set(["none", "colored_noise", "box_fan", "noise_fan_blend"]);
  const baseType = validBases.has(String(st.base_type || "").toLowerCase())
    ? String(st.base_type).toLowerCase()
    : "colored_noise";
  const warmth = Math.round(clampNum(st.warmth ?? 65, 0, 100) * 100) / 100;
  const fanMix = Math.round(clampNum(st.fan_mix ?? 50, 0, 100) * 100) / 100;
  const natureLayers = getActiveNatureLayers(st);
  const natureLevels = getNormalizedNatureLevels(st);
  const natureLayer = natureLayers.length > 0 ? natureLayers[0] : "none";
  const natureMix =
    natureLayers.length > 0
      ? Math.round(Math.max(...natureLayers.map((k) => natureLevels[k] ?? 35)) * 100) / 100
      : Math.round(clampNum(st.nature_mix ?? 35, 0, 100) * 100) / 100;
  const validFreqs = new Set(["off", "theta", "delta", "warm_drone", "auto_fade_ramp"]);
  const sleepFreq = validFreqs.has(String(st.sleep_frequency || "").toLowerCase())
    ? String(st.sleep_frequency).toLowerCase()
    : "off";
  const freqLevel = Math.round(clampNum(st.frequency_level ?? 15, 0, 25) * 100) / 100;
  const telemetryDrift = Math.round(clampNum(st.telemetry_drift ?? 40, 0, 100) * 100) / 100;

  return {
    base_type: baseType,
    warmth,
    fan_mix: fanMix,
    nature_layer: natureLayer,
    nature_layers: natureLayers,
    nature_levels: natureLevels,
    nature_mix: natureMix,
    sleep_frequency: sleepFreq,
    frequency_level: freqLevel,
    telemetry_drift: telemetryDrift,
  };
}

function buildDefaultPresetObject() {
  return {
    id: DEFAULT_PRESET_ID,
    name: DEFAULT_PRESET_NAME,
    builtin: true,
    updated_at: 0,
    settings: extractPresetMixerSettings(DEFAULT_PRESET_SETTINGS),
  };
}

function normalizePresetsList(rawList) {
  const out = [buildDefaultPresetObject()];
  const seenIds = new Set([DEFAULT_PRESET_ID]);
  const seenNames = new Set([DEFAULT_PRESET_NAME.toLowerCase()]);
  if (!Array.isArray(rawList)) return out;

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rawId = String(item.id || "").trim();
    const rawName = String(item.name || "").trim().replace(/\s+/g, " ");
    if (!rawId || !rawName) continue;
    if (rawId.toLowerCase() === DEFAULT_PRESET_ID || item.builtin === true) continue;
    const lowerName = rawName.toLowerCase();
    if (seenIds.has(rawId) || seenNames.has(lowerName)) continue;
    seenIds.add(rawId);
    seenNames.add(lowerName);
    out.push({
      id: rawId,
      name: rawName.slice(0, 48),
      builtin: false,
      updated_at: Number(item.updated_at) || 0,
      settings: extractPresetMixerSettings(item.settings),
    });
  }
  return out;
}

function doesStationMatchPreset(station, presetSettings) {
  const a = extractPresetMixerSettings(station);
  const b = extractPresetMixerSettings(presetSettings);

  if (a.base_type !== b.base_type) return false;
  if (a.base_type !== "none" && Math.abs(a.warmth - b.warmth) > 0.05) return false;
  if (a.base_type === "noise_fan_blend" && Math.abs(a.fan_mix - b.fan_mix) > 0.05) return false;

  const aLayers = [...a.nature_layers].sort();
  const bLayers = [...b.nature_layers].sort();
  if (aLayers.length !== bLayers.length) return false;
  for (let i = 0; i < aLayers.length; i += 1) {
    if (aLayers[i] !== bLayers[i]) return false;
    const k = aLayers[i];
    if (Math.abs((a.nature_levels[k] ?? 0) - (b.nature_levels[k] ?? 0)) > 0.05) return false;
  }

  if (a.sleep_frequency !== b.sleep_frequency) return false;
  if (a.sleep_frequency !== "off" && Math.abs(a.frequency_level - b.frequency_level) > 0.05) {
    return false;
  }
  if (Math.abs(a.telemetry_drift - b.telemetry_drift) > 0.05) return false;
  return true;
}

function summarizePresetMixer(source) {
  const s = extractPresetMixerSettings(source);
  const baseChoice = BASE_TYPE_CHOICES.find((c) => c.value === s.base_type);
  const baseLabel =
    s.base_type === "none"
      ? "Masking Off"
      : `${baseChoice ? baseChoice.label : s.base_type} ${Math.round(s.warmth)}%`;
  const naturePart =
    s.nature_layers.length === 0
      ? "Nature Off"
      : s.nature_layers
          .map((k) => {
            const nc = NATURE_LAYER_CHOICES.find((c) => c.value === k);
            return `${nc ? nc.label : k} ${Math.round(s.nature_levels[k] ?? s.nature_mix)}%`;
          })
          .join(" + ");
  const freqChoice = SLEEP_FREQ_CHOICES.find((c) => c.value === s.sleep_frequency);
  const freqPart =
    s.sleep_frequency === "off" || s.frequency_level <= 0
      ? "Freq Off"
      : `${freqChoice ? freqChoice.label : s.sleep_frequency} ${s.frequency_level.toFixed(1)}%`;
  const driftPart =
    s.telemetry_drift <= 0 ? "Drift Off" : `Drift ${Math.round(s.telemetry_drift)}%`;
  return `${baseLabel} · ${naturePart} · ${freqPart} · ${driftPart}`;
}

function describeAlphaCharacter(alpha) {
  const a = clampNum(alpha, 0, 2.2);
  if (a < 0.45) return "White";
  if (a < 0.85) return "White-Pink";
  if (a < 1.3) return "Pink";
  if (a < 1.7) return "Pink-Brown";
  return "Brown";
}

function describeNatureTier(source, pct) {
  const p = clampNum(pct, 0, 100);
  if (p <= 0.4) return "Muted";
  if (source === "ocean") {
    if (p < 34) return "Gentle Swell";
    if (p < 67) return "Rolling Surf";
    return "Heavy Breakers";
  }
  if (source === "rain") {
    if (p < 34) return "Light Patter";
    if (p < 67) return "Steady Rain";
    return "Driving Rain";
  }
  if (source === "thunder") {
    if (p < 34) return "Far Horizon";
    if (p < 67) return "Rolling Storm";
    return "Overhead Roll";
  }
  if (source === "wind") {
    if (p < 34) return "Soft Breeze";
    if (p < 67) return "Brisk Gusts";
    return "Heavy Gale";
  }
  return "Active";
}

function describeFanMixCharacter(fanMixPct) {
  const p = clampNum(fanMixPct, 0, 100);
  if (p <= 15) return "Mostly Noise";
  if (p >= 85) return "Mostly Fan";
  return `${Math.round(100 - p)}/${Math.round(p)} N/F`;
}

function formatExportBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return "0 KB";
  if (b < 1024 * 1024) {
    return `${(b / 1024).toFixed(1)} KB`;
  }
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

function formatExportDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s <= 0) return "60 min";
  if (s < 60) return `${s}s`;
  const mins = Math.round(s / 60);
  return `${mins} min`;
}

function formatExportTimestamp(isoOrMs, locale = undefined) {
  if (!isoOrMs) return "";
  const dt = new Date(isoOrMs);
  if (Number.isNaN(dt.getTime())) return String(isoOrMs);
  try {
    return dt.toLocaleString(locale || undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch (_) {
    return dt.toISOString().replace("T", " ").slice(0, 16);
  }
}

function canonicalizeStationForExport(station) {
  const st = station || DEFAULT_STATION_STATE;
  const validBases = new Set(["none", "colored_noise", "box_fan", "noise_fan_blend"]);
  const baseType = validBases.has(String(st.base_type || "").toLowerCase())
    ? String(st.base_type).toLowerCase()
    : "colored_noise";
  const warmth =
    baseType === "none" ? 0 : Math.round(clampNum(st.warmth ?? 65, 0, 100) * 10) / 10;
  const fanMix =
    baseType === "noise_fan_blend"
      ? Math.round(clampNum(st.fan_mix ?? 50, 0, 100) * 10) / 10
      : 50;

  const layers = [...getActiveNatureLayers(st)].sort();
  const normLevels = getNormalizedNatureLevels(st);
  const activeLevels = {};
  const keptLayers = [];
  for (const key of layers) {
    const lvl = Math.round(clampNum(normLevels[key] ?? 35, 0, 100) * 10) / 10;
    if (lvl > 0) {
      activeLevels[key] = lvl;
      keptLayers.push(key);
    }
  }

  const validFreqs = new Set(["off", "theta", "delta", "warm_drone", "auto_fade_ramp"]);
  let sleepFreq = validFreqs.has(String(st.sleep_frequency || "").toLowerCase())
    ? String(st.sleep_frequency).toLowerCase()
    : "off";
  let freqLevel =
    sleepFreq === "off"
      ? 0
      : Math.round(clampNum(st.frequency_level ?? 15, 0, 25) * 10) / 10;
  if (freqLevel <= 0) {
    sleepFreq = "off";
    freqLevel = 0;
  }
  const telemetryDrift = Math.round(clampNum(st.telemetry_drift ?? 40, 0, 100) * 10) / 10;

  return {
    base_type: baseType,
    warmth,
    fan_mix: fanMix,
    nature_layers: keptLayers,
    nature_levels: activeLevels,
    sleep_frequency: sleepFreq,
    frequency_level: freqLevel,
    telemetry_drift: telemetryDrift,
  };
}

function doesSavedExportMatchStation(exp, station) {
  if (!exp || !exp.exists) return false;
  const sum = exp.settings_summary;
  if (sum && typeof sum === "object" && typeof sum.base_type === "string") {
    const cur = canonicalizeStationForExport(station);
    if (cur.base_type !== sum.base_type) return false;
    if (Math.abs(cur.warmth - Number(sum.warmth || 0)) > 0.05) return false;
    if (Math.abs(cur.fan_mix - Number(sum.fan_mix ?? 50)) > 0.05) return false;
    if (cur.sleep_frequency !== String(sum.sleep_frequency || "off")) return false;
    if (Math.abs(cur.frequency_level - Number(sum.frequency_level || 0)) > 0.05) return false;
    if (Math.abs(cur.telemetry_drift - Number(sum.telemetry_drift || 0)) > 0.05) return false;
    const savedLayers = Array.isArray(sum.nature_layers) ? [...sum.nature_layers].sort() : [];
    if (cur.nature_layers.length !== savedLayers.length) return false;
    for (let i = 0; i < cur.nature_layers.length; i += 1) {
      if (cur.nature_layers[i] !== savedLayers[i]) return false;
      const k = cur.nature_layers[i];
      const savedLvl = Number(sum.nature_levels?.[k] ?? 0);
      if (Math.abs((cur.nature_levels[k] || 0) - savedLvl) > 0.05) return false;
    }
    return true;
  }
  return Boolean(exp.matches_current);
}

function computeLiveTelemetryPreview(station) {
  const st = station || DEFAULT_STATION_STATE;
  const seed = (Number(st.daily_seed) || 20261217) & 0x7fffffff;
  const driftPct = clampNum(st.telemetry_drift ?? 40, 0, 100);
  const driftScale = driftPct / 100;
  const baseWarmth = clampNum(st.warmth ?? 65, 0, 100);
  const activeLayers = getActiveNatureLayers(st);
  const levels = getNormalizedNatureLevels(st);
  const baseNatureMix =
    activeLayers.length > 0
      ? Math.max(...activeLayers.map((k) => levels[k]))
      : 0;

  const u1 = (((seed >> 3) & 0xffff) / 32767.5) - 1.0;
  const u2 = (((seed >> 11) & 0xffff) / 32767.5) - 1.0;
  const u3 = (((seed >> 17) & 0xffff) / 32767.5) - 1.0;

  let warmthNudge = u1 * 6.0;
  let natureNudge = u2 * 8.0;
  const fanHzNudge = u3 * 4.0;
  let oceanCycleNudge = u1 * 2.2;
  const carrierHzNudge = u2 * 8.0;

  const ts = st.telemetry_summary || {};
  const indoorC = typeof ts.indoor_temp_c === "number" ? ts.indoor_temp_c : null;
  const outdoorC = typeof ts.outdoor_temp_c === "number" ? ts.outdoor_temp_c : null;
  if (indoorC !== null && outdoorC !== null) {
    warmthNudge += clampNum((indoorC - outdoorC) * 0.65, -8.0, 12.0);
  } else if (outdoorC !== null) {
    warmthNudge += clampNum((16.0 - outdoorC) * 0.5, -8.0, 10.0);
  }

  const cond = String(ts.weather_condition || "").trim().toLowerCase();
  if (STORMY_CONDITIONS.has(cond)) {
    natureNudge += 12.0;
    warmthNudge += 5.0;
  } else if (RAINY_CONDITIONS.has(cond)) {
    natureNudge += 9.0;
    warmthNudge += 3.0;
  } else if (WINDY_CONDITIONS.has(cond)) {
    natureNudge += 6.0;
    oceanCycleNudge -= 1.2;
  }

  if (typeof ts.wind_speed === "number" && Number.isFinite(ts.wind_speed)) {
    oceanCycleNudge -= clampNum((ts.wind_speed - 12.0) * 0.08, -1.5, 2.0);
  }
  if (typeof ts.activity_score === "number" && Number.isFinite(ts.activity_score)) {
    const centered = clampNum(ts.activity_score, 0.0, 1.0) - 0.35;
    warmthNudge += centered * 11.0;
    oceanCycleNudge += centered * 1.8;
  }

  const effWarmth = clampNum(baseWarmth + warmthNudge * driftScale, 0, 100);
  const effNatureMix =
    activeLayers.length > 0
      ? clampNum(baseNatureMix + natureNudge * driftScale, 0, 100)
      : 0;
  const effAlpha = (effWarmth / 100) * 2.2;

  return {
    seed,
    driftPct,
    baseWarmth,
    effWarmth,
    warmthDelta: effWarmth - baseWarmth,
    effAlpha,
    baseNatureMix,
    effNatureMix,
    natureDelta: activeLayers.length > 0 ? effNatureMix - baseNatureMix : 0,
    fanHzDelta: fanHzNudge * driftScale,
    oceanCycleDelta: oceanCycleNudge * driftScale,
    carrierHzDelta: carrierHzNudge * driftScale,
    effCarrierHz: 124.0 + carrierHzNudge * driftScale,
    u1,
    u2,
    u3,
  };
}

function generateUniqueCardId() {
  return `${CARD_PREFIX}_${Math.random().toString(36).slice(2, 9)}`;
}

function getStorageKey(cardId) {
  return `${STORAGE_PREFIX}_${cardId || "default"}`;
}

function getLockStorageKey(cardId) {
  return `${STORAGE_PREFIX}_lock_${cardId || "default"}`;
}

function computeConfigSignature(config) {
  if (!config || typeof config !== "object") return "";
  const normalized = {
    ...deepClone(DEFAULT_CONFIG),
    ...deepClone(config),
    type: `custom:${CARD_TAG}`,
    card_id: config.card_id || "default",
  };
  const sorted = {};
  for (const key of Object.keys(normalized).sort()) {
    sorted[key] = normalized[key];
  }
  return JSON.stringify(sorted);
}

function parseOverrideEnvelope(rawEntry, expectedBaseSig = null) {
  if (!rawEntry || typeof rawEntry !== "object") return null;
  if (rawEntry.config && typeof rawEntry.config === "object") {
    if (
      expectedBaseSig &&
      typeof rawEntry.base_sig === "string" &&
      rawEntry.base_sig.length > 0 &&
      rawEntry.base_sig !== expectedBaseSig
    ) {
      return null;
    }
    return {
      base_sig: typeof rawEntry.base_sig === "string" ? rawEntry.base_sig : "",
      updated_at: Number(rawEntry.updated_at) || 0,
      config: deepClone(rawEntry.config),
    };
  }
  return {
    base_sig: "",
    updated_at: 0,
    config: deepClone(rawEntry),
  };
}

function readLocalConfigOverride(cardId, expectedBaseSig = null) {
  try {
    const key = getStorageKey(cardId);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const envelope = parseOverrideEnvelope(parsed, expectedBaseSig);
    if (!envelope && parsed && typeof parsed === "object" && parsed.base_sig) {
      window.localStorage.removeItem(key);
    }
    return envelope;
  } catch (_) {
    return null;
  }
}

function writeLocalConfigOverride(cardId, config, baseSig = "", updatedAt = Date.now()) {
  const envelope = {
    base_sig: baseSig || "",
    updated_at: Number(updatedAt) || Date.now(),
    config: deepClone(config),
  };
  try {
    window.localStorage.setItem(getStorageKey(cardId), JSON.stringify(envelope));
  } catch (_) {
    // Ignore storage quota errors
  }
  return envelope;
}

function readLocalAdminLock(cardId, expectedBaseSig = null) {
  try {
    const raw = window.localStorage.getItem(getLockStorageKey(cardId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (
      expectedBaseSig &&
      typeof parsed.base_sig === "string" &&
      parsed.base_sig.length > 0 &&
      parsed.base_sig !== expectedBaseSig
    ) {
      window.localStorage.removeItem(getLockStorageKey(cardId));
      return null;
    }
    if (typeof parsed.admin_lock === "boolean") {
      return parsed.admin_lock;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function writeLocalAdminLock(cardId, locked, baseSig = "") {
  try {
    window.localStorage.setItem(
      getLockStorageKey(cardId),
      JSON.stringify({
        base_sig: baseSig || "",
        updated_at: Date.now(),
        admin_lock: Boolean(locked),
      })
    );
  } catch (_) {
    // Ignore storage quota errors
  }
}

function clearLocalConfigOverride(cardId) {
  try {
    window.localStorage.removeItem(getStorageKey(cardId));
    window.localStorage.removeItem(getLockStorageKey(cardId));
  } catch (_) {
    // Ignore storage errors
  }
}

function clearUserConfigOverride(hass, cardId) {
  clearLocalConfigOverride(cardId);
  if (hass && typeof hass.callWS === "function") {
    Promise.resolve(
      hass.callWS({
        type: "frontend/set_user_data",
        key: getStorageKey(cardId),
        value: null,
      })
    ).catch(() => {});
  }
}

function sanitizeOverrideForCaller(overrideCfg, isAdmin, isLocked) {
  if (!overrideCfg || typeof overrideCfg !== "object") return {};
  const clean = deepClone(overrideCfg);
  if (!isAdmin) {
    delete clean.admin_lock;
    delete clean.admin_control_only;
    if (isLocked) {
      for (const k of Object.keys(clean)) {
        if (!USER_SCOPED_KEYS.has(k)) {
          delete clean[k];
        }
      }
    }
  }
  return clean;
}

function formatHaEntityName(hass, stateObj, fallbackId = "") {
  if (stateObj && hass && typeof hass.formatEntityName === "function") {
    try {
      const formatted = hass.formatEntityName(stateObj);
      if (typeof formatted === "string" && formatted.trim()) {
        return formatted.trim();
      }
    } catch (_) {}
  }
  const friendly = stateObj?.attributes?.friendly_name;
  if (typeof friendly === "string" && friendly.trim()) {
    return friendly.trim();
  }
  return stateObj?.entity_id || fallbackId || "Speaker";
}

function formatHaEntityState(hass, stateObj) {
  if (!stateObj) return "Unavailable";
  if (hass && typeof hass.formatEntityState === "function") {
    try {
      return hass.formatEntityState(stateObj);
    } catch (_) {}
  }
  return String(stateObj.state ?? "Unavailable");
}

function dispatchHaMoreInfo(targetEl, entityId) {
  if (!targetEl || !entityId) return;
  targetEl.dispatchEvent(
    new CustomEvent("hass-more-info", {
      detail: { entityId },
      bubbles: true,
      composed: true,
    })
  );
}

const VALID_HAPTIC_TYPES = Object.freeze(
  new Set(["light", "medium", "heavy", "selection", "success", "warning", "failure"])
);
const HAPTIC_SELECTION_THROTTLE_MS = 50;
const HAPTIC_PENDING_DEFAULT_TTL_MS = 8000;

function isHapticTargetDisabled(el) {
  if (!el || typeof el !== "object") return true;
  if (el.disabled === true) return true;
  if (typeof el.matches === "function" && el.matches(":disabled")) return true;
  if (typeof el.getAttribute === "function" && el.getAttribute("aria-disabled") === "true") {
    return true;
  }
  if (typeof el.closest === "function" && el.closest("[disabled], [aria-disabled='true']")) {
    return true;
  }
  return false;
}

function dispatchCompanionHaptic(type = "light") {
  if (typeof window === "undefined" || !VALID_HAPTIC_TYPES.has(type)) return;
  window.dispatchEvent(new CustomEvent("haptic", { detail: type }));
}

function resolveAssetUrl(relativePath, hass = null) {
  const clean = String(relativePath || "").replace(/^\/+/, "");
  if (clean && Object.prototype.hasOwnProperty.call(INLINE_ASSETS, clean)) {
    return INLINE_ASSETS[clean];
  }

  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      /^https?:/i.test(import.meta.url) &&
      /\/(?:hacsfiles|local\/community|[a-z0-9_]+_static)\//i.test(import.meta.url)
    ) {
      const moduleDir = new URL("./", import.meta.url);
      return clean ? new URL(`assets/${clean}`, moduleDir).href : new URL("assets", moduleDir).href;
    }
  } catch (_) {}

  const canonicalPath = clean ? `${ASSET_BASE_URL}/${clean}` : ASSET_BASE_URL;

  if (hass && typeof hass.hassUrl === "function") {
    try {
      const resolved = hass.hassUrl(canonicalPath);
      if (typeof resolved === "string" && resolved.length > 0) {
        return resolved;
      }
    } catch (_) {}
  }

  if (typeof hass?.auth?.data?.hassUrl === "string" && hass.auth.data.hassUrl.length > 0) {
    try {
      return new URL(canonicalPath, hass.auth.data.hassUrl).href;
    } catch (_) {}
  }

  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      /^https?:/i.test(import.meta.url)
    ) {
      return new URL(canonicalPath, import.meta.url).href;
    }
  } catch (_) {}

  return canonicalPath;
}

function resolveSignedEndpointUrl(rawPathOrUrl, hass = null) {
  const clean = String(rawPathOrUrl || "").trim();
  if (!clean) return "";
  if (/^(?:https?:|blob:|data:)/i.test(clean)) return clean;
  if (hass && typeof hass.hassUrl === "function") {
    try {
      const resolved = hass.hassUrl(clean);
      if (typeof resolved === "string" && resolved.length > 0) {
        return resolved;
      }
    } catch (_) {}
  }
  if (typeof hass?.auth?.data?.hassUrl === "string" && hass.auth.data.hassUrl.length > 0) {
    try {
      return new URL(clean, hass.auth.data.hassUrl).href;
    } catch (_) {}
  }
  return clean;
}

const MEDIA_PLAYER_ENTITY_SELECTOR = Object.freeze({
  entity: Object.freeze({ domain: "media_player" }),
});

let _haSelectorChunkPromise = null;
function ensureHaSelectorLoaded() {
  if (typeof customElements === "undefined") {
    return Promise.resolve(false);
  }
  if (customElements.get("ha-selector")) {
    return Promise.resolve(true);
  }
  if (_haSelectorChunkPromise) {
    return _haSelectorChunkPromise;
  }
  _haSelectorChunkPromise = (async () => {
    try {
      if (typeof window !== "undefined" && typeof window.loadCardHelpers === "function") {
        const helpers = await window.loadCardHelpers();
        if (helpers && typeof helpers.createCardElement === "function") {
          try {
            const dummy = await helpers.createCardElement({ type: "entities", entities: [] });
            await dummy?.constructor?.getConfigElement?.();
          } catch (_) {}
        }
      }
    } catch (_) {}
    if (customElements.get("ha-selector")) {
      return true;
    }
    for (const coreTag of [
      "hui-entities-card",
      "hui-media-control-card",
      "hui-tile-card",
      "hui-glance-card",
    ]) {
      try {
        const CoreCard = customElements.get(coreTag);
        if (CoreCard && typeof CoreCard.getConfigElement === "function") {
          await CoreCard.getConfigElement();
          if (customElements.get("ha-selector")) {
            return true;
          }
        }
      } catch (_) {}
    }
    return Boolean(customElements.get("ha-selector"));
  })();
  return _haSelectorChunkPromise;
}

/* -------------------------------------------------------------------------- */
/* Shared Visual Settings Editor (`<aether-noise-editor>`)                    */
/* -------------------------------------------------------------------------- */

class AetherNoiseEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._hass = null;
    this._lovelace = null;
    this._rendered = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._selectorCache = new Map();
    this._lastAdminFlag = undefined;
    this._lastUserId = undefined;
  }

  connectedCallback() {
    this._warmNativeHaSelector();
    if (this._rendered) {
      this._syncHaPickers();
    }
  }

  disconnectedCallback() {
    if (!this._rendered || !this.shadowRoot) return;
    for (const slotEl of this.shadowRoot.querySelectorAll("[data-picker-slot-for]")) {
      if (slotEl._blurTimer) {
        clearTimeout(slotEl._blurTimer);
        slotEl._blurTimer = null;
      }
      slotEl._isInteracting = false;
      if (slotEl.dataset.pickerMode === "ha-selector") {
        slotEl.replaceChildren();
        delete slotEl.dataset.pickerMode;
        slotEl._lastEntitySig = undefined;
      }
    }
  }

  _warmNativeHaSelector() {
    if (typeof customElements === "undefined" || customElements.get("ha-selector")) {
      return;
    }
    if (typeof customElements.whenDefined === "function" && !this._waitingForHaSelector) {
      this._waitingForHaSelector = true;
      customElements
        .whenDefined("ha-selector")
        .then(() => {
          this._waitingForHaSelector = false;
          if (this._rendered && this.isConnected) {
            this._syncHaPickers();
          }
        })
        .catch(() => {
          this._waitingForHaSelector = false;
        });
    }
    ensureHaSelectorLoaded().then((ready) => {
      if (ready && this._rendered && this.isConnected) {
        this._syncHaPickers();
      }
    });
  }

  _getMemoizedEntitySelector(field) {
    if (field.domain === "media_player") {
      return MEDIA_PLAYER_ENTITY_SELECTOR;
    }
    const cacheKey = `${field.key}:${JSON.stringify(field.domain || "")}`;
    if (!this._selectorCache.has(cacheKey)) {
      this._selectorCache.set(
        cacheKey,
        Object.freeze({
          entity: Object.freeze(field.domain ? { domain: field.domain } : {}),
        })
      );
    }
    return this._selectorCache.get(cacheKey);
  }

  _computePickerDomainSig(hass, field) {
    const states = hass?.states;
    if (!states || typeof states !== "object") return "";
    const domains = field.domain
      ? new Set(
          (Array.isArray(field.domain) ? field.domain : [field.domain]).map((d) =>
            String(d).toLowerCase()
          )
        )
      : null;
    const parts = [String(hass?.locale?.language || ""), String(Boolean(hass?.themes?.darkMode))];
    for (const entId of Object.keys(states).sort()) {
      const dom = entId.split(".")[0].toLowerCase();
      if (domains && !domains.has(dom)) continue;
      const st = states[entId];
      parts.push(
        `${entId}:${st?.state || ""}:${st?.attributes?.friendly_name || ""}:${st?.attributes?.icon || ""}`
      );
    }
    return parts.join("|");
  }

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const el = e.composedPath().find((n) => n?.dataset?.haptic);
        if (!el || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(el.dataset.haptic);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    if (this._config?.haptics === false) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (!VALID_HAPTIC_TYPES.has(type)) return;
    if (type === "selection") {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - (this._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) return;
      this._lastSelectionHaptic = now;
    }
    dispatchCompanionHaptic(type);
  }

  set hass(hass) {
    const nextAdmin = hass?.user?.is_admin;
    const nextUserId = hass?.user?.id;
    this._hass = hass;
    if (this._rendered) {
      if (nextAdmin !== this._lastAdminFlag || nextUserId !== this._lastUserId) {
        this._lastAdminFlag = nextAdmin;
        this._lastUserId = nextUserId;
        this._syncAdminVisibility();
      }
      this._syncHaPickers();
    }
  }

  get hass() {
    return this._hass;
  }

  set lovelace(lovelace) {
    this._lovelace = lovelace;
  }

  get lovelace() {
    return this._lovelace;
  }

  setConfig(config) {
    const incoming = deepClone(config || {});
    this._config = {
      ...deepClone(DEFAULT_CONFIG),
      ...incoming,
      type: `custom:${CARD_TAG}`,
      card_id: incoming.card_id || this._config.card_id || null,
    };

    if (!this._rendered) {
      this._buildDOM();
    }
    this._syncControlsFromConfig();
    this._syncAdminVisibility();
  }

  _isCurrentUserAdmin() {
    if (this._hass && this._hass.user) {
      return this._hass.user.is_admin === true;
    }
    return this.dataset.role !== "live-editor" && this.dataset.liveDrawer !== "true";
  }

  _isVisibleAdminUser() {
    return Boolean(this._hass && this._hass.user && this._hass.user.is_admin === true);
  }

  _isEffectiveLocked() {
    return Boolean(this._config?.admin_lock ?? DEFAULT_CONFIG.admin_lock);
  }

  _syncAdminVisibility() {
    if (!this._rendered) return;
    const isAdmin = this._isCurrentUserAdmin();
    const isVisibleAdmin = this._isVisibleAdminUser();
    const isLocked = this._isEffectiveLocked();

    const rows = this.shadowRoot.querySelectorAll(".control-row");
    for (const row of rows) {
      if (row.dataset.adminOnly === "true") {
        row.hidden = !isVisibleAdmin;
      } else if (!isAdmin && isLocked && row.dataset.scope !== "user") {
        row.hidden = true;
      } else {
        row.hidden = false;
      }
    }

    const footer = this.shadowRoot.querySelector('[data-role="editor-footer"]');
    if (footer) {
      footer.hidden = !isAdmin && isLocked;
    }
  }

  _buildDOM() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          box-sizing: border-box;
          font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, Noto, system-ui, -apple-system, sans-serif));
          color: var(--primary-text-color, #212121);
        }
        [hidden] {
          display: none !important;
        }
        ha-icon {
          --mdc-icon-size: 16px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        ha-selector {
          display: block;
          width: 100%;
        }
        .editor-root {
          display: flex;
          flex-direction: column;
          gap: 14px;
          padding: 4px 0;
        }
        .control-row {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .control-row.inline {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .control-row.admin-lock-box {
          padding: 8px 10px;
          border-radius: 8px;
          background: var(--secondary-background-color, #f5f5f5);
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
        }
        .control-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          font-size: 13px;
          font-weight: 500;
          color: var(--primary-text-color, #212121);
        }
        .label-with-icon {
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .value-badge {
          font-variant-numeric: tabular-nums;
          font-size: 11.5px;
          font-weight: 600;
          padding: 2px 8px;
          border-radius: 999px;
          background: var(--secondary-background-color, rgba(3, 169, 244, 0.12));
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
          color: var(--primary-text-color, #212121);
        }
        input[type="text"],
        select {
          width: 100%;
          box-sizing: border-box;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--input-idle-line-color, var(--divider-color, rgba(0, 0, 0, 0.22)));
          background: var(--ha-card-background, var(--card-background-color, #ffffff));
          color: var(--primary-text-color, #212121);
          font-size: 13px;
          outline: none;
        }
        input[type="text"]:focus,
        select:focus {
          border-color: var(--primary-color, #03a9f4);
        }
        input[type="text"]:focus-visible,
        select:focus-visible,
        input[type="range"]:focus-visible,
        input[type="checkbox"]:focus-visible,
        .reset-btn:focus-visible {
          outline: 2px solid var(--primary-color, #03a9f4);
          outline-offset: 2px;
        }
        input[type="range"] {
          width: 100%;
          accent-color: var(--primary-color, #03a9f4);
          cursor: pointer;
        }
        input[type="checkbox"] {
          width: 18px;
          height: 18px;
          accent-color: var(--primary-color, #03a9f4);
          cursor: pointer;
          flex-shrink: 0;
        }
        .editor-footer {
          display: flex;
          justify-content: flex-end;
          padding-top: 8px;
          border-top: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
        }
        .reset-btn {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          border: 1px solid var(--error-color, #db4437);
          border-color: color-mix(in srgb, var(--error-color, #db4437) 45%, transparent);
          background: rgba(219, 68, 55, 0.1);
          background: color-mix(in srgb, var(--error-color, #db4437) 10%, transparent);
          color: var(--error-color, #db4437);
          border-radius: 8px;
          padding: 7px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .reset-btn:hover {
          background: rgba(219, 68, 55, 0.18);
          background: color-mix(in srgb, var(--error-color, #db4437) 18%, transparent);
        }
      </style>
      <div class="editor-root" data-role="editor-controls"></div>
      <div class="editor-footer" data-role="editor-footer">
        <button type="button" class="reset-btn" data-role="reset-defaults" data-haptic="heavy">
          <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
          <span>Reset to Defaults</span>
        </button>
      </div>
    `;

    this._initHaptics();
    this._warmNativeHaSelector();
    const container = this.shadowRoot.querySelector('[data-role="editor-controls"]');

    for (const field of EDITOR_SCHEMA) {
      const row = document.createElement("div");
      row.className = field.type === "boolean" ? "control-row inline" : "control-row";
      if (field.isAdminLock) {
        row.classList.add("admin-lock-box");
        row.dataset.role = "admin-lock-row";
      }
      if (field.scope === "user") {
        row.dataset.scope = "user";
      }
      if (field.adminOnly) {
        row.dataset.adminOnly = "true";
        row.hidden = this._hass?.user?.is_admin !== true;
      }

      if (field.type === "boolean") {
        const label = document.createElement("label");
        label.className = "control-header";
        label.setAttribute("for", `ctrl-${field.key}`);
        if (field.isAdminLock) {
          const wrap = document.createElement("span");
          wrap.className = "label-with-icon";
          const icon = document.createElement("ha-icon");
          icon.setAttribute("icon", "mdi:shield-lock-outline");
          icon.setAttribute("aria-hidden", "true");
          const txt = document.createElement("span");
          txt.textContent = field.label;
          wrap.append(icon, txt);
          label.appendChild(wrap);
        } else {
          label.textContent = field.label;
        }

        const input = document.createElement("input");
        input.type = "checkbox";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        if (field.isAdminLock) {
          input.dataset.role = "admin-lock";
        }
        if (field.scope === "user") {
          input.dataset.scope = "user";
        }
        if (field.key !== "haptics") {
          input.dataset.haptic = "light";
        }
        input.addEventListener("change", () => {
          this._updateField(field.key, input.checked);
          this._syncAdminVisibility();
          if (field.key === "haptics" && input.checked) {
            this._haptic("light");
          }
          if (
            (field.key === "admin_lock" || field.key === "admin_control_only") &&
            this._hass?.user?.is_admin === true &&
            typeof this._hass?.callWS === "function"
          ) {
            Promise.resolve(
              this._hass.callWS({
                type: `${INTEGRATION_DOMAIN}/mutate`,
                action: "update_global_settings",
                payload: { [field.key]: input.checked },
              })
            ).catch(() => {});
          }
        });

        row.append(label, input);
      } else if (field.type === "range") {
        const header = document.createElement("div");
        header.className = "control-header";

        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;

        const badge = document.createElement("span");
        badge.className = "value-badge";
        badge.dataset.badgeFor = field.key;

        header.append(label, badge);

        const input = document.createElement("input");
        input.type = "range";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        input.min = String(field.min ?? 0);
        input.max = String(field.max ?? 100);
        input.step = String(field.step ?? 1);
        input.addEventListener("input", () => {
          const numericVal = Number(input.value);
          badge.textContent = `${numericVal}${field.unit || ""}`;
          if (String(numericVal) !== input.dataset.lastStepVal) {
            input.dataset.lastStepVal = String(numericVal);
            this._haptic("selection");
          }
          this._updateField(field.key, numericVal);
        });

        row.append(header, input);
      } else if (field.type === "select") {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const select = document.createElement("select");
        select.id = `ctrl-${field.key}`;
        select.dataset.key = field.key;
        for (const opt of field.options || []) {
          const optionEl = document.createElement("option");
          optionEl.value = opt.value;
          optionEl.textContent = opt.label;
          select.appendChild(optionEl);
        }
        select.addEventListener("change", () => {
          this._haptic("selection");
          this._updateField(field.key, select.value);
        });

        row.append(header, select);
      } else if (field.type === "entity") {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const pickerSlot = document.createElement("div");
        pickerSlot.dataset.pickerSlotFor = field.key;
        this._bindPickerInteractionGuard(pickerSlot, field);
        this._mountPickerControl(pickerSlot, field);

        row.append(header, pickerSlot);
      } else {
        const header = document.createElement("div");
        header.className = "control-header";
        const label = document.createElement("label");
        label.setAttribute("for", `ctrl-${field.key}`);
        label.textContent = field.label;
        header.append(label);

        const input = document.createElement("input");
        input.type = "text";
        input.id = `ctrl-${field.key}`;
        input.dataset.key = field.key;
        input.placeholder = field.placeholder || "";
        input.addEventListener("input", () => {
          this._updateField(field.key, input.value);
        });

        row.append(header, input);
      }

      container.appendChild(row);
    }

    const resetBtn = this.shadowRoot.querySelector('[data-role="reset-defaults"]');
    resetBtn.addEventListener("click", () => {
      if (this._isEffectiveLocked() && !this._isCurrentUserAdmin()) {
        return;
      }
      this._resetToDefaults();
    });

    this._rendered = true;
    this._lastAdminFlag = this._hass?.user?.is_admin;
    this._lastUserId = this._hass?.user?.id;
    this._syncAdminVisibility();
    this._syncHaPickers();
  }

  _bindPickerInteractionGuard(slotEl, field) {
    if (!slotEl || slotEl._guardBound) return;
    slotEl._guardBound = true;
    slotEl._isInteracting = false;
    slotEl._blurTimer = null;

    const markActive = () => {
      if (slotEl._blurTimer) {
        clearTimeout(slotEl._blurTimer);
        slotEl._blurTimer = null;
      }
      slotEl._isInteracting = true;
    };

    const scheduleRelease = () => {
      if (slotEl._blurTimer) {
        clearTimeout(slotEl._blurTimer);
      }
      slotEl._blurTimer = setTimeout(() => {
        slotEl._blurTimer = null;
        const stillFocused =
          (typeof slotEl.matches === "function" && slotEl.matches(":focus-within")) ||
          (this.shadowRoot?.activeElement && slotEl.contains(this.shadowRoot.activeElement));
        if (!stillFocused) {
          slotEl._isInteracting = false;
          if (slotEl._pendingHassSync && this._rendered && this.isConnected) {
            slotEl._pendingHassSync = false;
            this._syncSinglePickerSlot(slotEl, field);
          }
        }
      }, 260);
    };

    slotEl.addEventListener("pointerdown", markActive, { passive: true });
    slotEl.addEventListener("touchstart", markActive, { passive: true });
    slotEl.addEventListener("focusin", markActive);
    slotEl.addEventListener("focusout", scheduleRelease);
  }

  _isPickerSlotBusy(slotEl) {
    if (!slotEl) return false;
    if (slotEl._isInteracting) return true;
    if (typeof slotEl.matches === "function" && slotEl.matches(":focus-within")) {
      return true;
    }
    const active = this.shadowRoot?.activeElement;
    return Boolean(active && slotEl.contains(active));
  }

  _isInsideHomeAssistantContext() {
    if (!this.isConnected) return false;
    let node = this;
    while (node) {
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HOME-ASSISTANT") {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }
    return false;
  }

  _hasLiveHaSelectorHass() {
    const HaSel = typeof customElements !== "undefined" ? customElements.get("ha-selector") : null;
    if (HaSel && HaSel.isForgeSandboxShim === true) {
      return Boolean(this.isConnected && this._hass && typeof this._hass === "object");
    }
    return Boolean(
      this._isInsideHomeAssistantContext() &&
        this._hass &&
        typeof this._hass === "object" &&
        typeof this._hass.localize === "function" &&
        this._hass.states &&
        typeof this._hass.states === "object"
    );
  }

  _mountPickerControl(slotEl, field) {
    if (!slotEl) return;
    const useHaSelector =
      this._hasLiveHaSelectorHass() &&
      typeof customElements !== "undefined" &&
      Boolean(customElements.get("ha-selector"));
    const desiredMode = useHaSelector ? "ha-selector" : "fallback-select";
    if (slotEl.dataset.pickerMode === desiredMode) return;
    if (
      desiredMode === "ha-selector" &&
      slotEl.dataset.pickerMode &&
      this._isPickerSlotBusy(slotEl)
    ) {
      slotEl._pendingHassSync = true;
      return;
    }

    slotEl.replaceChildren();
    slotEl.dataset.pickerMode = desiredMode;
    slotEl._lastEntitySig = undefined;
    const curVal = String(this._config[field.key] ?? DEFAULT_CONFIG[field.key] ?? "").trim();

    if (useHaSelector) {
      const sel = document.createElement("ha-selector");
      sel.id = `ctrl-${field.key}`;
      sel.dataset.key = field.key;
      sel.dataset.haSelectorKind = "entity";
      sel.hass = this._hass;
      sel.label = "";
      sel.required = false;
      sel.selector = this._getMemoizedEntitySelector(field);
      slotEl._lastEntitySig = this._computePickerDomainSig(this._hass, field);
      sel.value = curVal || undefined;
      sel.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const nextVal = typeof ev.detail?.value === "string" ? ev.detail.value.trim() : "";
        if (nextVal !== String(this._config[field.key] ?? "")) {
          this._haptic("selection");
          this._updateField(field.key, nextVal);
        }
      });
      slotEl.appendChild(sel);
      return;
    }

    // Touch-safe domain-filtered native <select> fallback when <ha-selector> is not yet upgraded
    const select = document.createElement("select");
    select.id = `ctrl-${field.key}`;
    select.dataset.key = field.key;
    select.setAttribute("aria-label", field.label);
    select.addEventListener("change", () => {
      this._haptic("selection");
      this._updateField(field.key, select.value);
    });
    slotEl.appendChild(select);
    this._populateFallbackEntitySelect(select, field, curVal);
    slotEl._lastEntitySig = this._computePickerDomainSig(this._hass, field);
  }

  _populateFallbackEntitySelect(selectEl, field, selectedVal = "") {
    if (!selectEl) return;
    const states = this._hass?.states || {};
    const domains = field.domain
      ? new Set(
          (Array.isArray(field.domain) ? field.domain : [field.domain]).map((d) =>
            String(d).toLowerCase()
          )
        )
      : null;

    const optionNodes = [];
    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = field.placeholder || "None (auto-select speaker)";
    optionNodes.push(noneOpt);

    const seen = new Set([""]);
    for (const [entId, st] of Object.entries(states).sort(([a], [b]) => a.localeCompare(b))) {
      const dom = entId.split(".")[0].toLowerCase();
      if (domains && !domains.has(dom)) continue;
      seen.add(entId);
      const opt = document.createElement("option");
      opt.value = entId;
      const friendly = formatHaEntityName(this._hass, st, entId);
      opt.textContent = friendly !== entId ? `${friendly} (${entId})` : entId;
      optionNodes.push(opt);
    }

    if (selectedVal && !seen.has(selectedVal)) {
      const customOpt = document.createElement("option");
      customOpt.value = selectedVal;
      customOpt.textContent = selectedVal;
      optionNodes.push(customOpt);
    }

    selectEl.replaceChildren(...optionNodes);
    selectEl.value = selectedVal;
  }

  _syncSinglePickerSlot(slotEl, field) {
    this._mountPickerControl(slotEl, field);
    const nextSig = this._computePickerDomainSig(this._hass, field);
    const sel = slotEl.querySelector("ha-selector");
    if (sel && this._hasLiveHaSelectorHass()) {
      if (!sel.hass || nextSig !== slotEl._lastEntitySig) {
        if (sel.hass && this._isPickerSlotBusy(slotEl)) {
          slotEl._pendingHassSync = true;
          return;
        }
        sel.hass = this._hass;
        slotEl._lastEntitySig = nextSig;
      }
      return;
    }

    const fallbackSelect = slotEl.querySelector("select");
    if (fallbackSelect && nextSig !== slotEl._lastEntitySig) {
      if (this._isPickerSlotBusy(slotEl)) {
        slotEl._pendingHassSync = true;
        return;
      }
      const curVal = String(this._config[field.key] ?? DEFAULT_CONFIG[field.key] ?? "").trim();
      this._populateFallbackEntitySelect(fallbackSelect, field, curVal);
      slotEl._lastEntitySig = nextSig;
    }
  }

  _syncHaPickers() {
    if (!this._rendered) return;
    for (const field of EDITOR_SCHEMA) {
      if (field.type !== "entity") continue;
      const slotEl = this.shadowRoot.querySelector(`[data-picker-slot-for="${field.key}"]`);
      if (!slotEl) continue;
      this._syncSinglePickerSlot(slotEl, field);
    }
  }

  _syncControlsFromConfig() {
    if (!this._rendered) return;
    for (const field of EDITOR_SCHEMA) {
      const control = this.shadowRoot.querySelector(`[data-key="${field.key}"]`);
      if (!control) continue;
      const val = this._config[field.key] ?? DEFAULT_CONFIG[field.key];
      if (field.type === "boolean") {
        control.checked = Boolean(val);
      } else if (control.tagName === "HA-SELECTOR") {
        const cleanVal = String(val ?? "").trim();
        if (String(control.value ?? "") !== cleanVal) {
          control.value = cleanVal || undefined;
        }
      } else {
        if (this.shadowRoot.activeElement !== control) {
          control.value = String(val ?? "");
        }
        if (field.type === "range") {
          control.dataset.lastStepVal = String(val ?? "");
        }
      }

      const badge = this.shadowRoot.querySelector(`[data-badge-for="${field.key}"]`);
      if (badge) {
        badge.textContent =
          field.type === "range" ? `${val}${field.unit || ""}` : String(val ?? "");
      }
    }
  }

  _updateField(key, value) {
    if (this._isEffectiveLocked() && !this._isCurrentUserAdmin() && !USER_SCOPED_KEYS.has(key)) {
      return;
    }
    const nextConfig = {
      ...deepClone(this._config),
      [key]: value,
      type: `custom:${CARD_TAG}`,
    };
    this._config = nextConfig;
    this._emitConfigChanged(nextConfig);
  }

  _resetToDefaults() {
    const preservedCardId = this._config?.card_id || generateUniqueCardId();
    const resetConfig = {
      ...deepClone(DEFAULT_CONFIG),
      type: `custom:${CARD_TAG}`,
      card_id: preservedCardId,
    };
    this._config = resetConfig;
    this._syncControlsFromConfig();
    this._syncAdminVisibility();
    if (
      this._hass?.user?.is_admin === true &&
      typeof this._hass?.callWS === "function"
    ) {
      Promise.resolve(
        this._hass.callWS({
          type: `${INTEGRATION_DOMAIN}/mutate`,
          action: "update_global_settings",
          payload: {
            admin_lock: Boolean(DEFAULT_CONFIG.admin_lock),
            admin_control_only: Boolean(DEFAULT_CONFIG.admin_control_only),
          },
        })
      ).catch(() => {});
    }
    this._emitConfigChanged(resetConfig);
  }

  _emitConfigChanged(updatedConfig) {
    if (this.dataset.role !== "live-editor" && this.dataset.liveDrawer !== "true") {
      clearUserConfigOverride(this._hass, updatedConfig.card_id || "default");
    }

    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: deepClone(updatedConfig) },
        bubbles: true,
        composed: true,
      })
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Main Bundled Lovelace Card (`<aether-noise>`)                              */
/* -------------------------------------------------------------------------- */

class AetherNoiseCard extends HTMLElement {
  static generateCardId() {
    return generateUniqueCardId();
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  static getStubConfig() {
    return {
      ...deepClone(DEFAULT_CONFIG),
      card_id: AetherNoiseCard.generateCardId(),
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._baseConfig = deepClone(DEFAULT_CONFIG);
    this._baseSig = "";
    this._localOverrideUpdatedAt = 0;
    this._hydratedUserDataKey = null;
    this._hydratingUserDataKey = null;
    this._hass = null;
    this._isPanel = false;
    this._editPreview = false;
    this._pickerPreviewMode = false;
    this._drawerOpen = false;
    this._activeInfoTopic = null;
    this._activeInfoAnchor = null;
    this._pctEditSpec = null;
    this._presetModalMode = null;
    this._presetModalTargetId = "";
    this._presetActionPending = false;
    this._lastPresetOptionsSig = "";
    this._domBuilt = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._pendingHaptics = new Map();

    this._station = deepClone(DEFAULT_STATION_STATE);
    this._lastNonZeroBaseType = "colored_noise";
    this._lastNonZeroFreqMode = "theta";
    this._lastNonZeroDrift = 40;
    this._lastActiveNatureSource = "ocean";
    this._renderedNatureRowKey = "";

    this._globalAdminLock = null;
    this._globalAdminOnly = false;
    this._backendHydrated = false;
    this._wsUnsub = null;
    this._wsConnRef = null;
    this._wsSubscribing = false;
    this._pendingMixerPatch = {};
    this._mixerDebounceTimer = null;

    this._selectedSpeaker = "";
    this._userPickedSpeaker = false;
    this._lastConfiguredDefaultSpeaker = "";
    this._selectedDuration = "0";
    this._selectedExportBitrate = "128";
    this._userPickedExportBitrate = false;
    this._showPostDownloadCleanup = false;
    this._exportActionPending = false;
    this._lastExportStatus = "none";
    this._lastExportGenMs = 0;

    this._previewAudio = null;
    this._previewBlobUrl = "";
    this._previewPlaying = false;
    this._previewLoading = false;
    this._previewReqToken = 0;

    this._highlightLayer = 0;
    this._highlightUntil = 0;

    this._statusNotice = "";
    this._statusNoticeTone = "info";
    this._statusNoticeAutoBroadcast = false;
    this._lastShownStationError = "";
    this._lastMediaPlayerSig = "";
    this._lastSyncedServicePresetsSig = undefined;
    this._holdTimer = null;

    this._rafId = null;
    this._resizeObserver = null;
    this._saveDebounceTimer = null;
    this._postLayoutTimer = null;
    this._lastTimestamp = 0;
    this._wavePhase = 0;
    this._boundWindowResize = () => this._handleViewportEnvironmentChange();
    this._boundVisibilityChange = () => this._handleVisibilityChange();
    this._resolveAssetUrl = (relPath) => resolveAssetUrl(relPath, this._hass);
  }

  _triggerLayerHighlight(layerIndex) {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._highlightLayer = Number(layerIndex) || 0;
    this._highlightUntil = now + 1500;
  }

  set isPanel(value) {
    const next = Boolean(value);
    if (this._isPanel !== next) {
      this._isPanel = next;
      if (this.isConnected && !this._pickerPreviewMode) {
        this._applyConfigToView();
      }
    }
  }

  get isPanel() {
    return this._isPanel;
  }

  set preview(value) {
    const next = Boolean(value);
    if (this._editPreview !== next) {
      this._editPreview = next;
      if (this.isConnected && !this._pickerPreviewMode) {
        this._handleViewportEnvironmentChange();
      }
    }
  }

  get preview() {
    return this._editPreview;
  }

  _isEffectiveAdminLocked() {
    const cardId = this._config?.card_id || "default";
    const localLock = readLocalAdminLock(cardId, this._baseSig);
    if (typeof localLock === "boolean") {
      return localLock;
    }
    if (typeof this._config?.admin_lock === "boolean") {
      return this._config.admin_lock;
    }
    if (typeof this._globalAdminLock === "boolean") {
      return this._globalAdminLock;
    }
    return Boolean(DEFAULT_CONFIG.admin_lock);
  }

  _syncDefaultSpeakerFromConfig() {
    const configured = String(this._config?.default_speaker || "").trim();
    if (configured !== this._lastConfiguredDefaultSpeaker) {
      this._lastConfiguredDefaultSpeaker = configured;
      this._userPickedSpeaker = false;
      this._selectedSpeaker = configured;
    } else if (configured && !this._userPickedSpeaker) {
      this._selectedSpeaker = configured;
    }
  }

  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error(`${CARD_TITLE}: Invalid configuration provided.`);
    }

    const clonedIncoming = deepClone(config);
    const resolvedCardId = clonedIncoming.card_id || this._config?.card_id || "default";

    this._baseConfig = {
      ...deepClone(DEFAULT_CONFIG),
      ...clonedIncoming,
      type: `custom:${CARD_TAG}`,
      card_id: resolvedCardId,
    };
    const nextBaseSig = computeConfigSignature(this._baseConfig);
    if (this._baseSig && this._baseSig !== nextBaseSig) {
      this._hydratedUserDataKey = null;
    }
    this._baseSig = nextBaseSig;

    const inEditDialog = this._editPreview || (this.isConnected && this._isInsideEditDialog());
    const localEnv = inEditDialog
      ? null
      : readLocalConfigOverride(resolvedCardId, this._baseSig);
    const localLock = inEditDialog ? null : readLocalAdminLock(resolvedCardId, this._baseSig);
    this._localOverrideUpdatedAt = localEnv ? localEnv.updated_at : 0;

    const baseLock =
      typeof localLock === "boolean"
        ? localLock
        : Boolean(this._baseConfig.admin_lock ?? DEFAULT_CONFIG.admin_lock);
    const isAdmin = this._hass?.user?.is_admin === true;
    const sanitizedLocal = sanitizeOverrideForCaller(localEnv?.config, isAdmin, baseLock);

    this._config = {
      ...deepClone(this._baseConfig),
      ...sanitizedLocal,
      admin_lock: baseLock,
      type: `custom:${CARD_TAG}`,
      card_id: resolvedCardId,
    };

    this._syncDefaultSpeakerFromConfig();

    if (!this._domBuilt) {
      this._buildShadowDOM();
    }

    if (this.isConnected) {
      this._pickerPreviewMode = this._isInsideCardPicker();
      this.dataset.pickerPreview = String(this._pickerPreviewMode);
      if (this._pickerPreviewMode) {
        this._applyPickerPreviewMode();
      } else {
        this._applyConfigToView();
        this._hydrateUserConfigFromHass();
        this._ensureBackendSubscription();
      }
    }

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setConfig === "function") {
      liveEditor.setConfig(this._config);
    }
  }

  _getMediaPlayerSignature(hass) {
    const states = hass?.states;
    if (!states || typeof states !== "object") return "";
    const parts = [];
    for (const key of Object.keys(states).sort()) {
      if (key.startsWith("media_player.")) {
        const st = states[key];
        parts.push(`${key}:${st?.state || ""}:${st?.attributes?.friendly_name || ""}`);
      }
    }
    return parts.join("|");
  }

  set hass(hass) {
    const prevHass = this._hass;
    this._hass = hass;
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor.hass = hass;
    }
    if (!this.isConnected || this._pickerPreviewMode) {
      return;
    }

    const themeChanged =
      !prevHass ||
      prevHass.selectedTheme !== hass?.selectedTheme ||
      prevHass.themes?.darkMode !== hass?.themes?.darkMode;
    if (themeChanged) {
      this._cachedThemeColors = this._readThemeColors();
    }

    const userChanged =
      !prevHass ||
      prevHass.user?.id !== hass?.user?.id ||
      prevHass.user?.is_admin !== hass?.user?.is_admin;
    if (userChanged) {
      this._syncAdminLockUi();
      this._hydrateUserConfigFromHass();
      this._syncControlsFromStation();
    }

    const mpSig = this._getMediaPlayerSignature(hass);
    if (mpSig !== this._lastMediaPlayerSig) {
      this._lastMediaPlayerSig = mpSig;
      this._syncSpeakerSelectOptions();
      this._renderSubscriberChips();
    }

    if (this._wsConnRef && hass?.connection && this._wsConnRef !== hass.connection) {
      this._teardownBackendSubscription();
    }

    const statusObj = hass?.states?.["sensor.aether_noise_status"];
    if (statusObj && prevHass?.states?.["sensor.aether_noise_status"] !== statusObj) {
      if (!this._backendHydrated) {
        this._syncFromFallbackEntities();
      } else {
        const sensorBroadcasting = statusObj.state === "broadcasting";
        const sensorSubCount = Number(statusObj.attributes?.subscriber_count) || 0;
        if (
          sensorBroadcasting !== Boolean(this._station?.is_broadcasting) ||
          sensorSubCount !== Number(this._station?.subscriber_count || 0)
        ) {
          this._syncFromFallbackEntities();
          this._refreshBackendState();
        }
      }
    }

    this._ensureBackendSubscription();

    if (this._domBuilt && String(this._isFullHeightActive()) !== this.dataset.fullscreen) {
      this._handleViewportEnvironmentChange();
    }
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    const liveH =
      this.isConnected && !this._pickerPreviewMode
        ? this.getBoundingClientRect().height
        : 0;
    const h = liveH >= 180 ? liveH : this._getCardHeight();
    return Math.max(1, Math.round(h / 50));
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 9,
      min_rows: 5,
    };
  }

  connectedCallback() {
    if (!this._domBuilt) {
      this._buildShadowDOM();
    }

    this._pickerPreviewMode = this._isInsideCardPicker();
    this.dataset.pickerPreview = String(this._pickerPreviewMode);

    if (this._pickerPreviewMode) {
      this._applyPickerPreviewMode();
      return;
    }

    if ((this._editPreview || this._isInsideEditDialog()) && this._baseConfig) {
      this._localOverrideUpdatedAt = 0;
      this._config = deepClone(this._baseConfig);
      this._syncDefaultSpeakerFromConfig();
    }

    this._setupResizeObserver();
    this._applyConfigToView();
    this._syncSpeakerSelectOptions();
    this._syncControlsFromStation();
    if (typeof document === "undefined" || !document.hidden) {
      this._startAnimationLoop();
    }
    this._hydrateUserConfigFromHass();
    this._ensureBackendSubscription();

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._boundVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._boundWindowResize, { passive: true });
      window.requestAnimationFrame(() => {
        if (this.isConnected && !this._pickerPreviewMode) {
          this._handleViewportEnvironmentChange();
        }
      });
      this._postLayoutTimer = setTimeout(() => {
        this._postLayoutTimer = null;
        if (this.isConnected && !this._pickerPreviewMode) {
          this._handleViewportEnvironmentChange();
        }
      }, 150);
    }
  }

  disconnectedCallback() {
    this._stopAnimationLoop();
    this._stopBrowserPreview();
    this._teardownBackendSubscription();
    this._closeInfoPopover();
    this._closePctEditor();
    this._closePresetModal();
    for (const dlg of this.shadowRoot?.querySelectorAll("dialog[open]") || []) {
      try {
        dlg.close();
      } catch (_) {}
    }
    for (const selEl of this.shadowRoot?.querySelectorAll("select") || []) {
      if (selEl._blurTimer) {
        clearTimeout(selEl._blurTimer);
        selEl._blurTimer = null;
      }
      selEl._isInteracting = false;
    }
    this._pendingHaptics.clear();
    if (this._holdTimer) {
      clearTimeout(this._holdTimer);
      this._holdTimer = null;
    }
    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
      this._mixerDebounceTimer = null;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._boundVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._boundWindowResize);
    }
    if (this._postLayoutTimer) {
      clearTimeout(this._postLayoutTimer);
      this._postLayoutTimer = null;
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
      this._saveDebounceTimer = null;
      this._persistUserConfigOverride();
    }
  }

  _handleVisibilityChange() {
    if (!this.isConnected || this._pickerPreviewMode) return;
    if (typeof document !== "undefined" && document.hidden) {
      this._stopAnimationLoop();
      if (this._previewPlaying || this._previewLoading) {
        this._stopBrowserPreview();
      }
    } else {
      this._lastTimestamp = performance.now();
      this._startAnimationLoop();
      this._refreshBackendState();
    }
  }

  _syncAdminLockUi() {
    if (!this._domBuilt) return;
    const isAdmin = this._hass?.user?.is_admin === true;
    const isLocked = this._isEffectiveAdminLocked();
    const hasUserSettings = USER_SCOPED_KEYS.size > 0;
    const hideGear = Boolean(this._hass) && isLocked && !isAdmin && !hasUserSettings;

    const gearBtn = this.shadowRoot?.querySelector('[data-role="settings-gear"]');
    if (gearBtn) {
      gearBtn.hidden = hideGear;
    }
    if (hideGear && this._drawerOpen) {
      this._toggleDrawer(false);
    }

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor._syncAdminVisibility === "function") {
      liveEditor._syncAdminVisibility();
    }
  }

  /* -------------- Browser / Companion App Audio Preview -------------------- */

  _syncPreviewButtonUi() {
    if (!this._domBuilt) return;
    const btn = this.shadowRoot?.querySelector('[data-role="preview-btn"]');
    const icon = this.shadowRoot?.querySelector('[data-role="preview-icon"]');
    if (!btn || !icon) return;

    const active = Boolean(this._previewPlaying || this._previewLoading);
    btn.setAttribute("aria-pressed", String(active));
    btn.dataset.playing = String(active);
    icon.setAttribute("icon", active ? "mdi:stop" : "mdi:headphones");
    const labelText = active
      ? "Stop Browser Soundscape Preview"
      : "Preview Tonight's Soundscape in Browser / Companion App";
    btn.title = labelText;
    btn.setAttribute("aria-label", labelText);
  }

  _revokePreviewBlobUrl() {
    if (this._previewBlobUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(this._previewBlobUrl);
      } catch (_) {}
    }
    this._previewBlobUrl = "";
  }

  _stopBrowserPreview() {
    this._previewReqToken += 1;
    this._previewLoading = false;
    this._previewPlaying = false;
    if (this._previewAudio) {
      try {
        this._previewAudio.pause();
        this._previewAudio.removeAttribute("src");
        this._previewAudio.load();
      } catch (_) {}
      this._previewAudio = null;
    }
    this._revokePreviewBlobUrl();
    this._syncPreviewButtonUi();
  }

  _primeAudioElementFromGesture() {
    if (typeof Audio !== "function") return null;
    let audio = this._previewAudio;
    if (!audio) {
      try {
        audio = new Audio();
        audio.preload = "auto";
        audio.loop = true;
        audio.playsInline = true;
        this._previewAudio = audio;
      } catch (_) {
        return null;
      }
    }
    try {
      audio.src = SILENT_UNLOCK_WAV_URI;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {});
      }
    } catch (_) {}
    return audio;
  }

  async _toggleBrowserPreview() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    if (this._previewPlaying || this._previewLoading) {
      this._stopBrowserPreview();
      this._setNotice("Preview stopped.", "info", false);
      return;
    }
    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice("Home Assistant connection unavailable.", "warning", false);
      return;
    }

    const reqToken = ++this._previewReqToken;
    this._previewLoading = true;
    this._syncPreviewButtonUi();
    const audio = this._primeAudioElementFromGesture();

    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "preview_soundscape",
        payload: { include_audio: true },
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (reqToken !== this._previewReqToken || !this.isConnected) {
        return;
      }
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }

      const p = res?.meta?.preview;
      const alpha = p?.effective_params?.noise_alpha ?? "--";
      const warmth = p?.effective_params?.warmth ?? "--";
      const seedLabel = p?.seed ? `#${p.seed}` : "Auto";
      const rawUrl = p?.preview_url || res?.meta?.preview_url || "";
      const resolvedUrl = resolveSignedEndpointUrl(rawUrl, this._hass);

      let audioStarted = false;
      if (audio && resolvedUrl) {
        try {
          audio.pause();
          audio.loop = true;
          audio.src = resolvedUrl;
          await audio.play();
          if (reqToken !== this._previewReqToken || !this.isConnected) {
            this._stopBrowserPreview();
            return;
          }
          audioStarted = true;
        } catch (_) {
          audioStarted = false;
        }
      }

      this._previewLoading = false;
      this._previewPlaying = audioStarted;
      if (!audioStarted && this._previewAudio) {
        this._stopBrowserPreview();
      } else {
        this._syncPreviewButtonUi();
      }

      this._setNotice(
        audioStarted
          ? `Playing Preview · Seed ${seedLabel} · Warmth ${warmth}% (α=${alpha})`
          : `Tonight's Preview: Seed ${seedLabel} · Warmth ${warmth}% (α=${alpha})`,
        audioStarted ? "success" : "info",
        false
      );
    } catch (err) {
      if (reqToken === this._previewReqToken) {
        this._stopBrowserPreview();
        this._haptic("failure");
        this._setNotice(err?.message || "Unable to preview soundscape.", "error", false);
      }
    }
  }

  async _refreshActiveBrowserPreview() {
    if (!this._previewPlaying || !this._previewAudio || !this._hass?.callWS) return;
    const reqToken = ++this._previewReqToken;
    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "preview_soundscape",
        payload: { include_audio: true },
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (reqToken !== this._previewReqToken || !this._previewPlaying || !this._previewAudio) {
        return;
      }
      const p = res?.meta?.preview;
      const rawUrl = p?.preview_url || res?.meta?.preview_url || "";
      const resolvedUrl = resolveSignedEndpointUrl(rawUrl, this._hass);
      if (!resolvedUrl) return;

      let nextPlayUrl = resolvedUrl;
      let nextBlobUrl = "";
      if (
        typeof fetch === "function" &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function" &&
        !/^(?:blob:|data:)/i.test(resolvedUrl)
      ) {
        try {
          const wavResp = await fetch(resolvedUrl, { credentials: "same-origin" });
          if (wavResp.ok) {
            const blob = await wavResp.blob();
            if (blob && blob.size > 44) {
              nextBlobUrl = URL.createObjectURL(blob);
              nextPlayUrl = nextBlobUrl;
            }
          }
        } catch (_) {
          // Fall back cleanly to direct signed URL if fetch is blocked
        }
      }

      if (reqToken !== this._previewReqToken || !this._previewPlaying || !this._previewAudio) {
        if (nextBlobUrl) {
          try {
            URL.revokeObjectURL(nextBlobUrl);
          } catch (_) {}
        }
        return;
      }

      const prevTime = Number(this._previewAudio.currentTime) || 0;
      const oldBlobUrl = this._previewBlobUrl;
      this._previewBlobUrl = nextBlobUrl;

      this._previewAudio.src = nextPlayUrl;
      this._previewAudio.loop = true;
      if (prevTime > 0.35) {
        const restoreOffset = () => {
          try {
            const dur = Number(this._previewAudio?.duration) || 0;
            if (this._previewAudio && Number.isFinite(dur) && dur > 1.0) {
              this._previewAudio.currentTime = prevTime % dur;
            }
          } catch (_) {}
        };
        this._previewAudio.addEventListener("loadedmetadata", restoreOffset, { once: true });
      }
      await this._previewAudio.play();

      if (oldBlobUrl && oldBlobUrl !== nextBlobUrl) {
        try {
          URL.revokeObjectURL(oldBlobUrl);
        } catch (_) {}
      }

      const alpha = p?.effective_params?.noise_alpha ?? "--";
      const warmth = p?.effective_params?.warmth ?? "--";
      const activeNature = Array.isArray(p?.effective_params?.nature_layers)
        ? p.effective_params.nature_layers
        : [];
      const natureName =
        activeNature.length > 1
          ? `${activeNature.length} Nature Sounds`
          : NATURE_LAYER_CHOICES.find(
              (c) => c.value === normalizeNatureKey(p?.effective_params?.nature_layer)
            )?.label || "None";
      const seedLabel = p?.seed ? `#${p.seed}` : "Auto";
      this._setNotice(
        `Preview · ${natureName} · Warmth ${warmth}% (α=${alpha}) · ${seedLabel}`,
        "success",
        false
      );
    } catch (_) {
      // Keep current preview running smoothly if an intermediate refresh fails
    }
  }

  /* -------------- Backend Integration WS Sync & Mutations ------------------ */

  _ensureBackendSubscription() {
    if (
      !this.isConnected ||
      this._pickerPreviewMode ||
      this._wsUnsub ||
      this._wsSubscribing ||
      !this._hass
    ) {
      return;
    }

    const conn = this._hass.connection;
    if (conn && typeof conn.subscribeMessage === "function") {
      this._wsSubscribing = true;
      this._wsConnRef = conn;
      Promise.resolve(
        conn.subscribeMessage(
          (payload) => {
            this._applyBackendPayload(payload);
          },
          { type: `${INTEGRATION_DOMAIN}/subscribe` }
        )
      )
        .then((unsub) => {
          this._wsSubscribing = false;
          if (!this.isConnected || this._pickerPreviewMode) {
            this._wsConnRef = null;
            if (typeof unsub === "function") {
              Promise.resolve(unsub()).catch(() => {});
            }
            return;
          }
          this._wsUnsub = unsub;
        })
        .catch(() => {
          this._wsSubscribing = false;
          this._wsConnRef = null;
          this._refreshBackendState();
        });
      return;
    }

    if (!this._backendHydrated && typeof this._hass.callWS === "function") {
      this._refreshBackendState();
    }
  }

  async _refreshBackendState() {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }
    try {
      const state = await this._hass.callWS({ type: `${INTEGRATION_DOMAIN}/get_state` });
      if (state && typeof state === "object" && state.station) {
        this._applyBackendPayload(state);
      }
    } catch (_) {
      this._syncFromFallbackEntities();
    }
  }

  _teardownBackendSubscription() {
    this._wsSubscribing = false;
    this._wsConnRef = null;
    if (this._wsUnsub) {
      const fn = this._wsUnsub;
      this._wsUnsub = null;
      Promise.resolve(fn()).catch(() => {});
    }
  }

  _getActivePresetObject(station = this._station) {
    const st = station || DEFAULT_STATION_STATE;
    const presets = normalizePresetsList(st.presets);
    const activeId = String(st.active_preset_id || DEFAULT_PRESET_ID).trim();
    return presets.find((p) => p.id === activeId) || presets[0];
  }

  _recomputeStationPresetState(station) {
    const st = station || this._station;
    if (!st) return;
    st.presets = normalizePresetsList(st.presets);
    const active = st.presets.find((p) => p.id === st.active_preset_id) || st.presets[0];
    st.active_preset_id = active.id;
    st.active_preset_name = active.name;
    st.active_preset_modified = !doesStationMatchPreset(st, active.settings);
  }

  _syncHaServiceDescriptionsForPresets(presetsList, forceRefresh = false) {
    const sig = normalizePresetsList(presetsList)
      .map((p) => p.name)
      .join("\u0000");
    if (this._lastSyncedServicePresetsSig === undefined && !forceRefresh) {
      this._lastSyncedServicePresetsSig = sig;
      return;
    }
    if (!forceRefresh && sig === this._lastSyncedServicePresetsSig) {
      return;
    }
    const prevSig = this._lastSyncedServicePresetsSig;
    this._lastSyncedServicePresetsSig = sig;
    const srvColl = this._hass?.connection?._srv;
    if (srvColl && typeof srvColl.refresh === "function") {
      Promise.resolve(srvColl.refresh()).catch(() => {
        if (this._lastSyncedServicePresetsSig === sig) {
          this._lastSyncedServicePresetsSig = prevSig;
        }
      });
    }
  }

  _applyBackendPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    if (payload.global_settings && typeof payload.global_settings === "object") {
      this._globalAdminOnly = Boolean(payload.global_settings.admin_control_only);
      if (typeof payload.global_settings.admin_lock === "boolean") {
        this._globalAdminLock = payload.global_settings.admin_lock;
      }
      this._syncAdminLockUi();
    }
    if (payload.station && typeof payload.station === "object") {
      const nextStation = {
        ...deepClone(DEFAULT_STATION_STATE),
        ...deepClone(payload.station),
      };
      for (const [k, v] of Object.entries(this._pendingMixerPatch)) {
        nextStation[k] = deepClone(v);
      }
      nextStation.nature_layer = normalizeNatureKey(nextStation.nature_layer);
      nextStation.nature_layers = getActiveNatureLayers(nextStation);
      nextStation.nature_levels = getNormalizedNatureLevels(nextStation);
      this._recomputeStationPresetState(nextStation);
      nextStation.offline_export = {
        ...deepClone(DEFAULT_OFFLINE_EXPORT_STATE),
        ...deepClone(
          payload.station.offline_export && typeof payload.station.offline_export === "object"
            ? payload.station.offline_export
            : {}
        ),
      };

      const exp = nextStation.offline_export;
      if (!this._userPickedExportBitrate && (exp.bitrate_kbps || exp.target_bitrate_kbps)) {
        const candBr = String(exp.bitrate_kbps || exp.target_bitrate_kbps);
        if (EXPORT_BITRATE_CHOICES.some((c) => c.value === candBr)) {
          this._selectedExportBitrate = candBr;
        }
      }

      const prevExpStatus = this._lastExportStatus;
      const prevExpGenMs = this._lastExportGenMs;
      const nextExpStatus = String(exp.status || (exp.exists ? "ready" : "none"));
      const nextExpGenMs = Number(exp.generated_at_ms) || 0;

      if (!exp.exists || exp.is_generating) {
        this._showPostDownloadCleanup = false;
      }
      if (
        nextExpStatus === "ready" &&
        (prevExpStatus === "generating" ||
          (this._pendingHaptics.has("export_generate") && nextExpGenMs > prevExpGenMs))
      ) {
        this._showPostDownloadCleanup = false;
        if (this._confirmPendingHaptic("export_generate", "success")) {
          this._setNotice("Offline ~1 hr MP3 export is ready to download.", "success", false);
        }
      } else if (nextExpStatus === "error" && prevExpStatus === "generating") {
        if (this._pendingHaptics.has("export_generate")) {
          this._pendingHaptics.delete("export_generate");
          this._haptic("failure");
          this._setNotice(
            exp.last_error || "Offline MP3 export failed (previous file kept intact).",
            "error",
            false
          );
        }
      }
      this._lastExportStatus = nextExpStatus;
      this._lastExportGenMs = nextExpGenMs;

      if (nextStation.base_type && nextStation.base_type !== "none") {
        this._lastNonZeroBaseType = nextStation.base_type;
      }
      if (nextStation.sleep_frequency && nextStation.sleep_frequency !== "off") {
        this._lastNonZeroFreqMode = nextStation.sleep_frequency;
      }
      if ((Number(nextStation.telemetry_drift) || 0) > 0) {
        this._lastNonZeroDrift = Math.round(Number(nextStation.telemetry_drift) || 40);
      }
      if (nextStation.nature_layers.length > 0) {
        this._lastActiveNatureSource = nextStation.nature_layers[0];
      }

      this._station = nextStation;
      this._backendHydrated = true;
      this._syncHaServiceDescriptionsForPresets(nextStation.presets);

      const errText =
        typeof nextStation.last_error === "string" ? nextStation.last_error.trim() : "";
      if (errText) {
        if (errText !== this._lastShownStationError || this._statusNoticeAutoBroadcast) {
          this._lastShownStationError = errText;
          this._setNotice(errText, "error", false);
        }
      } else {
        this._lastShownStationError = "";
        if (!nextStation.is_broadcasting && this._statusNoticeAutoBroadcast) {
          this._setNotice("", "info", false);
        } else if (nextStation.is_broadcasting && this._statusNoticeAutoBroadcast) {
          const subs = Array.isArray(nextStation.subscribers) ? nextStation.subscribers : [];
          const anyPlaying = subs.some((s) => s?.state === "playing");
          const prefix = nextStation.random_override_active ? "Random one-time mix" : "Broadcast";
          this._setNotice(
            anyPlaying
              ? `${prefix} active on local LAN${
                  nextStation.random_override_active ? " (reverts on stop)." : "."
                }`
              : "Waking speaker receiver and connecting local LAN WAV stream...",
            anyPlaying ? "success" : "info",
            true
          );
        }
      }

      this._syncControlsFromStation();
      if (this._activeInfoTopic) {
        this._renderInfoPopoverContent(this._activeInfoTopic);
      }
    }
  }

  _syncFromFallbackEntities() {
    const states = this._hass?.states || {};
    const statusSt = states["sensor.aether_noise_status"];
    if (!statusSt) return;
    const attrs = statusSt.attributes || {};
    const isBcast = statusSt.state === "broadcasting";
    const normLayer = normalizeNatureKey(attrs.nature_layer || this._station.nature_layer);
    const normLayers = Array.isArray(attrs.nature_layers)
      ? attrs.nature_layers.map(normalizeNatureKey).filter((k) => ACTIVE_NATURE_KEYS.includes(k))
      : ACTIVE_NATURE_KEYS.includes(normLayer)
        ? [normLayer]
        : [];
    this._station = {
      ...this._station,
      status: isBcast ? "broadcasting" : "dormant",
      is_broadcasting: isBcast,
      random_override_active: isBcast ? Boolean(this._station.random_override_active) : false,
      active_preset_id: attrs.active_preset_id || this._station.active_preset_id || DEFAULT_PRESET_ID,
      active_preset_name: attrs.active_preset || this._station.active_preset_name || DEFAULT_PRESET_NAME,
      active_preset_modified:
        typeof attrs.active_preset_modified === "boolean"
          ? attrs.active_preset_modified
          : Boolean(this._station.active_preset_modified),
      active_speakers: Array.isArray(attrs.active_speakers) ? attrs.active_speakers : [],
      subscribers: isBcast ? this._station.subscribers : [],
      subscriber_count: isBcast ? Number(attrs.subscriber_count) || 0 : 0,
      buffer_seconds: isBcast ? this._station.buffer_seconds : 0,
      daily_seed: Number(attrs.seed) || this._station.daily_seed || 0,
      noise_alpha: Number(attrs.noise_alpha) || 1.43,
      nature_layer: normLayer,
      nature_layers: normLayers,
    };
    if (!isBcast && this._statusNoticeAutoBroadcast) {
      this._setNotice("", "info", false);
    }
    this._syncControlsFromStation();
  }

  _isControlLockedForCaller() {
    const locked = Boolean(this._globalAdminOnly || this._config.admin_control_only);
    if (!locked) return false;
    return this._hass?.user?.is_admin !== true;
  }

  _queueMixerPatch(patch) {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }

    const clonedPatch = deepClone(patch);
    Object.assign(this._pendingMixerPatch, clonedPatch);
    Object.assign(this._station, clonedPatch);
    this._station.nature_layer = normalizeNatureKey(this._station.nature_layer);
    this._station.nature_layers = getActiveNatureLayers(this._station);
    this._station.nature_levels = getNormalizedNatureLevels(this._station);
    this._recomputeStationPresetState(this._station);

    if (this._station.base_type && this._station.base_type !== "none") {
      this._lastNonZeroBaseType = this._station.base_type;
    }
    if (this._station.sleep_frequency && this._station.sleep_frequency !== "off") {
      this._lastNonZeroFreqMode = this._station.sleep_frequency;
    }
    if ((Number(this._station.telemetry_drift) || 0) > 0) {
      this._lastNonZeroDrift = Math.round(Number(this._station.telemetry_drift) || 40);
    }
    if (this._station.nature_layers.length > 0) {
      this._lastActiveNatureSource = this._station.nature_layers[0];
    }

    this._syncControlsFromStation();
    if (this._activeInfoTopic) {
      this._renderInfoPopoverContent(this._activeInfoTopic);
    }

    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
    }
    this._mixerDebounceTimer = setTimeout(() => {
      this._mixerDebounceTimer = null;
      this._flushMixerPatch();
    }, MIXER_DEBOUNCE_MS);
  }

  async _flushMixerPatch() {
    const patch = deepClone(this._pendingMixerPatch);
    this._pendingMixerPatch = {};
    if (Object.keys(patch).length === 0) return;
    if (!this._hass || typeof this._hass.callWS !== "function") return;

    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "update_mixer",
        payload: patch,
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      if (this._previewPlaying) {
        this._refreshActiveBrowserPreview();
      }
    } catch (err) {
      this._haptic("failure");
      this._setNotice(err?.message || "Unable to update Aether Noise mixer.", "error");
    }
  }

  async _handlePresetSelectChange(presetId) {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      this._syncControlsFromStation();
      return;
    }

    const presets = normalizePresetsList(this._station?.presets);
    const chosen = presets.find((p) => p.id === presetId);
    if (!chosen) return;

    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
      this._mixerDebounceTimer = null;
    }
    this._pendingMixerPatch = {};

    const nextSettings = extractPresetMixerSettings(chosen.settings);
    Object.assign(this._station, deepClone(nextSettings), {
      active_preset_id: chosen.id,
      active_preset_name: chosen.name,
      active_preset_modified: false,
      random_override_active: false,
    });
    if (nextSettings.base_type !== "none") {
      this._lastNonZeroBaseType = nextSettings.base_type;
    }
    if (nextSettings.sleep_frequency !== "off") {
      this._lastNonZeroFreqMode = nextSettings.sleep_frequency;
    }
    if (nextSettings.telemetry_drift > 0) {
      this._lastNonZeroDrift = Math.round(nextSettings.telemetry_drift);
    }
    if (nextSettings.nature_layers.length > 0) {
      this._lastActiveNatureSource = nextSettings.nature_layers[0];
    }

    this._triggerLayerHighlight(1);
    this._syncControlsFromStation();
    if (this._activeInfoTopic) {
      this._renderInfoPopoverContent(this._activeInfoTopic);
    }

    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice(`Applied preset "${chosen.name}".`, "info", false);
      return;
    }

    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "select_preset",
        payload: { preset_id: chosen.id },
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      if (this._previewPlaying) {
        this._refreshActiveBrowserPreview();
      } else {
        this._setNotice(`Applied preset "${chosen.name}".`, "info", false);
      }
    } catch (err) {
      this._haptic("failure");
      this._setNotice(err?.message || "Unable to select preset.", "error", false);
    }
  }

  async _handleOverwriteCurrentPreset() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    const active = this._getActivePresetObject();
    if (!active || active.builtin || active.id === DEFAULT_PRESET_ID) {
      this._haptic("warning");
      this._setNotice("Default preset is read-only — save as a new preset instead.", "warning");
      return;
    }
    if (this._presetActionPending) return;

    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
      this._mixerDebounceTimer = null;
    }
    const snapshot = extractPresetMixerSettings(this._station);
    this._pendingMixerPatch = {};
    this._presetActionPending = true;
    this._syncControlsFromStation();

    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        const res = await this._hass.callWS({
          type: `${INTEGRATION_DOMAIN}/mutate`,
          action: "save_preset",
          payload: {
            preset_id: active.id,
            settings: snapshot,
          },
          op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        });
        if (res?.state) {
          this._applyBackendPayload(res.state);
        }
      } else {
        const nextPresets = normalizePresetsList(this._station.presets).map((p) =>
          p.id === active.id ? { ...p, updated_at: Date.now(), settings: snapshot } : p
        );
        this._station.presets = nextPresets;
        this._recomputeStationPresetState(this._station);
      }
      this._setNotice(`Saved changes to preset "${active.name}".`, "success", false);
    } catch (err) {
      this._haptic("failure");
      this._setNotice(err?.message || "Unable to save preset.", "error", false);
    } finally {
      this._presetActionPending = false;
      this._syncControlsFromStation();
    }
  }

  async _handleDeleteCurrentPreset() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    const active = this._getActivePresetObject();
    if (!active || active.builtin || active.id === DEFAULT_PRESET_ID) {
      this._haptic("warning");
      this._setNotice("The Default preset cannot be deleted.", "warning", false);
      return;
    }
    if (this._presetActionPending) return;

    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
      this._mixerDebounceTimer = null;
    }
    this._pendingMixerPatch = {};
    this._presetActionPending = true;
    const deletedName = active.name;
    this._syncControlsFromStation();

    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        if (this._lastSyncedServicePresetsSig === undefined) {
          this._syncHaServiceDescriptionsForPresets(this._station?.presets);
        }
        const res = await this._hass.callWS({
          type: `${INTEGRATION_DOMAIN}/mutate`,
          action: "delete_preset",
          payload: { preset_id: active.id },
          op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        });
        if (res?.state) {
          this._applyBackendPayload(res.state);
        } else {
          this._syncHaServiceDescriptionsForPresets(this._station?.presets, true);
        }
      } else {
        const def = buildDefaultPresetObject();
        this._station.presets = normalizePresetsList(this._station.presets).filter(
          (p) => p.id !== active.id
        );
        Object.assign(this._station, deepClone(def.settings), {
          active_preset_id: DEFAULT_PRESET_ID,
          active_preset_name: DEFAULT_PRESET_NAME,
          active_preset_modified: false,
        });
      }
      if (this._previewPlaying) {
        this._refreshActiveBrowserPreview();
      }
      this._setNotice(`Deleted preset "${deletedName}" and reverted to Default.`, "info", false);
    } catch (err) {
      this._haptic("failure");
      this._setNotice(err?.message || "Unable to delete preset.", "error", false);
    } finally {
      this._presetActionPending = false;
      this._syncControlsFromStation();
    }
  }

  async _invokeAction(action, payload = {}, hapticKey = null) {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice("Home Assistant connection unavailable.", "warning");
      return;
    }
    if (action === "start_speakers" || action === "random_speakers") {
      if (this._previewPlaying || this._previewLoading) {
        this._stopBrowserPreview();
      }
    }
    if (action === "reroll_seed") {
      this._triggerLayerHighlight(4);
    }
    if (hapticKey) {
      this._expectHapticConfirmation(hapticKey);
    }
    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action,
        payload,
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      if (hapticKey) {
        this._confirmPendingHaptic(hapticKey, "success");
      }
      if (action === "reroll_seed" && res?.meta?.seed) {
        this._triggerLayerHighlight(4);
        if (this._previewPlaying) {
          this._refreshActiveBrowserPreview();
        } else {
          this._setNotice(`Rerolled tonight's acoustic seed (#${res.meta.seed}).`, "info", false);
        }
      } else if (action === "start_speakers" || action === "random_speakers") {
        const subs = Array.isArray(this._station?.subscribers) ? this._station.subscribers : [];
        const anyPlaying = subs.some((s) => s?.state === "playing");
        const isRandom = action === "random_speakers" || Boolean(this._station?.random_override_active);
        if (this._station?.is_broadcasting) {
          this._setNotice(
            anyPlaying
              ? isRandom
                ? "Random one-time mix active on local LAN (reverts on stop)."
                : "Sleep soundscape broadcast active on local LAN."
              : "Waking speaker receiver and connecting local LAN WAV stream...",
            anyPlaying ? "success" : "info",
            true
          );
        }
      } else if (action === "stop_speakers") {
        this._setNotice(
          this._station?.is_broadcasting
            ? "Fading out and disarming speaker watchdog."
            : "",
          "info",
          true
        );
      }
    } catch (err) {
      if (hapticKey) {
        this._pendingHaptics.delete(hapticKey);
      }
      this._haptic("failure");
      this._setNotice(err?.message || `Action '${action}' failed.`, "error", false);
    }
  }

  async _handleGenerateOfflineExport() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice("Home Assistant connection unavailable.", "warning");
      return;
    }
    if (this._exportActionPending || this._station?.offline_export?.is_generating) {
      return;
    }

    const bitrateKbps = Number(this._selectedExportBitrate) || 128;
    this._showPostDownloadCleanup = false;
    this._exportActionPending = true;
    this._syncOfflineExportUi();
    this._expectHapticConfirmation("export_generate", 300000);

    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "generate_export",
        payload: { bitrate_kbps: bitrateKbps },
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      if (this._station?.offline_export?.is_generating) {
        this._setNotice(
          `Encoding ~1 hr seamless mono MP3 (${bitrateKbps} kbps CBR)...`,
          "info",
          false
        );
      } else if (this._station?.offline_export?.exists) {
        this._confirmPendingHaptic("export_generate", "success");
        this._setNotice("Offline ~1 hr MP3 export is ready to download.", "success", false);
      }
    } catch (err) {
      this._pendingHaptics.delete("export_generate");
      this._haptic("failure");
      this._setNotice(
        err?.message || "Unable to start offline MP3 export.",
        "error",
        false
      );
    } finally {
      this._exportActionPending = false;
      this._syncOfflineExportUi();
    }
  }

  async _handleDownloadOfflineExport() {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice("Home Assistant connection unavailable.", "warning");
      return;
    }
    const exp = this._station?.offline_export;
    if (!exp?.exists) {
      this._haptic("warning");
      this._setNotice("Generate an offline MP3 export first.", "warning", false);
      return;
    }

    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "get_export_download_url",
        payload: {},
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      const rawUrl = String(res?.meta?.download_url || "").trim();
      const resolvedUrl = resolveSignedEndpointUrl(rawUrl, this._hass);
      if (!resolvedUrl || /^(?:javascript|data:text\/html)/i.test(resolvedUrl)) {
        throw new Error("Unable to resolve a safe authenticated download URL.");
      }

      if (!this.shadowRoot) {
        throw new Error("Card is detached from Shadow DOM.");
      }
      const filename = String(res?.meta?.filename || exp.filename || "aether-noise-offline.mp3");
      const anchor = document.createElement("a");
      anchor.href = resolvedUrl;
      anchor.download = filename;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      this.shadowRoot.appendChild(anchor);
      anchor.click();
      setTimeout(() => {
        try {
          anchor.remove();
        } catch (_) {}
      }, 150);

      this._showPostDownloadCleanup = true;
      this._syncOfflineExportUi();
      this._setNotice(
        "Download started — file remains saved on server unless you delete it.",
        "success",
        false
      );
    } catch (err) {
      this._haptic("failure");
      this._setNotice(
        err?.message || "Unable to download offline MP3 export.",
        "error",
        false
      );
    }
  }

  async _handleDeleteOfflineExport() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    if (!this._hass || typeof this._hass.callWS !== "function") {
      this._setNotice("Home Assistant connection unavailable.", "warning");
      return;
    }
    if (this._exportActionPending) return;

    this._exportActionPending = true;
    this._syncOfflineExportUi();
    try {
      const res = await this._hass.callWS({
        type: `${INTEGRATION_DOMAIN}/mutate`,
        action: "delete_export",
        payload: {},
        op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      this._showPostDownloadCleanup = false;
      if (res?.state) {
        this._applyBackendPayload(res.state);
      }
      this._setNotice("Deleted saved offline MP3 export from server.", "info", false);
    } catch (err) {
      this._haptic("failure");
      this._setNotice(
        err?.message || "Unable to delete offline MP3 export.",
        "error",
        false
      );
    } finally {
      this._exportActionPending = false;
      this._syncOfflineExportUi();
    }
  }

  _setNotice(text, tone = "info", autoBroadcast = false) {
    this._statusNotice = String(text || "");
    this._statusNoticeTone = tone;
    this._statusNoticeAutoBroadcast = Boolean(autoBroadcast && this._statusNotice);
    const noticeEl = this.shadowRoot?.querySelector('[data-role="status-notice"]');
    if (!noticeEl) return;
    noticeEl.textContent = this._statusNotice;
    noticeEl.title = this._statusNotice;
    noticeEl.dataset.tone = tone;
    noticeEl.dataset.empty = String(!this._statusNotice);
  }

  /* -------------- Card Picker, Panel & Google Cast Helpers ----------------- */

  _getCardHeight() {
    const raw = Number(this._config.card_height ?? DEFAULT_CONFIG.card_height);
    if (!Number.isFinite(raw)) return DEFAULT_CONFIG.card_height;
    return Math.min(860, Math.max(360, raw));
  }

  _isInsideCardPicker() {
    let node = this;
    while (node) {
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-CARD-PICKER" || tag.endsWith("-CARD-PICKER")) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }
    return false;
  }

  _isInsideEditDialog() {
    let node = this;
    while (node) {
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-DIALOG-EDIT-CARD" || tag === "HA-DIALOG" || tag === "HUI-CARD-PREVIEW") {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }
    return false;
  }

  _isFullHeightActive() {
    if (this._pickerPreviewMode || this._editPreview || this._isInsideEditDialog()) {
      return false;
    }

    const mode = this._config.height_mode || "auto";
    if (mode === "fullscreen") return true;
    if (mode === "fixed") return false;

    if (this._isPanel || this.hasAttribute("ispanel")) {
      return true;
    }

    let node = this;
    while (node) {
      if (node !== this && node.isPanel === true) {
        return true;
      }
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "HUI-PANEL-VIEW" || tag === "HC-LOVELACE" || tag === "HC-MAIN") {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (node.parentElement) {
        node = node.parentElement;
      } else if (root && root !== document && root.host) {
        node = root.host;
      } else {
        node = null;
      }
    }

    if (typeof document !== "undefined" && document.querySelector?.("hc-main, hc-lovelace")) {
      return true;
    }

    const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
    if (ua.includes("CrKey") || ua.includes("Fuchsia")) {
      return true;
    }

    return false;
  }

  _applyFullscreenHeight(viewport) {
    const fullHeight = this._isFullHeightActive();
    this.dataset.fullscreen = String(fullHeight);
    const mode = this._config.height_mode || "auto";
    const autoGrow = !fullHeight && !this._pickerPreviewMode && mode !== "fixed";
    this.dataset.autoGrow = String(autoGrow);
    if (!viewport) return;

    if (!fullHeight) {
      if (autoGrow) {
        viewport.style.height = "auto";
        viewport.style.minHeight = `${this._getCardHeight()}px`;
      } else {
        viewport.style.height = `${this._getCardHeight()}px`;
        viewport.style.minHeight = "";
      }
      return;
    }

    viewport.style.minHeight = "";
    viewport.style.height = "";

    if (this.isConnected && typeof window !== "undefined" && window.innerHeight > 0) {
      const hostRect = this.getBoundingClientRect();
      const pageTop = hostRect.top + (window.scrollY || 0);
      if (hostRect.width > 0 && pageTop >= 0 && pageTop <= 160) {
        const exactH = Math.max(240, Math.floor(window.innerHeight - pageTop));
        viewport.style.height = `${exactH}px`;
      }
    }
  }

  _applyPickerPreviewMode() {
    if (!this._domBuilt) return;
    this._stopAnimationLoop();
    this._stopBrowserPreview();
    this._teardownBackendSubscription();
    this.dataset.fullscreen = "false";
    this.dataset.autoGrow = "false";
    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    if (viewport) {
      viewport.style.height = "180px";
      viewport.style.minHeight = "";
    }
    const pickerTitle = this.shadowRoot.querySelector('[data-role="picker-title"]');
    if (pickerTitle) {
      pickerTitle.textContent = this._config.title || CARD_TITLE;
    }
  }

  _handleViewportEnvironmentChange() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    const nextFullscreen = String(this._isFullHeightActive());
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    const drawerFocused =
      this._drawerOpen &&
      Boolean(
        liveEditor?.shadowRoot?.activeElement ||
          (typeof liveEditor?.matches === "function" && liveEditor.matches(":focus-within"))
      );
    const modalFocused = Boolean(
      this.shadowRoot?.querySelector("dialog[open]:focus-within") ||
        this.shadowRoot?.activeElement?.closest?.("dialog[open]")
    );
    // Avoid resizing fullscreen viewport when mobile soft keyboard opens inside the Settings Drawer or an open <dialog>
    if ((!drawerFocused && !modalFocused) || nextFullscreen !== this.dataset.fullscreen) {
      const viewport = this.shadowRoot?.querySelector('[data-role="viewport"]');
      this._applyFullscreenHeight(viewport);
    }
    if (typeof this._resizeCanvasNow === "function") {
      this._resizeCanvasNow();
    }
  }

  /* ------------------ Companion App Haptics (`window` event) --------------- */

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const el = e.composedPath().find((n) => n?.dataset?.haptic);
        if (!el || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(el.dataset.haptic);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    if (this._config?.haptics === false) return;
    if (this._pickerPreviewMode) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (!VALID_HAPTIC_TYPES.has(type)) return;
    if (type === "selection") {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - (this._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) return;
      this._lastSelectionHaptic = now;
    }
    dispatchCompanionHaptic(type);
  }

  _expectHapticConfirmation(actionKey = "default", ttlMs = HAPTIC_PENDING_DEFAULT_TTL_MS) {
    if (!actionKey || this._config?.haptics === false) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._pendingHaptics.set(
      actionKey,
      now + Math.max(250, Number(ttlMs) || HAPTIC_PENDING_DEFAULT_TTL_MS)
    );
  }

  _confirmPendingHaptic(actionKey = "default", type = "success") {
    const expiresAt = this._pendingHaptics.get(actionKey);
    if (!expiresAt) return false;
    this._pendingHaptics.delete(actionKey);
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now <= expiresAt) {
      this._haptic(type);
      return true;
    }
    return false;
  }

  /* ------------------------------ DOM & Events ----------------------------- */

  _buildShadowDOM() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          min-width: 0;
          --an-primary: var(--primary-color, #03a9f4);
          --an-on-primary: var(--text-primary-color, #ffffff);
          --an-bg: var(--ha-card-background, var(--card-background-color, #ffffff));
          --an-surface: var(--secondary-background-color, #f5f5f5);
          --an-text: var(--primary-text-color, #212121);
          --an-muted: var(--secondary-text-color, #727272);
          --an-disabled: var(--disabled-text-color, #bdbdbd);
          --an-border: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
          --an-icon: var(--state-icon-color, #44739e);
          --an-success: var(--success-color, #43a047);
          --an-warning: var(--warning-color, #ffa600);
          --an-error: var(--error-color, #db4437);
          --an-layer-1: #0288d1;
          --an-layer-2: #00897b;
          --an-layer-3: #8e24aa;
          --an-layer-4: #ef6c00;
          font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, Noto, system-ui, -apple-system, sans-serif));
        }
        :host([data-dark="true"]) {
          --an-layer-1: #29b6f6;
          --an-layer-2: #00e676;
          --an-layer-3: #e040fb;
          --an-layer-4: #ffb300;
        }
        [hidden] {
          display: none !important;
        }
        ha-icon {
          --mdc-icon-size: 18px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        :host([data-fullscreen="true"]) {
          display: block;
          width: 100%;
          height: 100%;
        }
        ha-card {
          position: relative;
          overflow: hidden;
          min-width: 0;
          min-height: 180px;
          border-radius: var(--ha-card-border-radius, 12px);
          background: var(--an-bg);
          color: var(--an-text);
          box-sizing: border-box;
        }
        :host([data-fullscreen="true"]) ha-card {
          width: 100%;
          height: 100%;
          border-radius: 0;
          border: none;
          box-shadow: none;
        }
        .viewport {
          position: relative;
          width: 100%;
          min-height: 680px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-sizing: border-box;
        }
        :host([data-fullscreen="true"]) .viewport {
          width: 100%;
          height: calc(100vh - var(--header-height, 0px));
          height: calc(100dvh - var(--header-height, 0px));
          min-height: 100%;
        }
        :host([data-picker-preview="true"]) .viewport {
          height: 180px !important;
          min-height: 180px;
        }
        :host([data-picker-preview="true"]) .console-shell,
        :host([data-picker-preview="true"]) .settings-gear-btn {
          display: none !important;
        }
        .picker-preview {
          display: none;
          position: absolute;
          inset: 0;
          background: var(--an-bg);
          color: var(--an-primary);
          pointer-events: none;
        }
        :host([data-picker-preview="true"]) .picker-preview {
          display: flex;
        }
        .picker-preview svg {
          width: 100%;
          height: 100%;
          display: block;
        }
        .picker-badge {
          position: absolute;
          inset-inline-start: 14px;
          bottom: 12px;
          max-width: calc(100% - 28px);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          padding: 4px 10px;
          border-radius: 999px;
          background: var(--an-surface);
          background: color-mix(in srgb, var(--an-primary) 12%, var(--an-bg));
          border: 1px solid var(--an-border);
          color: var(--an-text);
          font-size: 12px;
          font-weight: 600;
        }
        .console-shell {
          position: relative;
          flex: 1;
          min-height: 0;
          min-width: 0;
          display: flex;
          flex-direction: column;
        }
        .header-bar {
          display: flex;
          align-items: center;
          justify-content: flex-start;
          gap: 8px;
          padding: 10px 52px 4px 14px;
          min-width: 0;
        }
        .title-group {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
          min-width: 0;
        }
        .station-icon {
          --mdc-icon-size: 20px;
          color: var(--an-primary);
        }
        .title-text {
          font-size: 15.5px;
          font-weight: 600;
          color: var(--ha-card-header-color, var(--an-text));
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          max-width: 100%;
        }
        .status-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 2.5px 9px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
          flex-shrink: 0;
          background: var(--an-surface);
          border: 1px solid var(--an-border);
          color: var(--an-muted);
        }
        .status-pill[data-status="broadcasting"] {
          background: color-mix(in srgb, var(--an-success) 14%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-success) 38%, transparent);
          color: var(--an-success);
        }
        .status-pill[data-status="lifeboat"] {
          background: color-mix(in srgb, var(--an-warning) 16%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-warning) 44%, transparent);
          color: var(--an-warning);
        }
        .status-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: currentColor;
        }
        .legend-bar {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 10px;
          padding: 0 14px 5px;
          font-size: 10.5px;
          font-weight: 600;
          letter-spacing: 0.02em;
          color: var(--an-muted);
          user-select: none;
          flex-shrink: 0;
        }
        .legend-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          color: var(--an-text);
          transition: opacity 0.18s ease;
        }
        .legend-chip[data-muted="true"] {
          opacity: 0.42;
        }
        .legend-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
        }
        .legend-dot[data-layer="1"] {
          background: var(--an-layer-1);
          box-shadow: 0 0 6px color-mix(in srgb, var(--an-layer-1) 60%, transparent);
        }
        .legend-dot[data-layer="2"] {
          background: var(--an-layer-2);
          box-shadow: 0 0 6px color-mix(in srgb, var(--an-layer-2) 60%, transparent);
        }
        .legend-dot[data-layer="3"] {
          background: var(--an-layer-3);
          box-shadow: 0 0 6px color-mix(in srgb, var(--an-layer-3) 60%, transparent);
        }
        .legend-dot[data-layer="4"] {
          background: var(--an-layer-4);
          box-shadow: 0 0 6px color-mix(in srgb, var(--an-layer-4) 60%, transparent);
        }
        .visualizer-wrap {
          position: relative;
          height: 60px;
          margin: 0 14px 6px;
          border-radius: 10px;
          overflow: hidden;
          border: 1px solid var(--an-border);
          background: var(--an-surface);
          flex-shrink: 0;
        }
        .visualizer-wrap canvas {
          display: block;
          width: 100%;
          height: 100%;
        }
        .subwave-bar {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 0 14px 6px;
          min-width: 0;
          flex-shrink: 0;
        }
        .preview-cluster {
          display: flex;
          align-items: center;
          gap: 8px;
          flex: 1;
          min-width: 0;
        }
        .preview-btn {
          appearance: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 29px;
          border-radius: 8px;
          border: 1px solid var(--an-border);
          background: var(--an-surface);
          color: var(--an-text);
          cursor: pointer;
          flex-shrink: 0;
          transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
        }
        .preview-btn ha-icon {
          --mdc-icon-size: 17px;
        }
        .preview-btn:hover {
          border-color: var(--an-primary);
          color: var(--an-primary);
        }
        .preview-btn[data-playing="true"] {
          background: var(--an-primary);
          border-color: var(--an-primary);
          color: var(--an-on-primary);
        }
        .inline-notice {
          flex: 1;
          min-width: 0;
          font-size: 11.5px;
          line-height: 1.3;
          color: var(--an-muted);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .inline-notice[data-empty="true"] {
          visibility: hidden;
        }
        .inline-notice[data-tone="info"] {
          color: var(--an-text);
        }
        .inline-notice[data-tone="warning"] {
          color: var(--an-warning);
        }
        .inline-notice[data-tone="error"] {
          color: var(--an-error);
        }
        .inline-notice[data-tone="success"] {
          color: var(--an-success);
        }
        .watchdog-pill,
        .info-pill {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 8px;
          border-radius: 999px;
          border: 1px solid color-mix(in srgb, var(--layer-accent, var(--an-primary)) 34%, var(--an-border));
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 13%, var(--an-bg));
          color: var(--an-text);
          font-size: 11px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .watchdog-pill {
          padding: 3.5px 9px;
          font-size: 11.5px;
          border-color: var(--an-border);
          background: color-mix(in srgb, var(--an-primary) 11%, var(--an-bg));
        }
        .watchdog-pill ha-icon {
          --mdc-icon-size: 14px;
          color: var(--an-primary);
        }
        .watchdog-pill .tip-hint-icon,
        .info-pill .tip-hint-icon {
          --mdc-icon-size: 12.5px;
          color: var(--an-muted);
        }
        .watchdog-pill:hover,
        .watchdog-pill[aria-expanded="true"],
        .info-pill:hover,
        .info-pill[aria-expanded="true"] {
          border-color: var(--layer-accent, var(--an-primary));
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 21%, var(--an-bg));
        }
        .console-scroll {
          flex: 1;
          min-height: 0;
          min-width: 0;
          overflow-y: auto;
          overflow-x: hidden;
          padding: 0 14px 10px;
          display: flex;
          flex-direction: column;
          gap: 7px;
        }
        :host([data-auto-grow="true"]) .console-scroll {
          overflow-y: visible;
        }
        .section-card {
          background: var(--an-surface);
          border: 1px solid var(--an-border);
          border-radius: 10px;
          padding: 8px 10px;
          display: flex;
          flex-direction: column;
          gap: 6px;
          min-width: 0;
        }
        .row-between {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-width: 0;
        }
        .section-header-left {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          min-width: 0;
        }
        .section-label {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 11.5px;
          font-weight: 600;
          letter-spacing: 0.02em;
          text-transform: uppercase;
          color: var(--an-muted);
        }
        .layer-block {
          --layer-accent: var(--an-primary);
          display: flex;
          flex-direction: column;
          gap: 5px;
          padding-inline-start: 8px;
          border-inline-start: 3px solid var(--layer-accent);
          border-radius: 2px;
          min-width: 0;
        }
        .layer-block + .layer-block {
          margin-top: 3px;
          padding-top: 6px;
          border-top: 1px solid color-mix(in srgb, var(--an-border) 55%, transparent);
        }
        .layer-block[data-layer="1"] {
          --layer-accent: var(--an-layer-1);
        }
        .layer-block[data-layer="2"] {
          --layer-accent: var(--an-layer-2);
        }
        .layer-block[data-layer="3"] {
          --layer-accent: var(--an-layer-3);
        }
        .layer-block[data-layer="4"] {
          --layer-accent: var(--an-layer-4);
        }
        .layer-swatch {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: var(--layer-accent);
          box-shadow: 0 0 6px color-mix(in srgb, var(--layer-accent) 55%, transparent);
          flex-shrink: 0;
        }
        .metric-pill {
          font-variant-numeric: tabular-nums;
          font-size: 11px;
          font-weight: 600;
          padding: 2px 7px;
          border-radius: 999px;
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 15%, var(--an-bg));
          border: 1px solid color-mix(in srgb, var(--layer-accent, var(--an-primary)) 34%, transparent);
          color: var(--an-text);
          white-space: nowrap;
        }
        button.editable-pct-pill {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 3px;
          cursor: pointer;
          font-family: inherit;
          transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
        }
        button.editable-pct-pill:hover {
          border-color: var(--layer-accent, var(--an-primary));
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 24%, var(--an-bg));
        }
        button.editable-pct-pill:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        button.telemetry-nudge-pill {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 2px 7px;
          border-radius: 999px;
          font-family: inherit;
          font-variant-numeric: tabular-nums;
          font-size: 10.5px;
          font-weight: 600;
          background: color-mix(in srgb, var(--an-layer-4) 16%, var(--an-bg));
          border: 1px solid color-mix(in srgb, var(--an-layer-4) 45%, transparent);
          color: var(--an-layer-4);
          cursor: pointer;
          white-space: nowrap;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        button.telemetry-nudge-pill:hover {
          border-color: var(--an-layer-4);
          background: color-mix(in srgb, var(--an-layer-4) 24%, var(--an-bg));
        }
        .metric-pill[data-tone="random"] {
          background: color-mix(in srgb, var(--an-warning) 16%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-warning) 40%, transparent);
          color: var(--an-warning);
        }
        .pill-group {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          min-width: 0;
        }
        .choice-btn {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          border: 1px solid var(--an-border);
          background: var(--an-bg);
          color: var(--an-text);
          border-radius: 999px;
          padding: 3.5px 8.5px;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
        }
        .choice-btn ha-icon {
          --mdc-icon-size: 13.5px;
        }
        .choice-btn[aria-pressed="true"] {
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 22%, var(--an-bg));
          border-color: var(--layer-accent, var(--an-primary));
          box-shadow: inset 0 0 0 0.5px var(--layer-accent, var(--an-primary));
          color: var(--an-text);
          font-weight: 600;
        }
        .choice-btn[aria-pressed="true"] ha-icon {
          color: var(--layer-accent, var(--an-primary));
        }
        .nature-sliders-stack {
          display: flex;
          flex-direction: column;
          gap: 5px;
          min-width: 0;
        }
        .slider-row {
          display: grid;
          grid-template-columns: minmax(66px, auto) 1fr auto;
          align-items: center;
          gap: 7px;
          min-width: 0;
        }
        .slider-row.with-trailing-action {
          grid-template-columns: minmax(66px, auto) 1fr auto auto;
        }
        .slider-row[data-muted="true"] input[type="range"] {
          opacity: 0.42;
        }
        .slider-row[data-muted="true"] .slider-label {
          color: var(--an-muted);
        }
        .slider-label-cluster {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
        }
        .slider-label {
          font-size: 11.5px;
          font-weight: 500;
          color: var(--an-text);
          white-space: nowrap;
        }
        input[type="range"] {
          width: 100%;
          min-width: 0;
          margin: 0;
          accent-color: var(--layer-accent, var(--an-primary));
          cursor: pointer;
        }
        select.compact-select {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
          padding: 6px 8px;
          border-radius: 8px;
          border: 1px solid var(--an-border);
          background: var(--an-bg);
          color: var(--an-text);
          font-size: 12px;
          outline: none;
        }
        .speaker-grid {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 6px;
          min-width: 0;
        }
        .action-row {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        .icon-btn,
        .btn-primary,
        .btn-secondary,
        .btn-danger {
          appearance: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          border-radius: 8px;
          padding: 5px 10px;
          min-height: 30px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          border: 1px solid transparent;
          transition: opacity 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
        }
        .icon-btn {
          padding: 4px 8px;
          min-height: 27px;
          background: var(--an-bg);
          border-color: var(--an-border);
          color: var(--an-text);
        }
        .icon-btn ha-icon {
          --mdc-icon-size: 16px;
        }
        .icon-btn:hover,
        .btn-secondary:hover {
          border-color: var(--layer-accent, var(--an-primary));
          color: var(--layer-accent, var(--an-primary));
        }
        .btn-primary {
          background: var(--an-primary);
          color: var(--an-on-primary);
          flex: 1;
          min-width: 72px;
        }
        .btn-secondary {
          background: var(--an-bg);
          border-color: var(--an-border);
          color: var(--an-text);
        }
        .btn-danger {
          background: color-mix(in srgb, var(--an-error) 12%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-error) 42%, transparent);
          color: var(--an-error);
        }
        .icon-btn:disabled,
        .btn-primary:disabled,
        .btn-secondary:disabled,
        .btn-danger:disabled,
        .preview-btn:disabled,
        .choice-btn:disabled {
          opacity: 0.48;
          cursor: not-allowed;
        }
        .active-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          min-width: 0;
        }
        .speaker-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          max-width: 100%;
          padding: 3px 5px 3px 9px;
          border-radius: 999px;
          background: var(--an-bg);
          border: 1px solid var(--an-border);
          font-size: 11.5px;
          color: var(--an-text);
        }
        .speaker-chip ha-icon.chip-speaker-icon {
          --mdc-icon-size: 14px;
          color: var(--an-primary);
        }
        .speaker-chip-name {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: pointer;
        }
        .chip-stop-btn {
          appearance: none;
          border: none;
          background: var(--an-surface);
          color: var(--an-muted);
          width: 20px;
          height: 20px;
          border-radius: 50%;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          padding: 0;
        }
        .chip-stop-btn ha-icon {
          --mdc-icon-size: 13px;
        }
        .chip-stop-btn:hover {
          color: var(--an-error);
        }
        .export-status-pill {
          display: inline-flex;
          align-items: center;
          gap: 4px;
        }
        .export-status-pill ha-icon {
          --mdc-icon-size: 13px;
        }
        .export-status-pill[data-state="match"] {
          background: color-mix(in srgb, var(--success-color, #43a047) 15%, var(--an-bg));
          border-color: color-mix(in srgb, var(--success-color, #43a047) 48%, transparent);
          color: var(--success-color, #43a047);
        }
        .export-status-pill[data-state="mismatch"] {
          background: color-mix(in srgb, var(--warning-color, #ffa600) 16%, var(--an-bg));
          border-color: color-mix(in srgb, var(--warning-color, #ffa600) 50%, transparent);
          color: var(--warning-color, #ffa600);
        }
        .export-status-pill[data-state="generating"] {
          background: color-mix(in srgb, var(--an-primary) 15%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-primary) 48%, transparent);
          color: var(--an-primary);
        }
        .export-status-pill[data-state="error"] {
          background: color-mix(in srgb, var(--an-error) 14%, var(--an-bg));
          border-color: color-mix(in srgb, var(--an-error) 46%, transparent);
          color: var(--an-error);
        }
        .export-meta-block {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .export-meta-primary {
          font-size: 11.5px;
          font-weight: 500;
          color: var(--an-text);
          font-variant-numeric: tabular-nums;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .export-meta-secondary {
          font-size: 11px;
          color: var(--an-muted);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .export-progress-track {
          width: 100%;
          height: 5px;
          border-radius: 999px;
          background: var(--an-bg);
          border: 1px solid var(--an-border);
          overflow: hidden;
          box-sizing: border-box;
        }
        .export-progress-fill {
          height: 100%;
          width: 0%;
          border-radius: 999px;
          background: var(--an-primary);
          transition: width 0.25s ease;
        }
        .export-controls-row {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        select.export-bitrate-select {
          width: auto;
          flex: 0 0 auto;
          min-width: 84px;
          max-width: 100%;
        }
        .export-gen-btn {
          flex: 1 1 148px;
          white-space: nowrap;
        }
        .export-controls-row ha-icon,
        .export-cleanup-actions ha-icon {
          --mdc-icon-size: 15px;
        }
        .export-cleanup-banner {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 7px 9px;
          border-radius: 8px;
          background: var(--an-bg);
          border: 1px solid color-mix(in srgb, var(--an-primary) 38%, var(--an-border));
          font-size: 11.5px;
          color: var(--an-text);
        }
        .export-cleanup-banner[hidden] {
          display: none !important;
        }
        .export-cleanup-text {
          flex: 1 1 170px;
          min-width: 0;
        }
        .export-cleanup-actions {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .export-cleanup-btn {
          padding: 4px 9px;
          min-height: 27px;
          font-size: 11.5px;
        }
        .diag-strip {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
          justify-content: space-between;
          padding-top: 2px;
          font-size: 11px;
          color: var(--an-muted);
        }
        /* Preset Toolbar (Top of Sleep Mixer) */
        .preset-toolbar {
          display: flex;
          align-items: center;
          gap: 6px;
          padding-bottom: 6px;
          margin-bottom: 2px;
          border-bottom: 1px solid color-mix(in srgb, var(--an-border) 70%, transparent);
          min-width: 0;
        }
        .preset-toolbar-icon {
          --mdc-icon-size: 17px;
          color: var(--an-primary);
          flex-shrink: 0;
        }
        select.preset-select {
          flex: 1 1 130px;
          min-width: 0;
          font-weight: 600;
        }
        .preset-actions {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          flex-shrink: 0;
        }
        .preset-action-btn {
          width: 29px;
          height: 29px;
          min-height: 29px;
          padding: 0;
          flex-shrink: 0;
        }
        .preset-action-btn[data-accent="true"]:not(:disabled) {
          border-color: color-mix(in srgb, var(--an-primary) 52%, var(--an-border));
          background: color-mix(in srgb, var(--an-primary) 13%, var(--an-bg));
          color: var(--an-primary);
        }
        .preset-action-btn.danger:not(:disabled):hover {
          border-color: var(--an-error);
          color: var(--an-error);
        }
        /* Native Top-Layer Home Assistant Modals (MODAL-*) */
        dialog.ha-modal {
          box-sizing: border-box;
          padding: 0;
          margin: auto;
          width: min(460px, calc(100vw - 32px));
          max-width: min(460px, calc(100vw - 32px));
          max-height: min(85vh, calc(100dvh - 32px));
          border: 1px solid var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
          border-radius: var(--ha-dialog-border-radius, var(--ha-card-border-radius, 16px));
          background: var(--card-background-color, var(--ha-card-background, #ffffff));
          color: var(--primary-text-color, #212121);
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);
          overflow: hidden;
        }
        dialog.ha-modal[open] {
          display: flex;
          flex-direction: column;
        }
        dialog.ha-modal::backdrop {
          background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.6));
        }
        @media (max-width: 600px) {
          dialog.ha-modal {
            width: 100vw;
            max-width: 100vw;
            height: 100vh;
            height: 100dvh;
            max-height: 100dvh;
            margin: 0;
            border: none;
            border-radius: 0;
            box-shadow: none;
            padding-top: env(safe-area-inset-top, 0px);
            padding-bottom: env(safe-area-inset-bottom, 0px);
            padding-left: env(safe-area-inset-left, 0px);
            padding-right: env(safe-area-inset-right, 0px);
          }
        }
        .ha-modal-surface {
          display: flex;
          flex-direction: column;
          width: 100%;
          height: 100%;
          min-height: 0;
          margin: 0;
          overflow: hidden;
        }
        .ha-modal-header {
          position: relative;
          display: flex;
          align-items: center;
          gap: 8px;
          min-height: 52px;
          padding: 6px 12px;
          border-bottom: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
          flex-shrink: 0;
        }
        .ha-modal-title {
          flex: 1;
          min-width: 0;
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: var(--primary-text-color, #212121);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ha-modal-actions {
          position: relative;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          flex-shrink: 0;
        }
        .ha-modal-icon-btn {
          appearance: none;
          width: 36px;
          height: 36px;
          padding: 0;
          border: none;
          border-radius: 50%;
          background: transparent;
          color: var(--secondary-text-color, #727272);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          transition: color 0.15s ease, background-color 0.15s ease;
        }
        .ha-modal-icon-btn:hover {
          color: var(--primary-text-color, #212121);
          background: var(--secondary-background-color, rgba(0, 0, 0, 0.06));
          background: color-mix(in srgb, var(--primary-text-color, #212121) 8%, transparent);
        }
        .ha-modal-confirm-btn {
          appearance: none;
          width: 36px;
          height: 36px;
          padding: 0;
          border: none;
          border-radius: 50%;
          background: var(--primary-color, #03a9f4);
          color: var(--text-primary-color, #ffffff);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          transition: opacity 0.15s ease;
        }
        .ha-modal-confirm-btn:hover {
          opacity: 0.9;
        }
        .ha-modal-confirm-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        .ha-modal-body {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
          padding: 14px 16px 16px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          font-size: 12.5px;
          line-height: 1.45;
          color: var(--secondary-text-color, #727272);
        }
        .ha-modal-field {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .ha-modal-label {
          font-size: 12px;
          font-weight: 600;
          color: var(--primary-text-color, #212121);
        }
        .ha-modal-input-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .ha-modal-input {
          flex: 1;
          width: 100%;
          box-sizing: border-box;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.22));
          background: var(--secondary-background-color, #f5f5f5);
          color: var(--primary-text-color, #212121);
          font-family: inherit;
          font-size: 13.5px;
          font-weight: 500;
          font-variant-numeric: tabular-nums;
          outline: none;
        }
        .ha-modal-input:focus {
          border-color: var(--primary-color, #03a9f4);
        }
        .ha-modal-unit {
          font-size: 13px;
          font-weight: 600;
          color: var(--secondary-text-color, #727272);
          flex-shrink: 0;
        }
        .ha-modal-hint {
          padding: 8px 10px;
          border-radius: 8px;
          background: var(--secondary-background-color, #f5f5f5);
          border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
          font-size: 11.5px;
          color: var(--secondary-text-color, #727272);
        }
        .ha-modal-error {
          font-size: 12px;
          font-weight: 500;
          color: var(--error-color, #db4437);
        }
        .popover-item {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .popover-item-title {
          font-weight: 600;
          color: var(--primary-text-color, #212121);
        }
        .choice-btn:focus-visible,
        .icon-btn:focus-visible,
        .preview-btn:focus-visible,
        .watchdog-pill:focus-visible,
        .info-pill:focus-visible,
        button.editable-pct-pill:focus-visible,
        button.telemetry-nudge-pill:focus-visible,
        .ha-modal-icon-btn:focus-visible,
        .ha-modal-confirm-btn:focus-visible,
        .ha-modal-input:focus-visible,
        .btn-primary:focus-visible,
        .btn-secondary:focus-visible,
        .btn-danger:focus-visible,
        .chip-stop-btn:focus-visible,
        .speaker-chip-name:focus-visible,
        select.compact-select:focus-visible,
        input[type="range"]:focus-visible,
        .settings-gear-btn:focus-visible,
        .drawer-close-btn:focus-visible {
          outline: 2px solid var(--primary-color, #03a9f4);
          outline-offset: 2px;
        }
        .settings-gear-btn {
          position: absolute;
          top: 8px;
          inset-inline-end: 12px;
          z-index: 5;
          width: 34px;
          height: 34px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid var(--an-border);
          border-radius: 50%;
          background: var(--an-bg);
          background: color-mix(in srgb, var(--an-bg) 86%, transparent);
          color: var(--an-muted);
          cursor: pointer;
          opacity: 0.68;
          transition: opacity 0.2s ease, transform 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .settings-gear-btn[hidden] {
          display: none !important;
        }
        ha-card:hover .settings-gear-btn,
        .settings-gear-btn:focus-visible,
        .settings-gear-btn[data-active="true"] {
          opacity: 1;
          color: var(--an-text);
          background: var(--an-surface);
        }
        .settings-gear-btn:hover {
          transform: rotate(24deg);
        }
        .settings-gear-btn ha-icon {
          --mdc-icon-size: 18px;
        }
        .drawer-backdrop {
          position: absolute;
          inset: 0;
          z-index: 10;
          background: rgba(0, 0, 0, 0.45);
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.2s ease;
        }
        .drawer-backdrop[data-open="true"] {
          opacity: 1;
          pointer-events: auto;
        }
        .settings-drawer {
          position: absolute;
          top: 0;
          inset-inline-end: -340px;
          bottom: 0;
          z-index: 11;
          width: min(320px, 88%);
          max-height: 100%;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          background: var(--an-bg);
          color: var(--an-text);
          border-inline-start: 1px solid var(--an-border);
          box-shadow: none;
          pointer-events: none;
          visibility: hidden;
          transform: none;
          transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.22s;
        }
        .settings-drawer[data-open="true"] {
          inset-inline-end: 0;
          transform: none;
          box-shadow: -8px 0 28px rgba(0, 0, 0, 0.2);
          pointer-events: auto;
          visibility: visible;
          transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s;
        }
        .drawer-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px 14px;
          border-bottom: 1px solid var(--an-border);
        }
        .drawer-title {
          font-size: 14px;
          font-weight: 600;
          color: var(--an-text);
        }
        .drawer-close-btn {
          appearance: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid var(--an-border);
          background: transparent;
          color: var(--an-muted);
          width: 30px;
          height: 30px;
          padding: 0;
          border-radius: 6px;
          cursor: pointer;
        }
        .drawer-close-btn:hover {
          color: var(--an-text);
          background: var(--an-surface);
        }
        .drawer-body {
          flex: 1;
          overflow-y: auto;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
          padding: 12px 14px 28px;
        }
      </style>
      <ha-card>
        <div class="viewport" data-role="viewport">
          <div class="picker-preview" data-role="picker-preview" aria-hidden="true">
            <svg viewBox="0 0 400 180" preserveAspectRatio="none">
              <path d="M0,126 C68,100 132,144 200,118 C268,92 332,138 400,112 L400,180 L0,180 Z" fill="var(--an-layer-1)" opacity="0.18"/>
              <path d="M0,126 C68,100 132,144 200,118 C268,92 332,138 400,112" fill="none" stroke="var(--an-layer-1)" stroke-width="2.5" opacity="0.86"/>
              <path d="M0,98 C58,66 118,124 192,88 C264,54 336,116 400,84" fill="none" stroke="var(--an-layer-2)" stroke-width="2.4" opacity="0.86"/>
              <path d="M0,74 C82,58 164,90 248,68 C316,52 358,82 400,66" fill="none" stroke="var(--an-layer-4)" stroke-width="1.9" stroke-dasharray="5 4" opacity="0.8"/>
              <path d="M18,46 Q98,26 184,48 T382,42" fill="none" stroke="var(--an-layer-3)" stroke-width="2.2" opacity="0.82"/>
            </svg>
            <div class="picker-badge" data-role="picker-title">Aether Noise</div>
          </div>

          <div class="console-shell" data-role="console-shell">
            <header class="header-bar" data-role="header-bar">
              <div class="title-group">
                <ha-icon class="station-icon" icon="mdi:waveform" aria-hidden="true"></ha-icon>
                <span class="title-text" data-role="title-text"></span>
                <div class="status-pill" data-role="status-pill" data-status="dormant">
                  <span class="status-dot"></span>
                  <span data-role="status-label">Dormant (0% DSP)</span>
                </div>
              </div>
            </header>

            <div class="legend-bar" data-role="legend-bar" aria-label="Waveform Layer Legend">
              <span class="legend-chip" data-role="legend-layer-1">
                <span class="legend-dot" data-layer="1"></span>
                <span>1·Masking</span>
              </span>
              <span class="legend-chip" data-role="legend-layer-2">
                <span class="legend-dot" data-layer="2"></span>
                <span>2·Nature</span>
              </span>
              <span class="legend-chip" data-role="legend-layer-3">
                <span class="legend-dot" data-layer="3"></span>
                <span>3·Freq</span>
              </span>
              <span class="legend-chip" data-role="legend-layer-4">
                <span class="legend-dot" data-layer="4"></span>
                <span>4·Telemetry</span>
              </span>
            </div>

            <div class="visualizer-wrap" data-role="visualizer-wrap">
              <canvas data-role="canvas"></canvas>
            </div>

            <div class="subwave-bar" data-role="subwave-bar">
              <div class="preview-cluster">
                <button
                  type="button"
                  class="preview-btn"
                  data-role="preview-btn"
                  data-haptic="light"
                  aria-pressed="false"
                  title="Preview Tonight's Soundscape in Browser / Companion App"
                  aria-label="Preview Tonight's Soundscape in Browser / Companion App"
                >
                  <ha-icon data-role="preview-icon" icon="mdi:headphones" aria-hidden="true"></ha-icon>
                </button>
                <div
                  class="inline-notice"
                  data-role="status-notice"
                  data-empty="true"
                  aria-live="polite"
                ></div>
              </div>

              <button
                type="button"
                class="watchdog-pill"
                data-role="watchdog-pill"
                data-haptic="light"
                aria-expanded="false"
                title="Stream Watchdog: Strict — Auto-reconnects dropped Wi-Fi/Cast streams while letting voice or physical stop end playback cleanly. Click for details."
                aria-label="Stream Watchdog Mode Info"
              >
                <ha-icon icon="mdi:shield-sync-outline" aria-hidden="true"></ha-icon>
                <span data-role="watchdog-badge">Strict</span>
                <ha-icon class="tip-hint-icon" icon="mdi:information-outline" aria-hidden="true"></ha-icon>
              </button>
            </div>

            <div class="console-scroll">
              <section class="section-card" aria-label="Four Section Sleep Mixer">
                <!-- PRESET SELECTOR & SAVE/MANAGE TOOLBAR -->
                <div class="preset-toolbar" data-role="preset-toolbar">
                  <ha-icon
                    class="preset-toolbar-icon"
                    icon="mdi:bookmark-music-outline"
                    aria-hidden="true"
                  ></ha-icon>
                  <select
                    class="compact-select preset-select"
                    data-role="preset-select"
                    title="Select Soundscape Preset"
                    aria-label="Soundscape Preset"
                  ></select>
                  <div class="preset-actions">
                    <button
                      type="button"
                      class="icon-btn preset-action-btn"
                      data-role="preset-overwrite-btn"
                      data-haptic="light"
                      title="Save Changes to Current Preset"
                      aria-label="Save Changes to Current Preset"
                      disabled
                    >
                      <ha-icon icon="mdi:content-save-outline" aria-hidden="true"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="icon-btn preset-action-btn"
                      data-role="preset-new-btn"
                      data-haptic="light"
                      title="Save Current Mix as New Preset"
                      aria-label="Save Current Mix as New Preset"
                    >
                      <ha-icon icon="mdi:bookmark-plus-outline" aria-hidden="true"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="icon-btn preset-action-btn"
                      data-role="preset-rename-btn"
                      data-haptic="light"
                      title="Rename Preset"
                      aria-label="Rename Preset"
                      disabled
                    >
                      <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="icon-btn preset-action-btn danger"
                      data-role="preset-delete-btn"
                      data-haptic="heavy"
                      title="Delete Preset"
                      aria-label="Delete Preset"
                      disabled
                    >
                      <ha-icon icon="mdi:delete-outline" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </div>

                <!-- 1. MASKING -->
                <div class="layer-block" data-layer="1">
                  <div class="section-header-left">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>1. Masking</span>
                    </span>
                    <button
                      type="button"
                      class="metric-pill editable-pct-pill"
                      data-role="warmth-badge"
                      data-haptic="light"
                      title="Click to enter exact Masking Warmth %"
                      aria-label="Edit Masking Warmth percentage"
                    >65%</button>
                    <button
                      type="button"
                      class="telemetry-nudge-pill"
                      data-role="warmth-nudge-pill"
                      data-haptic="light"
                      hidden
                    ></button>
                  </div>
                  <div class="pill-group" data-role="base-type-pills"></div>
                  <div class="slider-row" data-role="warmth-slider-row">
                    <label class="slider-label" for="an-warmth">Warmth</label>
                    <input id="an-warmth" type="range" min="0" max="100" step="1" data-role="warmth-slider" aria-label="Masking Warmth" />
                    <button
                      type="button"
                      class="info-pill"
                      data-role="alpha-pill"
                      data-haptic="light"
                      aria-expanded="false"
                      title="Noise Color & Spectral Slope (α) — Click for benefits and sleeper fit guide"
                      aria-label="Masking Warmth and Noise Color Explanation"
                    >
                      <span data-role="alpha-badge">α 1.43 · Pink-Brown</span>
                      <ha-icon class="tip-hint-icon" icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                  <div class="slider-row" data-role="fan-mix-row" hidden>
                    <span class="slider-label-cluster">
                      <label class="slider-label" for="an-fan-mix">Fan Mix</label>
                      <button
                        type="button"
                        class="metric-pill editable-pct-pill"
                        data-role="fan-mix-pct-pill"
                        data-haptic="light"
                        title="Click to enter exact Fan Mix %"
                        aria-label="Edit Fan Mix percentage"
                      >50%</button>
                    </span>
                    <input id="an-fan-mix" type="range" min="0" max="100" step="1" data-role="fan-mix-slider" aria-label="Colored Noise to Box Fan Balance" />
                    <button
                      type="button"
                      class="info-pill"
                      data-role="fan-mix-info-pill"
                      data-haptic="light"
                      aria-expanded="false"
                      title="Equal-power Colored Noise vs. Box Fan motor/blade balance — Click for details"
                      aria-label="Fan Mix Balance Explanation"
                    >
                      <span data-role="fan-mix-badge">50/50 N/F</span>
                      <ha-icon class="tip-hint-icon" icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </div>

                <!-- 2. ORGANIC NATURE -->
                <div class="layer-block" data-layer="2">
                  <div class="section-header-left">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>2. Organic Nature</span>
                    </span>
                    <button
                      type="button"
                      class="metric-pill editable-pct-pill"
                      data-role="nature-badge"
                      data-haptic="light"
                      title="Click to enter exact Organic Nature %"
                      aria-label="Edit Organic Nature percentage"
                    >35%</button>
                    <button
                      type="button"
                      class="telemetry-nudge-pill"
                      data-role="nature-nudge-pill"
                      data-haptic="light"
                      hidden
                    ></button>
                  </div>
                  <div class="pill-group" data-role="nature-pills"></div>
                  <div class="nature-sliders-stack" data-role="nature-sliders-wrap"></div>
                </div>

                <!-- 3. MONAURAL FREQUENCY (25% CAP) -->
                <div class="layer-block" data-layer="3">
                  <div class="section-header-left">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>3. Monaural Frequency (25% Cap)</span>
                    </span>
                    <button
                      type="button"
                      class="metric-pill editable-pct-pill"
                      data-role="freq-badge"
                      data-haptic="light"
                      title="Click to enter exact Monaural Frequency Level % (0–25%)"
                      aria-label="Edit Monaural Frequency Level percentage"
                    >0.0%</button>
                    <button
                      type="button"
                      class="telemetry-nudge-pill"
                      data-role="freq-nudge-pill"
                      data-haptic="light"
                      hidden
                    ></button>
                  </div>
                  <div class="pill-group" data-role="freq-pills"></div>
                  <div class="slider-row" data-role="freq-slider-row">
                    <label class="slider-label" for="an-freq-level">Level</label>
                    <input id="an-freq-level" type="range" min="0" max="25" step="0.5" data-role="freq-slider" aria-label="Monaural Frequency Level" />
                    <button
                      type="button"
                      class="info-pill"
                      data-role="freq-info-pill"
                      data-haptic="light"
                      aria-expanded="false"
                      title="Monaural Sleep Entrainment & 25% Safety Cap — Click for benefits and sleeper fit guide"
                      aria-label="Monaural Sleep Frequency Explanation"
                    >
                      <span data-role="freq-mode-badge">Muted · Max 25%</span>
                      <ha-icon class="tip-hint-icon" icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </div>

                <!-- 4. TELEMETRY DRIFT -->
                <div class="layer-block" data-layer="4">
                  <div class="section-header-left">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>4. Telemetry Drift</span>
                    </span>
                    <button
                      type="button"
                      class="metric-pill editable-pct-pill"
                      data-role="drift-badge"
                      data-haptic="light"
                      title="Click to enter exact Telemetry Drift %"
                      aria-label="Edit Telemetry Drift percentage"
                    >40%</button>
                  </div>
                  <div class="pill-group" data-role="telemetry-pills"></div>
                  <div class="slider-row with-trailing-action" data-role="drift-slider-row">
                    <label class="slider-label" for="an-drift">Drift</label>
                    <input id="an-drift" type="range" min="0" max="100" step="1" data-role="drift-slider" aria-label="Telemetry Drift" />
                    <button
                      type="button"
                      class="info-pill"
                      data-role="drift-info-pill"
                      data-haptic="light"
                      aria-expanded="false"
                      title="Nightly Telemetry & Seed Micro-Drift — Click to see tonight's additive nudges"
                      aria-label="Telemetry Drift Explanation"
                    >
                      <span data-role="drift-info-badge">Seed Nudge</span>
                      <ha-icon class="tip-hint-icon" icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      data-role="reroll-btn"
                      data-haptic="light"
                      title="Reroll Tonight's Seed"
                      aria-label="Reroll Tonight's Seed"
                    >
                      <ha-icon icon="mdi:dice-multiple-outline" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </div>
              </section>

              <section class="section-card" aria-label="Multi-Room Speaker Broadcast">
                <div class="row-between">
                  <span class="section-label">Local LAN Speaker Stream</span>
                  <span class="metric-pill" data-role="random-badge" data-tone="random" hidden>One-Time Random</span>
                </div>
                <div class="speaker-grid">
                  <select class="compact-select" data-role="speaker-select" aria-label="Target Media Player Speaker"></select>
                  <select class="compact-select" data-role="duration-select" aria-label="Sleep Timer Duration"></select>
                </div>
                <div class="action-row">
                  <button
                    type="button"
                    class="btn-primary"
                    data-role="start-btn"
                    data-haptic="light"
                    title="Tune In Target Speaker"
                    aria-label="Tune In Target Speaker"
                  >
                    <ha-icon icon="mdi:cast-audio" aria-hidden="true"></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="btn-secondary"
                    data-role="random-btn"
                    data-haptic="light"
                    title="Start One-Time Random Soundscape (Reverts to Saved Settings on Stop)"
                    aria-label="Start One-Time Random Soundscape"
                  >
                    <ha-icon icon="mdi:shuffle-variant" aria-hidden="true"></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="btn-danger"
                    data-role="stop-all-btn"
                    data-haptic="heavy"
                    title="Stop All Speakers"
                    aria-label="Stop All Speakers"
                  >
                    <ha-icon icon="mdi:stop-circle-outline" aria-hidden="true"></ha-icon>
                  </button>
                </div>
                <div class="active-chips" data-role="subscriber-chips"></div>
              </section>

              <section
                class="section-card"
                data-role="offline-export-section"
                aria-label="Offline Travel MP3 Export"
              >
                <div class="row-between">
                  <span class="section-label">Offline Travel MP3 (~1 hr)</span>
                  <span
                    class="metric-pill export-status-pill"
                    data-role="export-status-pill"
                    data-state="none"
                  >
                    <ha-icon
                      data-role="export-status-icon"
                      icon="mdi:cloud-off-outline"
                      aria-hidden="true"
                    ></ha-icon>
                    <span data-role="export-status-text">No Saved MP3</span>
                  </span>
                </div>
                <div class="export-meta-block">
                  <div class="export-meta-primary" data-role="export-meta-primary">
                    Single-slot seamless mono loop · No offline file saved
                  </div>
                  <div class="export-meta-secondary" data-role="export-meta-secondary" hidden></div>
                </div>
                <div
                  class="export-progress-track"
                  data-role="export-progress-wrap"
                  hidden
                  aria-hidden="true"
                >
                  <div class="export-progress-fill" data-role="export-progress-fill"></div>
                </div>
                <div class="action-row export-controls-row">
                  <select
                    class="compact-select export-bitrate-select"
                    data-role="export-bitrate-select"
                    title="Offline MP3 Mono CBR Bitrate"
                    aria-label="Offline MP3 Mono CBR Bitrate"
                  ></select>
                  <button
                    type="button"
                    class="btn-primary export-gen-btn"
                    data-role="export-generate-btn"
                    data-haptic="light"
                    title="Generate ~1 Hour Seamless Mono MP3"
                    aria-label="Generate ~1 Hour Seamless Mono MP3"
                  >
                    <ha-icon
                      data-role="export-generate-icon"
                      icon="mdi:file-music-outline"
                      aria-hidden="true"
                    ></ha-icon>
                    <span data-role="export-generate-label">Generate (~1 hr MP3)</span>
                  </button>
                  <button
                    type="button"
                    class="btn-secondary"
                    data-role="export-download-btn"
                    data-haptic="light"
                    title="Download Saved Offline MP3"
                    aria-label="Download Saved Offline MP3"
                    disabled
                  >
                    <ha-icon icon="mdi:download" aria-hidden="true"></ha-icon>
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    class="btn-danger"
                    data-role="export-delete-btn"
                    data-haptic="heavy"
                    title="Delete Saved Offline MP3"
                    aria-label="Delete Saved Offline MP3"
                    disabled
                  >
                    <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                    <span>Delete</span>
                  </button>
                </div>
                <div
                  class="export-cleanup-banner"
                  data-role="export-cleanup-prompt"
                  hidden
                >
                  <span class="export-cleanup-text">
                    Download started. Delete server file now to free disk space?
                  </span>
                  <div class="export-cleanup-actions">
                    <button
                      type="button"
                      class="btn-danger export-cleanup-btn"
                      data-role="export-cleanup-delete"
                      data-haptic="heavy"
                      title="Delete Server Offline MP3 Immediately"
                      aria-label="Delete Server Offline MP3 Immediately"
                    >
                      <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                      <span>Delete Now</span>
                    </button>
                    <button
                      type="button"
                      class="btn-secondary export-cleanup-btn"
                      data-role="export-cleanup-keep"
                      data-haptic="light"
                      title="Keep Server File for Re-Download"
                      aria-label="Keep Server File for Re-Download"
                    >
                      <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
                      <span>Keep</span>
                    </button>
                  </div>
                </div>
              </section>

              <div class="diag-strip" data-role="diag-strip">
                <span data-role="diag-seed">Seed: --</span>
                <span data-role="diag-buffer">Buffer: 0.0 s</span>
                <span data-role="diag-reconnects">Reconnects: 0</span>
              </div>
            </div>

            <!-- Soundscape Explanation View Modal (MODAL-* Top-Layer <dialog>) -->
            <dialog
              class="ha-modal"
              data-role="info-popover"
              data-modal-kind="view"
              aria-labelledby="an-info-modal-title"
            >
              <div class="ha-modal-surface">
                <header class="ha-modal-header" data-role="modal-header">
                  <button
                    type="button"
                    class="ha-modal-icon-btn"
                    data-role="info-popover-close"
                    data-modal-action="close"
                    data-haptic="light"
                    title="Close Explanation"
                    aria-label="Close Explanation"
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                  <h2
                    class="ha-modal-title"
                    id="an-info-modal-title"
                    data-role="info-popover-title"
                  ></h2>
                </header>
                <div class="ha-modal-body" data-role="info-popover-body"></div>
              </div>
            </dialog>

            <!-- Direct Percentage Entry Form Modal (MODAL-* Top-Layer <dialog>) -->
            <dialog
              class="ha-modal"
              data-role="pct-edit-popover"
              data-modal-kind="form"
              aria-labelledby="an-pct-modal-title"
            >
              <form class="ha-modal-surface" data-role="pct-edit-form" novalidate>
                <header class="ha-modal-header" data-role="modal-header">
                  <button
                    type="button"
                    class="ha-modal-icon-btn"
                    data-role="pct-edit-close"
                    data-modal-action="close"
                    data-haptic="light"
                    title="Cancel"
                    aria-label="Cancel"
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                  <h2
                    class="ha-modal-title"
                    id="an-pct-modal-title"
                    data-role="pct-edit-title"
                  >Set Value</h2>
                  <div class="ha-modal-actions">
                    <button
                      type="submit"
                      class="ha-modal-confirm-btn"
                      data-role="pct-edit-save"
                      data-modal-action="confirm"
                      title="Save Value"
                      aria-label="Save Value"
                    >
                      <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </header>
                <div class="ha-modal-body">
                  <div class="ha-modal-field">
                    <label class="ha-modal-label" for="an-pct-edit-input">Percentage</label>
                    <div class="ha-modal-input-row">
                      <input
                        id="an-pct-edit-input"
                        type="number"
                        class="ha-modal-input"
                        data-role="pct-edit-input"
                        aria-label="Percentage Value"
                      />
                      <span class="ha-modal-unit">%</span>
                    </div>
                  </div>
                </div>
              </form>
            </dialog>

            <!-- Save New Preset / Rename Preset Form Modal (MODAL-* Top-Layer <dialog>) -->
            <dialog
              class="ha-modal"
              data-role="preset-form-modal"
              data-modal-kind="form"
              aria-labelledby="an-preset-modal-title"
            >
              <form class="ha-modal-surface" data-role="preset-modal-form" novalidate>
                <header class="ha-modal-header" data-role="modal-header">
                  <button
                    type="button"
                    class="ha-modal-icon-btn"
                    data-role="preset-modal-close"
                    data-modal-action="close"
                    data-haptic="light"
                    title="Cancel"
                    aria-label="Cancel"
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                  <h2
                    class="ha-modal-title"
                    id="an-preset-modal-title"
                    data-role="preset-modal-title"
                  >Save Preset</h2>
                  <div class="ha-modal-actions">
                    <button
                      type="submit"
                      class="ha-modal-confirm-btn"
                      data-role="preset-modal-save"
                      data-modal-action="confirm"
                      title="Save Preset"
                      aria-label="Save Preset"
                    >
                      <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                </header>
                <div class="ha-modal-body">
                  <div class="ha-modal-field">
                    <label class="ha-modal-label" for="an-preset-name-input">Preset Name</label>
                    <input
                      id="an-preset-name-input"
                      type="text"
                      maxlength="48"
                      class="ha-modal-input"
                      data-role="preset-name-input"
                      placeholder="e.g. Rainy Cabin"
                      aria-label="Preset Name"
                    />
                  </div>
                  <div class="ha-modal-hint" data-role="preset-modal-summary"></div>
                  <div class="ha-modal-error" data-role="preset-modal-error" hidden></div>
                </div>
              </form>
            </dialog>
          </div>
        </div>

        <button
          type="button"
          class="settings-gear-btn"
          data-role="settings-gear"
          data-haptic="light"
          aria-label="Card Settings"
          title="Card Settings"
        >
          <ha-icon icon="mdi:cog" aria-hidden="true"></ha-icon>
        </button>

        <div class="drawer-backdrop" data-role="drawer-backdrop"></div>
        <aside
          class="settings-drawer"
          data-role="settings-drawer"
          data-open="false"
          aria-label="Card Settings Drawer"
        >
          <div class="drawer-header">
            <span class="drawer-title">Settings</span>
            <button
              type="button"
              class="drawer-close-btn"
              data-role="settings-close"
              data-haptic="light"
              title="Close Settings"
              aria-label="Close Settings"
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </div>
          <div class="drawer-body" data-role="drawer-body"></div>
        </aside>
      </ha-card>
    `;

    this._initHaptics();
    this._populateStaticChoiceControls();
    this._bindInteractiveEvents();
    this._domBuilt = true;
    this._syncAdminLockUi();
  }

  _createChoicePillButton(item, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "choice-btn";
    btn.dataset.choiceValue = item.value;
    if (item.blendShortcut) {
      btn.dataset.blendShortcut = "true";
    }
    btn.dataset.haptic = "light";
    btn.setAttribute("aria-pressed", "false");
    btn.title = item.label;
    btn.setAttribute("aria-label", item.label);
    const icon = document.createElement("ha-icon");
    icon.setAttribute("icon", item.icon);
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = item.label;
    btn.append(icon, text);
    btn.addEventListener("click", onClick);
    return btn;
  }

  _handleMaskingPillClick(choiceValue) {
    this._triggerLayerHighlight(1);
    const allowBlend = Boolean(this._config?.allow_layer_blending);
    const cur = this._station?.base_type || "colored_noise";

    if (!allowBlend || choiceValue === "none" || choiceValue === "noise_fan_blend") {
      this._queueMixerPatch({ base_type: choiceValue });
      return;
    }

    // Multi-pill toggle between Colored Noise and Box Fan when blending is enabled
    const hasNoise = cur === "colored_noise" || cur === "noise_fan_blend";
    const hasFan = cur === "box_fan" || cur === "noise_fan_blend";
    let nextNoise = hasNoise;
    let nextFan = hasFan;
    if (choiceValue === "colored_noise") {
      nextNoise = !hasNoise;
    } else if (choiceValue === "box_fan") {
      nextFan = !hasFan;
    }

    let nextBase = "none";
    if (nextNoise && nextFan) nextBase = "noise_fan_blend";
    else if (nextNoise) nextBase = "colored_noise";
    else if (nextFan) nextBase = "box_fan";
    this._queueMixerPatch({ base_type: nextBase });
  }

  _handleNaturePillClick(choiceValue) {
    this._triggerLayerHighlight(2);
    const allowBlend = Boolean(this._config?.allow_layer_blending);
    const curLayers = getActiveNatureLayers(this._station);
    const levels = getNormalizedNatureLevels(this._station);

    if (choiceValue === "none") {
      this._queueMixerPatch({
        nature_layer: "none",
        nature_layers: [],
      });
      return;
    }

    if (!allowBlend) {
      const nextLevel = levels[choiceValue] > 0 ? levels[choiceValue] : DEFAULT_NATURE_LEVELS[choiceValue] || 35;
      levels[choiceValue] = nextLevel;
      this._queueMixerPatch({
        nature_layer: choiceValue,
        nature_layers: [choiceValue],
        nature_levels: levels,
        nature_mix: nextLevel,
      });
      return;
    }

    let nextLayers = [...curLayers];
    if (nextLayers.includes(choiceValue)) {
      nextLayers = nextLayers.filter((k) => k !== choiceValue);
    } else {
      nextLayers.push(choiceValue);
      if ((levels[choiceValue] || 0) <= 0) {
        levels[choiceValue] = DEFAULT_NATURE_LEVELS[choiceValue] || 35;
      }
    }

    if (nextLayers.length === 0) {
      this._queueMixerPatch({
        nature_layer: "none",
        nature_layers: [],
        nature_levels: levels,
      });
      return;
    }

    const maxMix = Math.max(...nextLayers.map((k) => levels[k] || 35));
    this._queueMixerPatch({
      nature_layer: nextLayers[0],
      nature_layers: nextLayers,
      nature_levels: levels,
      nature_mix: maxMix,
    });
  }

  _populateStaticChoiceControls() {
    const baseGroup = this.shadowRoot.querySelector('[data-role="base-type-pills"]');
    for (const item of BASE_TYPE_CHOICES) {
      baseGroup.appendChild(
        this._createChoicePillButton(item, () => this._handleMaskingPillClick(item.value))
      );
    }

    const natureGroup = this.shadowRoot.querySelector('[data-role="nature-pills"]');
    for (const item of NATURE_LAYER_CHOICES) {
      natureGroup.appendChild(
        this._createChoicePillButton(item, () => this._handleNaturePillClick(item.value))
      );
    }

    const freqGroup = this.shadowRoot.querySelector('[data-role="freq-pills"]');
    for (const item of SLEEP_FREQ_CHOICES) {
      freqGroup.appendChild(
        this._createChoicePillButton(item, () => {
          this._triggerLayerHighlight(3);
          const patch = { sleep_frequency: item.value };
          if (item.value !== "off" && (Number(this._station?.frequency_level) || 0) <= 0) {
            patch.frequency_level = 15;
          }
          this._queueMixerPatch(patch);
        })
      );
    }

    const telemetryGroup = this.shadowRoot.querySelector('[data-role="telemetry-pills"]');
    for (const item of TELEMETRY_MODE_CHOICES) {
      telemetryGroup.appendChild(
        this._createChoicePillButton(item, () => {
          this._triggerLayerHighlight(4);
          if (item.value === "none") {
            this._queueMixerPatch({ telemetry_drift: 0 });
          } else {
            const cur = Number(this._station?.telemetry_drift) || 0;
            this._queueMixerPatch({
              telemetry_drift: cur > 0 ? cur : this._lastNonZeroDrift || 40,
            });
          }
        })
      );
    }

    const durSelect = this.shadowRoot.querySelector('[data-role="duration-select"]');
    for (const item of DURATION_CHOICES) {
      const opt = document.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      durSelect.appendChild(opt);
    }

    const bitrateSelect = this.shadowRoot.querySelector('[data-role="export-bitrate-select"]');
    if (bitrateSelect) {
      for (const item of EXPORT_BITRATE_CHOICES) {
        const opt = document.createElement("option");
        opt.value = item.value;
        opt.textContent = item.label;
        bitrateSelect.appendChild(opt);
      }
      bitrateSelect.value = this._selectedExportBitrate || "128";
    }
    durSelect.value = this._selectedDuration;
  }

  /* -------- Native Top-Layer <dialog> Modals (Info, % Edit, Preset) -------- */

  _openModalDialog(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.showModal === "function") {
      if (!dialogEl.open) {
        try {
          dialogEl.showModal();
        } catch (_) {
          dialogEl.setAttribute("open", "");
        }
      }
    } else {
      dialogEl.setAttribute("open", "");
    }
  }

  _closeModalDialog(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.close === "function") {
      if (dialogEl.open) {
        try {
          dialogEl.close();
        } catch (_) {
          dialogEl.removeAttribute("open");
        }
      }
    } else {
      dialogEl.removeAttribute("open");
    }
  }

  _resetInfoPopoverState() {
    if (this._activeInfoAnchor) {
      this._activeInfoAnchor.setAttribute("aria-expanded", "false");
    }
    this._activeInfoTopic = null;
    this._activeInfoAnchor = null;
  }

  _closeInfoPopover() {
    this._resetInfoPopoverState();
    const dlg = this.shadowRoot?.querySelector('[data-role="info-popover"]');
    this._closeModalDialog(dlg);
  }

  _toggleInfoPopover(topic, anchorEl) {
    const dlg = this.shadowRoot?.querySelector('[data-role="info-popover"]');
    if (!dlg) return;
    if (dlg.open && this._activeInfoTopic === topic && this._activeInfoAnchor === anchorEl) {
      this._closeInfoPopover();
      return;
    }
    this._closePctEditor();
    this._closePresetModal();
    if (this._activeInfoAnchor) {
      this._activeInfoAnchor.setAttribute("aria-expanded", "false");
    }
    this._activeInfoTopic = topic;
    this._activeInfoAnchor = anchorEl || null;
    if (anchorEl) {
      anchorEl.setAttribute("aria-expanded", "true");
    }
    this._renderInfoPopoverContent(topic);
    this._openModalDialog(dlg);
  }

  _renderInfoPopoverContent(topic) {
    const titleEl = this.shadowRoot?.querySelector('[data-role="info-popover-title"]');
    const bodyEl = this.shadowRoot?.querySelector('[data-role="info-popover-body"]');
    if (!titleEl || !bodyEl) return;

    const st = this._station || DEFAULT_STATION_STATE;
    const tp = computeLiveTelemetryPreview(st);
    const items = [];
    const addItem = (heading, desc) => {
      const wrap = document.createElement("div");
      wrap.className = "popover-item";
      if (heading) {
        const h = document.createElement("span");
        h.className = "popover-item-title";
        h.textContent = heading;
        wrap.appendChild(h);
      }
      const p = document.createElement("span");
      p.textContent = desc;
      wrap.appendChild(p);
      items.push(wrap);
    };

    if (topic === "watchdog") {
      const modeName = st.watchdog_mode === "aggressive" ? "Aggressive" : "Strict";
      titleEl.textContent = `Stream Watchdog (${modeName})`;
      addItem(
        null,
        "Monitors active local LAN speaker streams and silently reconnects dropped Wi-Fi or Google Cast sessions (muting across receiver launch to defeat the Cast chime)."
      );
      addItem(
        "Strict (Voice-Stop Friendly)",
        "Recovers unexpected network/HTTP drops while letting 'Hey Google, stop' or physical speaker stop buttons end playback cleanly."
      );
      addItem(
        "Aggressive (Always Recover)",
        "Always restarts playback after any drop or external stop until explicitly stopped in Home Assistant."
      );
    } else if (topic === "warmth") {
      const alpha = Number(tp.effAlpha ?? st.noise_alpha ?? 1.43).toFixed(2);
      titleEl.textContent = `Masking Warmth & Noise Color (α ${alpha})`;
      addItem(
        null,
        "Tilts the 1/f^(α/2) spectral roll-off across Colored Noise and Box Fan airflow without changing overall RMS loudness."
      );
      addItem(
        "White (0–25%, α 0.0–0.5)",
        "Bright equal-energy-per-Hz hiss. Best for masking sharp high-pitched transients (voices, dishes, barking, tinnitus); often disliked by light or treble-sensitive sleepers who find bright static fatiguing."
      );
      addItem(
        "Pink (30–65%, α 0.7–1.4)",
        "Balanced equal-energy-per-octave waterfall spectrum. Smooths everyday room and street distractions without piercing treble—best starting point for most light-to-moderate sleepers."
      );
      addItem(
        "Brown / Deep (70–100%, α 1.5–2.2)",
        "Steep low-end cabin/surf roll-off with zero high-end hiss. Masks HVAC, traffic, and footsteps while calming racing or ADHD minds; can sound boomy on large subwoofers or subtle on tiny phone speakers."
      );
    } else if (topic === "fan_mix") {
      titleEl.textContent = `Colored Noise ↔ Box Fan Balance (${Math.round(Number(st.fan_mix) || 50)}%)`;
      addItem(
        null,
        "Equal-power crossfade between Colored Noise texture (0%) and mechanical Box Fan blade/motor harmonics (100%). Try 25–40% to tuck a subtle motor hum behind Pink or Brown noise."
      );
    } else if (topic === "nature") {
      titleEl.textContent = "Organic Nature & Progressive Weather Physics";
      addItem(
        null,
        "Higher % both shifts the equal-power Masking ↔ Nature balance toward Nature and deepens each generator's physical weather intensity (with sleep-safety filters that remove sharp startle transients):"
      );
      addItem(
        "Ocean (Gentle Swell → Rolling Surf → Heavy Breakers)",
        "Grows wave height, sub-bass swell, and foam wash while slowing wave cadence (~9s → ~13.5s) to pace calm sleep breathing—never fast choppy waves."
      );
      addItem(
        "Rain (Light Patter → Steady Rain → Driving Rain)",
        "Scales fine windowpane droplets (~18/s) into a dense driving downpour (~105/s) that excels at masking irregular room ticks and conversation."
      );
      addItem(
        "Thunder (Far Horizon → Rolling Storm → Overhead Roll)",
        "Brings low <350 Hz cloud rumbles closer and slightly more frequent with smooth >=850 ms swells—zero sharp lightning cracks that trigger sleep startle reflexes."
      );
      addItem(
        "Wind (Soft Breeze → Brisk Gusts → Heavy Gale)",
        "Builds deep buffeting air rush and warm <1.5 kHz howling gusts for a cozy winter-storm feel without shrill 3 kHz hurricane whistling."
      );
    } else if (topic === "freq") {
      titleEl.textContent = "Monaural Sleep Frequency (25% Safety Cap)";
      addItem(
        null,
        "Mono-safe amplitude-modulated harmonic tones hard-capped at 25% so pulses stay tucked softly beneath Masking & Nature. Kept single-select so competing beat rates never clash or cause ear fatigue."
      );
      addItem(
        "Theta (5.5 Hz) — Twilight / Wind-Down",
        "Drowsy REM-border pulse that helps quiet racing bedtime thoughts and ease sleep onset. Great for falling asleep or naps; ultra-light sleepers may notice 5.5 Hz flutter late at night."
      );
      addItem(
        "Delta (2.5 Hz) — Deep Overnight Sleep",
        "Slow, wide slow-wave (N3) rhythm geared toward staying asleep all night. Preferred by deep-sleep seekers; can feel sluggish while still wide awake reading."
      );
      addItem(
        "Warm Drone — Beat-Free Harmonic Anchor",
        "Continuous fifth chord (1x + 1.5x carrier) with zero rhythmic throbbing—ideal for pulse-sensitive sleepers who dislike pulsing beats."
      );
      addItem(
        "45m Auto-Ramp — Fall-Asleep & Fade",
        "15m Theta (5.5 Hz) → 20m glide to Delta (2.5 Hz) → 10m cosine fade to 0% silence while Masking & Nature continue all night."
      );
    } else if (topic === "telemetry") {
      const seedLabel = tp.seed ? `#${tp.seed}` : "Auto";
      titleEl.textContent = `Nightly Telemetry Drift (${Math.round(tp.driftPct)}% · Seed ${seedLabel})`;
      addItem(
        "Additive Nightly Micro-Nudges (Presets Stay Untouched)",
        "Telemetry Drift never moves your saved base sliders—it applies subtle nightly offsets ON TOP of your presets (shown in the Amber pills next to each section's base % and the 4·Telemetry Amber waveform)."
      );

      const ts = st.telemetry_summary || {};
      const sensorParts = [];
      if (ts.weather_condition) sensorParts.push(`Weather: ${ts.weather_condition}`);
      if (typeof ts.temp_delta_c === "number") {
        sensorParts.push(`Indoor-Outdoor Δ: ${ts.temp_delta_c >= 0 ? "+" : ""}${ts.temp_delta_c}°C`);
      } else if (typeof ts.outdoor_temp_c === "number") {
        sensorParts.push(`Outdoor: ${ts.outdoor_temp_c}°C`);
      }
      if (typeof ts.activity_score === "number") {
        sensorParts.push(`24h Activity: ${Math.round(ts.activity_score * 100)}%`);
      }
      addItem(
        "Tonight's Inputs",
        sensorParts.length > 0
          ? `${sensorParts.join(" · ")} + calendar date seed ${seedLabel}.`
          : `Calendar date seed ${seedLabel} micro-drift (optional weather/temp/activity sensors can be linked in Integration Options).`
      );

      if (tp.driftPct <= 0) {
        addItem(
          "Tonight's Effective Nudges",
          "None (0% Drift) — Playing 100% exact manual slider settings with zero nightly variation."
        );
      } else {
        const wSign = tp.warmthDelta >= 0 ? "+" : "";
        const nSign = tp.natureDelta >= 0 ? "+" : "";
        const cSign = tp.carrierHzDelta >= 0 ? "+" : "";
        addItem(
          "Tonight's Effective Nudges",
          `Masking Warmth: ${Math.round(tp.baseWarmth)}% → ${Math.round(tp.effWarmth)}% (${wSign}${tp.warmthDelta.toFixed(1)}%) · Nature: ${Math.round(tp.baseNatureMix)}% → ${Math.round(tp.effNatureMix)}% (${nSign}${tp.natureDelta.toFixed(1)}%) · Carrier Tone: ${cSign}${tp.carrierHzDelta.toFixed(1)} Hz (${tp.effCarrierHz.toFixed(0)} Hz, level cap untouched).`
        );
      }
    }

    bodyEl.replaceChildren(...items);
  }

  _closePctEditor() {
    this._pctEditSpec = null;
    const dlg = this.shadowRoot?.querySelector('[data-role="pct-edit-popover"]');
    this._closeModalDialog(dlg);
  }

  _openPctEditor(spec) {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    this._closeInfoPopover();
    this._closePresetModal();
    this._pctEditSpec = spec;
    const dlg = this.shadowRoot?.querySelector('[data-role="pct-edit-popover"]');
    const titleEl = this.shadowRoot?.querySelector('[data-role="pct-edit-title"]');
    const inputEl = this.shadowRoot?.querySelector('[data-role="pct-edit-input"]');
    if (!dlg || !titleEl || !inputEl) return;

    titleEl.textContent = spec.title;
    inputEl.min = String(spec.min);
    inputEl.max = String(spec.max);
    inputEl.step = String(spec.step);
    inputEl.value = String(spec.current);

    this._openModalDialog(dlg);
    window.requestAnimationFrame(() => {
      try {
        inputEl.focus();
        inputEl.select();
      } catch (_) {}
    });
  }

  _commitPctEditor() {
    const spec = this._pctEditSpec;
    const inputEl = this.shadowRoot?.querySelector('[data-role="pct-edit-input"]');
    if (!spec || !inputEl) return;

    const raw = Number(inputEl.value);
    if (!Number.isFinite(raw)) {
      this._haptic("failure");
      return;
    }

    const hitCap = spec.warnAbove !== undefined && raw > spec.warnAbove;
    const clamped = clampNum(raw, spec.min, spec.max);
    const rounded =
      spec.step < 1 ? Math.round(clamped * 2) / 2 : Math.round(clamped);

    if (hitCap) {
      this._haptic("warning");
      this._setNotice("Clamped to 25% monaural sleep safety ceiling.", "warning", false);
    } else {
      this._haptic("light");
    }

    if (typeof spec.onSave === "function") {
      spec.onSave(rounded);
    }
    this._closePctEditor();
  }

  _setPresetModalError(message = "") {
    const errEl = this.shadowRoot?.querySelector('[data-role="preset-modal-error"]');
    if (!errEl) return;
    const text = String(message || "").trim();
    errEl.textContent = text;
    errEl.hidden = !text;
  }

  _closePresetModal() {
    this._presetModalMode = null;
    this._presetModalTargetId = null;
    this._setPresetModalError("");
    const dlg = this.shadowRoot?.querySelector('[data-role="preset-form-modal"]');
    this._closeModalDialog(dlg);
  }

  _openPresetModal(mode = "create") {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setNotice("Station controls are locked to Home Assistant Administrators.", "warning");
      return;
    }
    if (this._presetActionPending) return;

    const active = this._getActivePresetObject();
    if (mode === "rename" && (!active || active.builtin || active.id === DEFAULT_PRESET_ID)) {
      this._haptic("warning");
      this._setNotice("The Default preset cannot be renamed.", "warning", false);
      return;
    }

    this._closeInfoPopover();
    this._closePctEditor();

    const dlg = this.shadowRoot?.querySelector('[data-role="preset-form-modal"]');
    const titleEl = this.shadowRoot?.querySelector('[data-role="preset-modal-title"]');
    const inputEl = this.shadowRoot?.querySelector('[data-role="preset-name-input"]');
    const summaryEl = this.shadowRoot?.querySelector('[data-role="preset-modal-summary"]');
    const saveBtn = this.shadowRoot?.querySelector('[data-role="preset-modal-save"]');
    if (!dlg || !titleEl || !inputEl || !summaryEl) return;

    this._presetModalMode = mode;
    this._presetModalTargetId = mode === "rename" ? active.id : null;
    this._setPresetModalError("");

    if (mode === "rename") {
      titleEl.textContent = "Rename Preset";
      inputEl.value = active.name;
      summaryEl.textContent = `Saved mix: ${summarizePresetMixer(active.settings)}`;
      if (saveBtn) {
        saveBtn.title = "Save Preset Name";
        saveBtn.setAttribute("aria-label", "Save Preset Name");
      }
    } else {
      titleEl.textContent = "Save Preset";
      inputEl.value = "";
      summaryEl.textContent = `Current 4-section mix: ${summarizePresetMixer(this._station)}`;
      if (saveBtn) {
        saveBtn.title = "Save Preset";
        saveBtn.setAttribute("aria-label", "Save Preset");
      }
    }

    this._openModalDialog(dlg);
    window.requestAnimationFrame(() => {
      try {
        inputEl.focus();
        inputEl.select();
      } catch (_) {}
    });
  }

  async _submitPresetModal() {
    if (this._isControlLockedForCaller()) {
      this._haptic("failure");
      this._setPresetModalError("Station controls are locked to Home Assistant Administrators.");
      return;
    }
    if (this._presetActionPending) return;

    const mode = this._presetModalMode || "create";
    const targetId = this._presetModalTargetId;
    const inputEl = this.shadowRoot?.querySelector('[data-role="preset-name-input"]');
    const cleanName = String(inputEl?.value ?? "")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleanName) {
      this._haptic("failure");
      this._setPresetModalError("Enter a preset name.");
      inputEl?.focus();
      return;
    }
    if (cleanName.length > 48) {
      this._haptic("failure");
      this._setPresetModalError("Preset name must be 48 characters or fewer.");
      inputEl?.focus();
      return;
    }
    if (cleanName.toLowerCase() === DEFAULT_PRESET_NAME.toLowerCase()) {
      this._haptic("failure");
      this._setPresetModalError('"Default" is reserved for the built-in preset.');
      inputEl?.focus();
      return;
    }

    const presets = normalizePresetsList(this._station?.presets);
    const duplicate = presets.find(
      (p) =>
        p.name.toLowerCase() === cleanName.toLowerCase() &&
        (mode !== "rename" || p.id !== targetId)
    );
    if (duplicate) {
      this._haptic("failure");
      this._setPresetModalError(`A preset named "${duplicate.name}" already exists.`);
      inputEl?.focus();
      return;
    }
    if (presets.length >= 64 && mode === "create") {
      this._haptic("failure");
      this._setPresetModalError("Maximum of 64 presets reached — delete an unused preset first.");
      return;
    }

    this._haptic("light");
    this._setPresetModalError("");

    if (mode === "create" && this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
      this._mixerDebounceTimer = null;
    }
    const snapshot = extractPresetMixerSettings(this._station);
    if (mode === "create") {
      this._pendingMixerPatch = {};
    }

    this._presetActionPending = true;
    this._syncControlsFromStation();

    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        if (this._lastSyncedServicePresetsSig === undefined) {
          this._syncHaServiceDescriptionsForPresets(presets);
        }
        const res = await this._hass.callWS({
          type: `${INTEGRATION_DOMAIN}/mutate`,
          action: mode === "rename" ? "rename_preset" : "save_preset",
          payload:
            mode === "rename"
              ? { preset_id: targetId, name: cleanName }
              : { name: cleanName, settings: snapshot },
          op_id: `${CARD_PREFIX}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        });
        if (res?.state) {
          this._applyBackendPayload(res.state);
        } else {
          this._syncHaServiceDescriptionsForPresets(this._station?.presets, true);
        }
      } else if (mode === "rename") {
        this._station.presets = presets.map((p) =>
          p.id === targetId ? { ...p, name: cleanName, updated_at: Date.now() } : p
        );
        this._recomputeStationPresetState(this._station);
      } else {
        const newId = `preset_${Math.random().toString(36).slice(2, 10)}`;
        const entry = {
          id: newId,
          name: cleanName,
          builtin: false,
          updated_at: Date.now(),
          settings: snapshot,
        };
        this._station.presets = [...presets, entry];
        this._station.active_preset_id = newId;
        this._station.active_preset_name = cleanName;
        this._station.active_preset_modified = false;
      }

      this._closePresetModal();
      this._setNotice(
        mode === "rename"
          ? `Renamed preset to "${cleanName}".`
          : `Saved preset "${cleanName}".`,
        "success",
        false
      );
    } catch (err) {
      this._haptic("failure");
      this._setPresetModalError(err?.message || "Unable to save preset.");
    } finally {
      this._presetActionPending = false;
      this._syncControlsFromStation();
    }
  }

  _bindSelectInteractionGuard(selectEl, onFlush) {
    if (!selectEl || selectEl._guardBound) return;
    selectEl._guardBound = true;
    selectEl._isInteracting = false;
    selectEl._blurTimer = null;

    const markActive = () => {
      if (selectEl._blurTimer) {
        clearTimeout(selectEl._blurTimer);
        selectEl._blurTimer = null;
      }
      selectEl._isInteracting = true;
    };

    const scheduleRelease = () => {
      if (selectEl._blurTimer) {
        clearTimeout(selectEl._blurTimer);
      }
      selectEl._blurTimer = setTimeout(() => {
        selectEl._blurTimer = null;
        const stillFocused =
          (typeof selectEl.matches === "function" && selectEl.matches(":focus-within")) ||
          this.shadowRoot?.activeElement === selectEl;
        if (!stillFocused) {
          selectEl._isInteracting = false;
          if (selectEl._pendingOptionSync && this._domBuilt && this.isConnected) {
            selectEl._pendingOptionSync = false;
            if (typeof onFlush === "function") {
              onFlush();
            }
          }
        }
      }, 260);
    };

    selectEl.addEventListener("pointerdown", markActive, { passive: true });
    selectEl.addEventListener("touchstart", markActive, { passive: true });
    selectEl.addEventListener("focusin", markActive);
    selectEl.addEventListener("focusout", scheduleRelease);
  }

  _isSelectBusy(selectEl) {
    if (!selectEl) return false;
    if (selectEl._isInteracting) return true;
    if (typeof selectEl.matches === "function" && selectEl.matches(":focus-within")) {
      return true;
    }
    return this.shadowRoot?.activeElement === selectEl;
  }

  _bindInteractiveEvents() {
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const closeBtn = this.shadowRoot.querySelector('[data-role="settings-close"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');
    const infoPopover = this.shadowRoot.querySelector('[data-role="info-popover"]');
    const infoCloseBtn = this.shadowRoot.querySelector('[data-role="info-popover-close"]');
    const pctPopover = this.shadowRoot.querySelector('[data-role="pct-edit-popover"]');
    const pctForm = this.shadowRoot.querySelector('[data-role="pct-edit-form"]');
    const pctCloseBtn = this.shadowRoot.querySelector('[data-role="pct-edit-close"]');
    const presetModal = this.shadowRoot.querySelector('[data-role="preset-form-modal"]');
    const presetForm = this.shadowRoot.querySelector('[data-role="preset-modal-form"]');
    const presetCloseBtn = this.shadowRoot.querySelector('[data-role="preset-modal-close"]');
    const presetNameInput = this.shadowRoot.querySelector('[data-role="preset-name-input"]');

    gearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (gearBtn.hidden) return;
      this._closeInfoPopover();
      this._closePctEditor();
      this._closePresetModal();
      this._toggleDrawer(!this._drawerOpen);
    });
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
    });
    backdrop.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
    });

    const bindDialogBackdropAndState = (dialogEl, onClosed) => {
      if (!dialogEl) return;
      dialogEl.addEventListener("click", (ev) => {
        if (ev.target === dialogEl) {
          this._closeModalDialog(dialogEl);
        }
      });
      dialogEl.addEventListener("close", () => {
        if (typeof onClosed === "function") {
          onClosed();
        }
      });
    };

    bindDialogBackdropAndState(infoPopover, () => {
      this._resetInfoPopoverState();
    });
    bindDialogBackdropAndState(pctPopover, () => {
      this._pctEditSpec = null;
    });
    bindDialogBackdropAndState(presetModal, () => {
      this._presetModalMode = null;
      this._presetModalTargetId = null;
      this._setPresetModalError("");
    });

    const bindInfoTrigger = (role, topic) => {
      const btn = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (!btn) return;
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this._toggleInfoPopover(topic, btn);
      });
    };

    bindInfoTrigger("watchdog-pill", "watchdog");
    bindInfoTrigger("alpha-pill", "warmth");
    bindInfoTrigger("fan-mix-info-pill", "fan_mix");
    bindInfoTrigger("freq-info-pill", "freq");
    bindInfoTrigger("drift-info-pill", "telemetry");
    bindInfoTrigger("warmth-nudge-pill", "telemetry");
    bindInfoTrigger("nature-nudge-pill", "telemetry");
    bindInfoTrigger("freq-nudge-pill", "telemetry");

    infoCloseBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._closeInfoPopover();
    });

    pctForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this._commitPctEditor();
    });
    pctCloseBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._closePctEditor();
    });

    presetForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this._submitPresetModal();
    });
    presetCloseBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._closePresetModal();
    });
    presetNameInput.addEventListener("input", () => {
      if (!this.shadowRoot.querySelector('[data-role="preset-modal-error"]')?.hidden) {
        this._setPresetModalError("");
      }
    });

    // Preset selector & action toolbar
    const presetSelect = this.shadowRoot.querySelector('[data-role="preset-select"]');
    this._bindSelectInteractionGuard(presetSelect, () => {
      this._syncPresetControls(
        this._station || DEFAULT_STATION_STATE,
        this._isControlLockedForCaller()
      );
    });
    presetSelect.addEventListener("change", () => {
      this._haptic("selection");
      this._handlePresetSelectChange(presetSelect.value);
    });

    this.shadowRoot
      .querySelector('[data-role="preset-overwrite-btn"]')
      .addEventListener("click", () => {
        this._handleOverwriteCurrentPreset();
      });
    this.shadowRoot
      .querySelector('[data-role="preset-new-btn"]')
      .addEventListener("click", () => {
        this._openPresetModal("create");
      });
    this.shadowRoot
      .querySelector('[data-role="preset-rename-btn"]')
      .addEventListener("click", () => {
        this._openPresetModal("rename");
      });
    this.shadowRoot
      .querySelector('[data-role="preset-delete-btn"]')
      .addEventListener("click", () => {
        this._handleDeleteCurrentPreset();
      });

    // Clickable section-header % pills
    const warmthBadge = this.shadowRoot.querySelector('[data-role="warmth-badge"]');
    warmthBadge.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._openPctEditor({
        title: "Masking Warmth (0–100%)",
        min: 0,
        max: 100,
        step: 1,
        current: Math.round(Number(this._station?.warmth) || 0),
        onSave: (val) => {
          this._triggerLayerHighlight(1);
          const patch = { warmth: val };
          if (this._station?.base_type === "none" && val > 0) {
            patch.base_type = this._lastNonZeroBaseType || "colored_noise";
          }
          this._queueMixerPatch(patch);
        },
      });
    });

    const fanMixPctBtn = this.shadowRoot.querySelector('[data-role="fan-mix-pct-pill"]');
    fanMixPctBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._openPctEditor({
        title: "Fan Mix Balance (0–100%)",
        min: 0,
        max: 100,
        step: 1,
        current: Math.round(Number(this._station?.fan_mix) ?? 50),
        onSave: (val) => {
          this._triggerLayerHighlight(1);
          this._queueMixerPatch({ fan_mix: val });
        },
      });
    });

    const natureBadge = this.shadowRoot.querySelector('[data-role="nature-badge"]');
    natureBadge.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const activeLayers = getActiveNatureLayers(this._station);
      const levels = getNormalizedNatureLevels(this._station);
      const curPct =
        activeLayers.length > 0
          ? Math.round(Math.max(...activeLayers.map((k) => levels[k] || 0)))
          : 0;
      this._openPctEditor({
        title:
          activeLayers.length > 1
            ? "Master Organic Nature Blend (0–100%)"
            : "Organic Nature Mix & Intensity (0–100%)",
        min: 0,
        max: 100,
        step: 1,
        current: curPct,
        onSave: (val) => {
          this._triggerLayerHighlight(2);
          const nextLevels = { ...levels };
          let nextLayers = [...activeLayers];
          if (nextLayers.length === 0 && val > 0) {
            const fallback = this._lastActiveNatureSource || "ocean";
            nextLayers = [fallback];
            nextLevels[fallback] = val;
          } else if (nextLayers.length === 1) {
            nextLevels[nextLayers[0]] = val;
          } else if (nextLayers.length > 1) {
            const curMax = Math.max(...nextLayers.map((k) => nextLevels[k] || 0));
            for (const k of nextLayers) {
              nextLevels[k] =
                curMax > 0.5
                  ? Math.round(clampNum((nextLevels[k] * val) / curMax, 0, 100))
                  : val;
            }
          }
          this._queueMixerPatch({
            nature_layer: nextLayers[0] || "none",
            nature_layers: nextLayers,
            nature_levels: nextLevels,
            nature_mix: val,
          });
        },
      });
    });

    const freqBadge = this.shadowRoot.querySelector('[data-role="freq-badge"]');
    freqBadge.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const isOff = this._station?.sleep_frequency === "off";
      const curLvl = isOff ? 0 : Number(this._station?.frequency_level) || 0;
      this._openPctEditor({
        title: "Monaural Frequency Level (0–25% Cap)",
        min: 0,
        max: 25,
        step: 0.5,
        warnAbove: 25,
        current: Number(curLvl.toFixed(1)),
        onSave: (val) => {
          this._triggerLayerHighlight(3);
          const patch = { frequency_level: val };
          if (this._station?.sleep_frequency === "off" && val > 0) {
            patch.sleep_frequency = this._lastNonZeroFreqMode || "theta";
          }
          this._queueMixerPatch(patch);
        },
      });
    });

    const driftBadge = this.shadowRoot.querySelector('[data-role="drift-badge"]');
    driftBadge.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._openPctEditor({
        title: "Telemetry Drift (0–100%)",
        min: 0,
        max: 100,
        step: 1,
        current: Math.round(Number(this._station?.telemetry_drift) || 0),
        onSave: (val) => {
          this._triggerLayerHighlight(4);
          this._queueMixerPatch({ telemetry_drift: val });
        },
      });
    });

    this.shadowRoot.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && this._drawerOpen) {
        const hasOpenDialog = Boolean(this.shadowRoot.querySelector("dialog[open]"));
        if (!hasOpenDialog) {
          ev.stopPropagation();
          this._toggleDrawer(false);
        }
      }
    });

    const bindRange = (role, paramKey, layerIdx, capWarnAt = null, onExtra = null) => {
      const slider = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (!slider) return;
      slider.addEventListener("input", () => {
        const val = Number(slider.value);
        if (String(val) !== slider.dataset.lastStep) {
          slider.dataset.lastStep = String(val);
          if (capWarnAt !== null && val >= capWarnAt) {
            this._haptic("warning");
          } else {
            this._haptic("selection");
          }
        }
        this._triggerLayerHighlight(layerIdx);
        const patch = { [paramKey]: val };
        if (typeof onExtra === "function") {
          onExtra(val, patch);
        }
        this._queueMixerPatch(patch);
      });
    };

    bindRange("warmth-slider", "warmth", 1);
    bindRange("fan-mix-slider", "fan_mix", 1);
    bindRange("freq-slider", "frequency_level", 3, 25, (val, patch) => {
      if (this._station?.sleep_frequency === "off" && val > 0) {
        patch.sleep_frequency = this._lastNonZeroFreqMode || "theta";
      }
    });
    bindRange("drift-slider", "telemetry_drift", 4);

    const speakerSelect = this.shadowRoot.querySelector('[data-role="speaker-select"]');
    this._bindSelectInteractionGuard(speakerSelect, () => {
      this._syncSpeakerSelectOptions();
    });
    speakerSelect.addEventListener("change", () => {
      this._haptic("selection");
      this._userPickedSpeaker = true;
      this._selectedSpeaker = speakerSelect.value;
    });

    const durationSelect = this.shadowRoot.querySelector('[data-role="duration-select"]');
    durationSelect.addEventListener("change", () => {
      this._haptic("selection");
      this._selectedDuration = durationSelect.value;
    });

    this.shadowRoot.querySelector('[data-role="reroll-btn"]').addEventListener("click", () => {
      this._invokeAction("reroll_seed", {}, "reroll");
    });

    this.shadowRoot.querySelector('[data-role="preview-btn"]').addEventListener("click", () => {
      this._toggleBrowserPreview();
    });

    const startTargetStream = (actionName, hapticKey) => {
      const target = this._selectedSpeaker || this._config.default_speaker || "";
      if (!target) {
        this._haptic("warning");
        this._setNotice("Select a target media_player speaker first.", "warning");
        return;
      }
      const dur = Number(this._selectedDuration) || 0;
      this._invokeAction(
        actionName,
        {
          entity_ids: [target],
          duration_minutes: dur,
        },
        hapticKey
      );
    };

    this.shadowRoot.querySelector('[data-role="start-btn"]').addEventListener("click", () => {
      startTargetStream("start_speakers", "start");
    });

    this.shadowRoot.querySelector('[data-role="random-btn"]').addEventListener("click", () => {
      startTargetStream("random_speakers", "random");
    });

    this.shadowRoot.querySelector('[data-role="stop-all-btn"]').addEventListener("click", () => {
      this._invokeAction("stop_speakers", { fade_out_seconds: 5 });
    });

    const exportBitrateSelect = this.shadowRoot.querySelector(
      '[data-role="export-bitrate-select"]'
    );
    if (exportBitrateSelect) {
      exportBitrateSelect.addEventListener("change", () => {
        this._haptic("selection");
        this._userPickedExportBitrate = true;
        this._selectedExportBitrate = exportBitrateSelect.value || "128";
      });
    }

    const exportGenBtn = this.shadowRoot.querySelector('[data-role="export-generate-btn"]');
    if (exportGenBtn) {
      exportGenBtn.addEventListener("click", () => {
        this._handleGenerateOfflineExport();
      });
    }

    const exportDownloadBtn = this.shadowRoot.querySelector('[data-role="export-download-btn"]');
    if (exportDownloadBtn) {
      exportDownloadBtn.addEventListener("click", () => {
        this._handleDownloadOfflineExport();
      });
    }

    const exportDeleteBtn = this.shadowRoot.querySelector('[data-role="export-delete-btn"]');
    if (exportDeleteBtn) {
      exportDeleteBtn.addEventListener("click", () => {
        this._handleDeleteOfflineExport();
      });
    }

    const cleanupDeleteBtn = this.shadowRoot.querySelector('[data-role="export-cleanup-delete"]');
    if (cleanupDeleteBtn) {
      cleanupDeleteBtn.addEventListener("click", () => {
        this._handleDeleteOfflineExport();
      });
    }

    const cleanupKeepBtn = this.shadowRoot.querySelector('[data-role="export-cleanup-keep"]');
    if (cleanupKeepBtn) {
      cleanupKeepBtn.addEventListener("click", () => {
        this._showPostDownloadCleanup = false;
        this._syncOfflineExportUi();
      });
    }
  }

  _syncDynamicNatureSliders(activeLayers, levels, locked) {
    const wrap = this.shadowRoot?.querySelector('[data-role="nature-sliders-wrap"]');
    if (!wrap) return;

    const multi = activeLayers.length > 1;
    const rowSchemaKey =
      activeLayers.length === 0
        ? "none"
        : `${multi ? "multi" : "single"}:${activeLayers.join(",")}`;

    if (this._renderedNatureRowKey !== rowSchemaKey) {
      this._renderedNatureRowKey = rowSchemaKey;
      const rows = [];

      if (activeLayers.length === 0) {
        const row = document.createElement("div");
        row.className = "slider-row";
        row.dataset.muted = "true";

        const lbl = document.createElement("span");
        lbl.className = "slider-label";
        lbl.textContent = "Nature Mix";

        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = "0";
        slider.max = "100";
        slider.step = "1";
        slider.value = "0";
        slider.disabled = true;
        slider.setAttribute("aria-label", "Organic Nature Mix (Muted)");

        const infoBtn = document.createElement("button");
        infoBtn.type = "button";
        infoBtn.className = "info-pill";
        infoBtn.dataset.haptic = "light";
        infoBtn.setAttribute("aria-expanded", "false");
        infoBtn.title = "Organic Nature is set to None — Click to view progressive weather guide";
        infoBtn.setAttribute("aria-label", "Organic Nature Weather Intensity Guide");
        const txt = document.createElement("span");
        txt.textContent = "Muted";
        const icon = document.createElement("ha-icon");
        icon.className = "tip-hint-icon";
        icon.setAttribute("icon", "mdi:information-outline");
        icon.setAttribute("aria-hidden", "true");
        infoBtn.append(txt, icon);
        infoBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this._toggleInfoPopover("nature", infoBtn);
        });

        row.append(lbl, slider, infoBtn);
        rows.push(row);
      } else {
        for (const src of activeLayers) {
          const choice = NATURE_LAYER_CHOICES.find((c) => c.value === src);
          const labelName = choice ? choice.label : src;
          const row = document.createElement("div");
          row.className = "slider-row";
          row.dataset.natureSource = src;

          const labelCluster = document.createElement("span");
          labelCluster.className = "slider-label-cluster";
          const lbl = document.createElement("label");
          lbl.className = "slider-label";
          lbl.setAttribute("for", `an-nature-${src}`);
          lbl.textContent = labelName;
          labelCluster.appendChild(lbl);

          if (multi) {
            const pctBtn = document.createElement("button");
            pctBtn.type = "button";
            pctBtn.className = "metric-pill editable-pct-pill";
            pctBtn.dataset.naturePctFor = src;
            pctBtn.dataset.haptic = "light";
            pctBtn.title = `Click to enter exact ${labelName} %`;
            pctBtn.setAttribute("aria-label", `Edit ${labelName} percentage`);
            pctBtn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              const curLevels = getNormalizedNatureLevels(this._station);
              this._openPctEditor(
                {
                  title: `${labelName} Mix & Intensity (0–100%)`,
                  min: 0,
                  max: 100,
                  step: 1,
                  current: Math.round(curLevels[src] ?? 35),
                  onSave: (val) => {
                    this._triggerLayerHighlight(2);
                    const nextLevels = {
                      ...getNormalizedNatureLevels(this._station),
                      [src]: val,
                    };
                    const curActive = getActiveNatureLayers(this._station);
                    const maxMix =
                      curActive.length > 0
                        ? Math.max(...curActive.map((k) => nextLevels[k] || 0))
                        : val;
                    this._queueMixerPatch({
                      nature_levels: nextLevels,
                      nature_mix: maxMix,
                    });
                  },
                },
                pctBtn
              );
            });
            labelCluster.appendChild(pctBtn);
          }

          const slider = document.createElement("input");
          slider.id = `an-nature-${src}`;
          slider.type = "range";
          slider.min = "0";
          slider.max = "100";
          slider.step = "1";
          slider.dataset.natureSliderFor = src;
          slider.setAttribute("aria-label", `${labelName} Mix and Weather Intensity`);
          slider.addEventListener("input", () => {
            const val = Number(slider.value);
            if (String(val) !== slider.dataset.lastStep) {
              slider.dataset.lastStep = String(val);
              this._haptic("selection");
            }
            this._triggerLayerHighlight(2);
            const nextLevels = {
              ...getNormalizedNatureLevels(this._station),
              [src]: val,
            };
            const curActive = getActiveNatureLayers(this._station);
            const maxMix =
              curActive.length > 0
                ? Math.max(...curActive.map((k) => nextLevels[k] || 0))
                : val;
            this._queueMixerPatch({
              nature_levels: nextLevels,
              nature_mix: maxMix,
            });
          });

          const infoBtn = document.createElement("button");
          infoBtn.type = "button";
          infoBtn.className = "info-pill";
          infoBtn.dataset.natureInfoFor = src;
          infoBtn.dataset.haptic = "light";
          infoBtn.setAttribute("aria-expanded", "false");
          const txt = document.createElement("span");
          txt.dataset.natureTierFor = src;
          const icon = document.createElement("ha-icon");
          icon.className = "tip-hint-icon";
          icon.setAttribute("icon", "mdi:information-outline");
          icon.setAttribute("aria-hidden", "true");
          infoBtn.append(txt, icon);
          infoBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this._toggleInfoPopover("nature", infoBtn);
          });

          row.append(labelCluster, slider, infoBtn);
          rows.push(row);
        }
      }

      wrap.replaceChildren(...rows);
    }

    // Update live values in place without stealing active slider pointer/focus
    for (const src of activeLayers) {
      const pct = Math.round(clampNum(levels[src] ?? 35, 0, 100));
      const tier = describeNatureTier(src, pct);
      const choice = NATURE_LAYER_CHOICES.find((c) => c.value === src);
      const labelName = choice ? choice.label : src;

      const row = wrap.querySelector(`[data-nature-source="${src}"]`);
      if (row) {
        row.dataset.muted = String(pct <= 0);
      }
      const slider = wrap.querySelector(`[data-nature-slider-for="${src}"]`);
      if (slider) {
        slider.disabled = locked;
        if (this.shadowRoot.activeElement !== slider) {
          slider.value = String(pct);
        }
      }
      const pctBtn = wrap.querySelector(`[data-nature-pct-for="${src}"]`);
      if (pctBtn) {
        pctBtn.textContent = `${pct}%`;
        pctBtn.disabled = locked;
      }
      const tierSpan = wrap.querySelector(`[data-nature-tier-for="${src}"]`);
      if (tierSpan) {
        tierSpan.textContent = tier;
      }
      const infoBtn = wrap.querySelector(`[data-nature-info-for="${src}"]`);
      if (infoBtn) {
        const summary = `${labelName} Intensity: ${tier} (${pct}%) — Click for progressive weather & sleeper fit guide`;
        infoBtn.title = summary;
        infoBtn.setAttribute("aria-label", summary);
      }
    }
  }

  _syncSpeakerSelectOptions() {
    if (!this._domBuilt) return;
    const select = this.shadowRoot.querySelector('[data-role="speaker-select"]');
    if (!select) return;

    const states = this._hass?.states || {};
    const speakerIds = Object.keys(states)
      .filter((eid) => eid.startsWith("media_player."))
      .sort();
    const configuredDefault = String(this._config?.default_speaker || "").trim();

    let preferred = "";
    if (this._userPickedSpeaker && this._selectedSpeaker && states[this._selectedSpeaker]) {
      preferred = this._selectedSpeaker;
    } else if (configuredDefault && states[configuredDefault]) {
      preferred = configuredDefault;
    } else if (configuredDefault && speakerIds.length === 0) {
      preferred = configuredDefault;
    } else if (!configuredDefault && this._selectedSpeaker && states[this._selectedSpeaker]) {
      preferred = this._selectedSpeaker;
    } else {
      preferred = speakerIds[0] || "";
    }
    this._selectedSpeaker = preferred;

    const options = [];
    if (speakerIds.length === 0) {
      const emptyOpt = document.createElement("option");
      emptyOpt.value = configuredDefault || "";
      emptyOpt.textContent = configuredDefault || "No media_player detected";
      options.push(emptyOpt);
    } else {
      for (const eid of speakerIds) {
        const st = states[eid];
        const opt = document.createElement("option");
        opt.value = eid;
        const name = formatHaEntityName(this._hass, st, eid);
        const stLabel = formatHaEntityState(this._hass, st);
        opt.textContent = `${name} (${stLabel})`;
        options.push(opt);
      }
    }

    if (this._isSelectBusy(select)) {
      select._pendingOptionSync = true;
      return;
    }
    select.replaceChildren(...options);
    select.value = preferred;
  }

  _syncPresetControls(st, locked) {
    if (!this._domBuilt) return;
    const presetSelect = this.shadowRoot.querySelector('[data-role="preset-select"]');
    const overwriteBtn = this.shadowRoot.querySelector('[data-role="preset-overwrite-btn"]');
    const newBtn = this.shadowRoot.querySelector('[data-role="preset-new-btn"]');
    const renameBtn = this.shadowRoot.querySelector('[data-role="preset-rename-btn"]');
    const deleteBtn = this.shadowRoot.querySelector('[data-role="preset-delete-btn"]');
    if (!presetSelect) return;

    const presets = normalizePresetsList(st?.presets);
    const active = presets.find((p) => p.id === st?.active_preset_id) || presets[0];
    const isCustom = Boolean(active && !active.builtin && active.id !== DEFAULT_PRESET_ID);
    const isModified = Boolean(st?.active_preset_modified && !st?.random_override_active);

    const optionsSig = presets
      .map((p) => `${p.id}:${p.id === active.id && isModified ? 1 : 0}:${p.name}`)
      .join("|");

    if (this._lastPresetOptionsSig !== optionsSig) {
      if (this._isSelectBusy(presetSelect)) {
        presetSelect._pendingOptionSync = true;
      } else {
        const optionNodes = presets.map((p) => {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent =
            p.id === active.id && isModified ? `${p.name} · Edited` : p.name;
          return opt;
        });
        presetSelect.replaceChildren(...optionNodes);
        this._lastPresetOptionsSig = optionsSig;
        presetSelect.value = active.id;
      }
    } else if (!this._isSelectBusy(presetSelect) && presetSelect.value !== active.id) {
      presetSelect.value = active.id;
    }

    const busyOrLocked = Boolean(locked || this._presetActionPending);
    presetSelect.disabled = busyOrLocked;

    if (overwriteBtn) {
      const canOverwrite = !busyOrLocked && isCustom && isModified;
      overwriteBtn.disabled = !canOverwrite;
      overwriteBtn.dataset.accent = isCustom && isModified ? "true" : "false";
      const overwriteLabel = !isCustom
        ? "Default Preset is Read-Only (Save as New Preset)"
        : isModified
          ? `Save Changes to "${active.name}"`
          : `"${active.name}" Has No Unsaved Changes`;
      overwriteBtn.title = overwriteLabel;
      overwriteBtn.setAttribute("aria-label", overwriteLabel);
    }

    if (newBtn) {
      newBtn.disabled = busyOrLocked;
      newBtn.dataset.accent = !isCustom && isModified ? "true" : "false";
      newBtn.title = "Save Current Mix as New Preset";
      newBtn.setAttribute("aria-label", "Save Current Mix as New Preset");
    }

    if (renameBtn) {
      renameBtn.disabled = busyOrLocked || !isCustom;
      const renameLabel = isCustom
        ? `Rename Preset "${active.name}"`
        : "Default Preset Cannot Be Renamed";
      renameBtn.title = renameLabel;
      renameBtn.setAttribute("aria-label", renameLabel);
    }

    if (deleteBtn) {
      deleteBtn.disabled = busyOrLocked || !isCustom;
      const deleteLabel = isCustom
        ? `Delete Preset "${active.name}"`
        : "Default Preset Cannot Be Deleted";
      deleteBtn.title = deleteLabel;
      deleteBtn.setAttribute("aria-label", deleteLabel);
    }
  }

  _syncControlsFromStation() {
    if (!this._domBuilt) return;
    const st = this._station || DEFAULT_STATION_STATE;
    const locked = this._isControlLockedForCaller();
    const allowBlend = Boolean(this._config?.allow_layer_blending);
    const activeNature = getActiveNatureLayers(st);
    const natureLevels = getNormalizedNatureLevels(st);
    const tp = computeLiveTelemetryPreview(st);

    this._syncPresetControls(st, locked);

    // 1. Header DSP Status Pill
    const statusPill = this.shadowRoot.querySelector('[data-role="status-pill"]');
    const statusLabel = this.shadowRoot.querySelector('[data-role="status-label"]');
    if (statusPill && statusLabel) {
      if (st.is_broadcasting && st.lifeboat_active) {
        statusPill.dataset.status = "lifeboat";
        statusLabel.textContent = "Lifeboat Loop Active";
      } else if (st.is_broadcasting) {
        statusPill.dataset.status = "broadcasting";
        const modeTag = st.random_override_active ? "Random · " : "Broadcasting · ";
        statusLabel.textContent = `${modeTag}${st.subscriber_count || 0} Room${
          st.subscriber_count === 1 ? "" : "s"
        }`;
      } else {
        statusPill.dataset.status = "dormant";
        statusLabel.textContent = "Dormant (0% DSP)";
      }
    }

    const randomBadge = this.shadowRoot.querySelector('[data-role="random-badge"]');
    if (randomBadge) {
      randomBadge.hidden = !Boolean(st.is_broadcasting && st.random_override_active);
    }

    // 2. Masking Pills & Sliders
    const baseOff = st.base_type === "none";
    for (const btn of this.shadowRoot.querySelectorAll('[data-role="base-type-pills"] .choice-btn')) {
      const val = btn.dataset.choiceValue;
      if (btn.dataset.blendShortcut === "true") {
        btn.hidden = allowBlend;
      }
      let pressed = val === st.base_type;
      if (allowBlend && st.base_type === "noise_fan_blend") {
        pressed = val === "colored_noise" || val === "box_fan";
      }
      btn.setAttribute("aria-pressed", String(pressed));
      btn.disabled = locked;
    }

    const fanMixRow = this.shadowRoot.querySelector('[data-role="fan-mix-row"]');
    if (fanMixRow) {
      fanMixRow.hidden = st.base_type !== "noise_fan_blend";
    }
    const warmthRow = this.shadowRoot.querySelector('[data-role="warmth-slider-row"]');
    if (warmthRow) {
      warmthRow.dataset.muted = String(baseOff);
    }

    // 3. Nature Pills & Dynamic Per-Sound Sliders
    for (const btn of this.shadowRoot.querySelectorAll('[data-role="nature-pills"] .choice-btn')) {
      const val = btn.dataset.choiceValue;
      const pressed =
        val === "none" ? activeNature.length === 0 : activeNature.includes(val);
      btn.setAttribute("aria-pressed", String(pressed));
      btn.disabled = locked;
    }
    this._syncDynamicNatureSliders(activeNature, natureLevels, locked);

    // 4. Monaural Frequency Pills & Slider
    const freqOff = st.sleep_frequency === "off" || (Number(st.frequency_level) || 0) <= 0;
    for (const btn of this.shadowRoot.querySelectorAll('[data-role="freq-pills"] .choice-btn')) {
      btn.setAttribute("aria-pressed", String(btn.dataset.choiceValue === st.sleep_frequency));
      btn.disabled = locked;
    }
    const freqRow = this.shadowRoot.querySelector('[data-role="freq-slider-row"]');
    if (freqRow) {
      freqRow.dataset.muted = String(freqOff);
    }

    // 5. Telemetry Drift Pills & Slider
    const driftPct = Math.round(Number(st.telemetry_drift) || 0);
    const driftOff = driftPct <= 0;
    for (const btn of this.shadowRoot.querySelectorAll('[data-role="telemetry-pills"] .choice-btn')) {
      const val = btn.dataset.choiceValue;
      const pressed = val === "none" ? driftOff : !driftOff;
      btn.setAttribute("aria-pressed", String(pressed));
      btn.disabled = locked;
    }
    const driftRow = this.shadowRoot.querySelector('[data-role="drift-slider-row"]');
    if (driftRow) {
      driftRow.dataset.muted = String(driftOff);
    }

    const syncInput = (role, val, forceDisabled = false) => {
      const el = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (!el) return;
      el.disabled = locked || forceDisabled;
      if (this.shadowRoot.activeElement !== el) {
        el.value = String(val);
      }
    };

    syncInput("warmth-slider", st.warmth, baseOff);
    syncInput("fan-mix-slider", st.fan_mix ?? 50, baseOff);
    syncInput(
      "freq-slider",
      st.sleep_frequency === "off" ? 0 : Math.min(25, Number(st.frequency_level) || 0)
    );
    syncInput("drift-slider", driftPct);

    const setBadge = (role, text, disabledState = null) => {
      const el = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (!el) return;
      el.textContent = text;
      if (disabledState !== null && "disabled" in el) {
        el.disabled = disabledState;
      }
    };

    const baseWarmthPct = Math.round(Number(st.warmth) || 0);
    const fanMixPct = Math.round(Number(st.fan_mix) ?? 50);
    const combinedNaturePct =
      activeNature.length > 0
        ? Math.round(Math.max(...activeNature.map((k) => natureLevels[k] || 0)))
        : 0;
    const shownFreqPct =
      st.sleep_frequency === "off" ? 0 : clampNum(st.frequency_level || 0, 0, 25);

    setBadge("warmth-badge", baseOff ? "0%" : `${baseWarmthPct}%`, locked);
    setBadge("fan-mix-pct-pill", `${fanMixPct}%`, locked);
    setBadge("fan-mix-badge", describeFanMixCharacter(fanMixPct));
    setBadge(
      "nature-badge",
      activeNature.length > 1 ? `Blend ${combinedNaturePct}%` : `${combinedNaturePct}%`,
      locked
    );
    setBadge("freq-badge", `${shownFreqPct.toFixed(1)}%`, locked);
    setBadge("drift-badge", `${driftPct}%`, locked);

    // End-of-slider Info Pill Badges
    const liveAlpha = baseOff ? 0 : tp.effAlpha;
    setBadge(
      "alpha-badge",
      baseOff
        ? "Muted"
        : `α ${liveAlpha.toFixed(2)} · ${describeAlphaCharacter(liveAlpha)}`
    );

    let freqInfoText = "Muted · Max 25%";
    if (!freqOff) {
      if (st.sleep_frequency === "theta") freqInfoText = "5.5 Hz · Max 25%";
      else if (st.sleep_frequency === "delta") freqInfoText = "2.5 Hz · Max 25%";
      else if (st.sleep_frequency === "warm_drone") freqInfoText = "Drone · Max 25%";
      else if (st.sleep_frequency === "auto_fade_ramp") freqInfoText = "45m Ramp · Max 25%";
    }
    setBadge("freq-mode-badge", freqInfoText);

    // Per-section Amber Telemetry Nudge Pills & Section 4 Drift Info Pill
    const showNudges = !driftOff && !st.random_override_active;
    const warmthNudgePill = this.shadowRoot.querySelector('[data-role="warmth-nudge-pill"]');
    if (warmthNudgePill) {
      if (showNudges && !baseOff) {
        const wDelta = Math.round(tp.warmthDelta);
        const effW = Math.round(tp.effWarmth);
        const sign = wDelta >= 0 ? "+" : "";
        warmthNudgePill.textContent =
          wDelta !== 0
            ? `${sign}${wDelta}% → ${effW}%`
            : st.base_type === "box_fan" || st.base_type === "noise_fan_blend"
              ? `Fan ${tp.fanHzDelta >= 0 ? "+" : ""}${tp.fanHzDelta.toFixed(1)} Hz`
              : `±0% → ${effW}%`;
        warmthNudgePill.title = `Nightly Telemetry Nudge added to your ${baseWarmthPct}% Masking Warmth preset → ${effW}% effective tonight. Click for details.`;
        warmthNudgePill.setAttribute("aria-label", warmthNudgePill.title);
        warmthNudgePill.hidden = false;
      } else {
        warmthNudgePill.hidden = true;
      }
    }

    const natureNudgePill = this.shadowRoot.querySelector('[data-role="nature-nudge-pill"]');
    if (natureNudgePill) {
      if (showNudges && activeNature.length > 0 && combinedNaturePct > 0) {
        const nDelta = Math.round(tp.natureDelta);
        const effN = Math.round(tp.effNatureMix);
        const sign = nDelta >= 0 ? "+" : "";
        natureNudgePill.textContent =
          nDelta !== 0
            ? `${sign}${nDelta}% → ${effN}%`
            : activeNature.includes("ocean")
              ? `Wave ${tp.oceanCycleDelta >= 0 ? "+" : ""}${tp.oceanCycleDelta.toFixed(1)}s`
              : `±0% → ${effN}%`;
        natureNudgePill.title = `Nightly Telemetry Nudge added to your ${combinedNaturePct}% Organic Nature preset → ${effN}% effective tonight. Click for details.`;
        natureNudgePill.setAttribute("aria-label", natureNudgePill.title);
        natureNudgePill.hidden = false;
      } else {
        natureNudgePill.hidden = true;
      }
    }

    const freqNudgePill = this.shadowRoot.querySelector('[data-role="freq-nudge-pill"]');
    if (freqNudgePill) {
      if (showNudges && !freqOff) {
        const cDelta = Math.round(tp.carrierHzDelta);
        const sign = cDelta >= 0 ? "+" : "";
        freqNudgePill.textContent = `Tone ${sign}${cDelta} Hz`;
        freqNudgePill.title = `Nightly Telemetry Nudge shifts carrier tone to ${Math.round(tp.effCarrierHz)} Hz (${sign}${cDelta} Hz) while keeping your ${shownFreqPct.toFixed(1)}% level cap untouched. Click for details.`;
        freqNudgePill.setAttribute("aria-label", freqNudgePill.title);
        freqNudgePill.hidden = false;
      } else {
        freqNudgePill.hidden = true;
      }
    }

    let driftSummaryLabel = "Exact Manual";
    if (!driftOff) {
      const wD = Math.round(tp.warmthDelta);
      const nD = activeNature.length > 0 ? Math.round(tp.natureDelta) : 0;
      const parts = [];
      if (!baseOff && wD !== 0) parts.push(`Warm ${wD > 0 ? "+" : ""}${wD}%`);
      if (activeNature.length > 0 && nD !== 0) parts.push(`Nat ${nD > 0 ? "+" : ""}${nD}%`);
      driftSummaryLabel = parts.length > 0 ? parts.join(" · ") : "Seed Nudge";
    }
    setBadge("drift-info-badge", driftSummaryLabel);

    // 4-Layer Sub-Title Legend Muted Flags
    const leg1 = this.shadowRoot.querySelector('[data-role="legend-layer-1"]');
    if (leg1) leg1.dataset.muted = String(baseOff);
    const leg2 = this.shadowRoot.querySelector('[data-role="legend-layer-2"]');
    if (leg2) leg2.dataset.muted = String(activeNature.length === 0 || combinedNaturePct <= 0);
    const leg3 = this.shadowRoot.querySelector('[data-role="legend-layer-3"]');
    if (leg3) leg3.dataset.muted = String(freqOff);
    const leg4 = this.shadowRoot.querySelector('[data-role="legend-layer-4"]');
    if (leg4) leg4.dataset.muted = String(driftOff);

    // Watchdog Pill
    const isAggressive = st.watchdog_mode === "aggressive";
    const watchdogLabel = isAggressive ? "Aggressive" : "Strict";
    setBadge("watchdog-badge", watchdogLabel);
    const watchdogPill = this.shadowRoot.querySelector('[data-role="watchdog-pill"]');
    if (watchdogPill) {
      const tipSummary = isAggressive
        ? "Stream Watchdog: Aggressive (Always Recover) — Automatically restarts playback after any drop or external stop until stopped from Home Assistant. Click for details."
        : "Stream Watchdog: Strict (Voice-Stop Friendly) — Auto-reconnects dropped Wi-Fi/Cast streams while letting 'Hey Google, stop' or physical stop end playback cleanly. Click for details.";
      watchdogPill.title = tipSummary;
      watchdogPill.setAttribute("aria-label", tipSummary);
    }

    // Diagnostics Strip
    setBadge("diag-seed", `Seed: ${st.daily_seed ? `#${st.daily_seed}` : "Auto"}`);
    setBadge(
      "diag-buffer",
      `Buffer: ${Number(st.buffer_seconds || 0).toFixed(1)} s${
        st.lifeboat_active ? " (Lifeboat)" : ""
      }`
    );
    setBadge("diag-reconnects", `Reconnects: ${Number(st.watchdog_reconnects) || 0}`);

    const previewBtn = this.shadowRoot.querySelector('[data-role="preview-btn"]');
    if (previewBtn) previewBtn.disabled = locked;
    const rerollBtn = this.shadowRoot.querySelector('[data-role="reroll-btn"]');
    if (rerollBtn) rerollBtn.disabled = locked;
    const startBtn = this.shadowRoot.querySelector('[data-role="start-btn"]');
    if (startBtn) startBtn.disabled = locked;
    const randomBtn = this.shadowRoot.querySelector('[data-role="random-btn"]');
    if (randomBtn) randomBtn.disabled = locked;
    const stopAllBtn = this.shadowRoot.querySelector('[data-role="stop-all-btn"]');
    if (stopAllBtn) stopAllBtn.disabled = locked || !st.is_broadcasting;

    this._renderSubscriberChips();
    this._syncOfflineExportUi();
  }

  _syncOfflineExportUi() {
    if (!this._domBuilt) return;
    const st = this._station || DEFAULT_STATION_STATE;
    const locked = this._isControlLockedForCaller();
    const exp = st.offline_export || DEFAULT_OFFLINE_EXPORT_STATE;

    const isGenerating = Boolean(exp.is_generating || exp.status === "generating");
    const exists = Boolean(exp.exists);
    const hasError = !isGenerating && Boolean(exp.last_error);
    const matchesCurrent = exists && doesSavedExportMatchStation(exp, st);

    const statusPill = this.shadowRoot.querySelector('[data-role="export-status-pill"]');
    const statusIcon = this.shadowRoot.querySelector('[data-role="export-status-icon"]');
    const statusText = this.shadowRoot.querySelector('[data-role="export-status-text"]');
    const metaPrimary = this.shadowRoot.querySelector('[data-role="export-meta-primary"]');
    const metaSecondary = this.shadowRoot.querySelector('[data-role="export-meta-secondary"]');
    const progressWrap = this.shadowRoot.querySelector('[data-role="export-progress-wrap"]');
    const progressFill = this.shadowRoot.querySelector('[data-role="export-progress-fill"]');
    const bitrateSelect = this.shadowRoot.querySelector('[data-role="export-bitrate-select"]');
    const genBtn = this.shadowRoot.querySelector('[data-role="export-generate-btn"]');
    const genIcon = this.shadowRoot.querySelector('[data-role="export-generate-icon"]');
    const genLabel = this.shadowRoot.querySelector('[data-role="export-generate-label"]');
    const dlBtn = this.shadowRoot.querySelector('[data-role="export-download-btn"]');
    const delBtn = this.shadowRoot.querySelector('[data-role="export-delete-btn"]');
    const cleanupPrompt = this.shadowRoot.querySelector('[data-role="export-cleanup-prompt"]');
    const cleanupDelBtn = this.shadowRoot.querySelector('[data-role="export-cleanup-delete"]');

    if (bitrateSelect && this.shadowRoot.activeElement !== bitrateSelect) {
      bitrateSelect.value = this._selectedExportBitrate || "128";
    }
    if (bitrateSelect) {
      bitrateSelect.disabled = locked || isGenerating || this._exportActionPending;
    }

    const locale = this._hass?.locale?.language || undefined;
    const savedLabel = String(exp.settings_summary?.label || "").trim();

    if (isGenerating) {
      const pct = clampNum(exp.progress_pct ?? 0, 0, 100);
      if (statusPill) {
        statusPill.dataset.state = "generating";
        statusPill.title = "Encoding mono MP3 stream directly from NumPy via ffmpeg";
      }
      if (statusIcon) statusIcon.setAttribute("icon", "mdi:progress-clock");
      if (statusText) statusText.textContent = `Encoding ${Math.round(pct)}%`;

      const targetDur = formatExportDuration(exp.target_duration_seconds || 3600);
      const targetBr = Number(exp.target_bitrate_kbps || this._selectedExportBitrate || 128);
      if (metaPrimary) {
        metaPrimary.textContent = `Rendering ${targetDur} seamless mono MP3 (${targetBr} kbps CBR)...`;
      }
      if (metaSecondary) {
        if (exists) {
          metaSecondary.textContent = `Previous file (${formatExportBytes(
            exp.size_bytes
          )}) stays intact until swap completes`;
          metaSecondary.hidden = false;
        } else {
          metaSecondary.hidden = true;
        }
      }
      if (progressWrap && progressFill) {
        progressWrap.hidden = false;
        progressFill.style.width = `${Math.max(3, pct)}%`;
      }
    } else if (exists) {
      if (progressWrap) progressWrap.hidden = true;
      if (statusPill) {
        statusPill.dataset.state = matchesCurrent ? "match" : "mismatch";
        statusPill.title = matchesCurrent
          ? "Saved offline MP3 matches your current soundscape settings"
          : "Mixer settings changed since this MP3 was generated — click Overwrite to update";
      }
      if (statusIcon) {
        statusIcon.setAttribute(
          "icon",
          matchesCurrent ? "mdi:check-circle-outline" : "mdi:alert-circle-outline"
        );
      }
      if (statusText) {
        statusText.textContent = matchesCurrent ? "Matches Current" : "Settings Changed";
      }

      const sizeStr = formatExportBytes(exp.size_bytes);
      const brStr = `${Number(exp.bitrate_kbps) || 128} kbps`;
      const durStr = formatExportDuration(exp.duration_seconds || 3600);
      const tsStr = formatExportTimestamp(exp.generated_at || exp.generated_at_ms, locale);
      if (metaPrimary) {
        metaPrimary.textContent = tsStr
          ? `${sizeStr} · ${brStr} · ${durStr} · ${tsStr}`
          : `${sizeStr} · ${brStr} · ${durStr}`;
      }
      if (metaSecondary) {
        if (hasError) {
          metaSecondary.textContent = `Last render failed (${exp.last_error}); previous MP3 preserved`;
          metaSecondary.hidden = false;
        } else if (savedLabel) {
          metaSecondary.textContent = `Saved mix: ${savedLabel}`;
          metaSecondary.hidden = false;
        } else {
          metaSecondary.hidden = true;
        }
      }
    } else {
      if (progressWrap) progressWrap.hidden = true;
      if (statusPill) {
        statusPill.dataset.state = hasError ? "error" : "none";
        statusPill.title = hasError
          ? String(exp.last_error || "Export error")
          : "No offline MP3 export is currently saved on the server";
      }
      if (statusIcon) {
        statusIcon.setAttribute(
          "icon",
          hasError ? "mdi:alert-octagon-outline" : "mdi:cloud-off-outline"
        );
      }
      if (statusText) {
        statusText.textContent = hasError ? "Export Failed" : "No Saved MP3";
      }
      if (metaPrimary) {
        metaPrimary.textContent = hasError
          ? String(exp.last_error || "Offline MP3 export failed.")
          : "Single-slot seamless mono loop · No offline file saved";
      }
      if (metaSecondary) {
        metaSecondary.hidden = true;
      }
    }

    if (genBtn && genIcon && genLabel) {
      genBtn.disabled = locked || isGenerating || this._exportActionPending;
      if (isGenerating) {
        genIcon.setAttribute("icon", "mdi:loading");
        genLabel.textContent = "Encoding...";
        genBtn.title = "Offline MP3 encoding in progress";
        genBtn.setAttribute("aria-label", "Offline MP3 encoding in progress");
      } else if (exists) {
        genIcon.setAttribute("icon", "mdi:autorenew");
        genLabel.textContent = "Overwrite (~1 hr MP3)";
        genBtn.title = "Overwrite Saved Offline MP3 (~1 Hour Mono Loop)";
        genBtn.setAttribute("aria-label", "Overwrite Saved Offline MP3 (~1 Hour Mono Loop)");
      } else {
        genIcon.setAttribute("icon", "mdi:file-music-outline");
        genLabel.textContent = "Generate (~1 hr MP3)";
        genBtn.title = "Generate ~1 Hour Seamless Mono MP3";
        genBtn.setAttribute("aria-label", "Generate ~1 Hour Seamless Mono MP3");
      }
    }

    if (dlBtn) {
      dlBtn.disabled = !exists || this._exportActionPending;
    }
    if (delBtn) {
      delBtn.disabled = locked || !exists || isGenerating || this._exportActionPending;
    }
    if (cleanupPrompt) {
      cleanupPrompt.hidden = !(this._showPostDownloadCleanup && exists && !isGenerating);
    }
    if (cleanupDelBtn) {
      cleanupDelBtn.disabled = locked || !exists || isGenerating || this._exportActionPending;
    }
  }

  _renderSubscriberChips() {
    if (!this._domBuilt) return;
    const wrap = this.shadowRoot.querySelector('[data-role="subscriber-chips"]');
    if (!wrap) return;

    const subs = Array.isArray(this._station?.subscribers)
      ? this._station.subscribers
      : (this._station?.active_speakers || []).map((eid) => ({
          entity_id: eid,
          state: "playing",
        }));

    const nodes = [];
    for (const sub of subs) {
      const entityId = String(sub.entity_id || "");
      if (!entityId) continue;
      const stObj = this._hass?.states?.[entityId];
      const friendly = formatHaEntityName(this._hass, stObj, entityId);

      const chip = document.createElement("div");
      chip.className = "speaker-chip";

      const spkIcon = document.createElement("ha-icon");
      spkIcon.className = "chip-speaker-icon";
      spkIcon.setAttribute("icon", "mdi:speaker-wireless");
      spkIcon.setAttribute("aria-hidden", "true");

      const nameBtn = document.createElement("span");
      nameBtn.className = "speaker-chip-name";
      nameBtn.tabIndex = 0;
      nameBtn.setAttribute("role", "button");
      nameBtn.setAttribute("aria-label", `Inspect ${friendly}`);
      nameBtn.title = `Hold to inspect ${friendly}`;
      const subState = sub.state ? ` · ${sub.state}` : "";
      nameBtn.textContent = `${friendly}${subState}`;

      nameBtn.addEventListener("pointerdown", () => {
        if (this._holdTimer) clearTimeout(this._holdTimer);
        this._holdTimer = setTimeout(() => {
          this._holdTimer = null;
          this._haptic("medium");
          dispatchHaMoreInfo(this, entityId);
        }, 460);
      });
      const clearHold = () => {
        if (this._holdTimer) {
          clearTimeout(this._holdTimer);
          this._holdTimer = null;
        }
      };
      nameBtn.addEventListener("pointerup", clearHold);
      nameBtn.addEventListener("pointercancel", clearHold);
      nameBtn.addEventListener("pointerleave", clearHold);
      nameBtn.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          dispatchHaMoreInfo(this, entityId);
        }
      });

      const stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.className = "chip-stop-btn";
      stopBtn.dataset.haptic = "light";
      stopBtn.setAttribute("aria-label", `Stop ${friendly}`);
      stopBtn.title = `Stop ${friendly}`;
      const closeIcon = document.createElement("ha-icon");
      closeIcon.setAttribute("icon", "mdi:close");
      closeIcon.setAttribute("aria-hidden", "true");
      stopBtn.appendChild(closeIcon);
      stopBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this._invokeAction("stop_speakers", {
          entity_ids: [entityId],
          fade_out_seconds: 5,
        });
      });

      chip.append(spkIcon, nameBtn, stopBtn);
      nodes.push(chip);
    }

    wrap.replaceChildren(...nodes);
  }

  _toggleDrawer(open) {
    const isAdmin = this._hass?.user?.is_admin === true;
    const isLocked = this._isEffectiveAdminLocked();
    if (open && isLocked && !isAdmin && USER_SCOPED_KEYS.size === 0) {
      return;
    }

    this._drawerOpen = Boolean(open);
    const drawer = this.shadowRoot.querySelector('[data-role="settings-drawer"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const drawerBody = this.shadowRoot.querySelector('[data-role="drawer-body"]');

    if (this._drawerOpen) {
      let liveEditor = drawerBody.querySelector('[data-role="live-editor"]');
      if (!liveEditor) {
        liveEditor = document.createElement(EDITOR_TAG);
        liveEditor.dataset.role = "live-editor";
        liveEditor.hass = this._hass;
        liveEditor.addEventListener("config-changed", (ev) => {
          this._handleLiveEditorConfigChanged(ev);
        });
        drawerBody.appendChild(liveEditor);
      }
      liveEditor.hass = this._hass;
      liveEditor.setConfig(this._config);
    }

    drawer.dataset.open = String(this._drawerOpen);
    backdrop.dataset.open = String(this._drawerOpen);
    gearBtn.dataset.active = String(this._drawerOpen);
  }

  /* ------------ Card-Owned Persistence (Live Settings Drawer) -------------- */

  _handleLiveEditorConfigChanged(event) {
    event.stopPropagation();
    const updated = event.detail?.config;
    if (!updated || typeof updated !== "object") return;

    const prevAllowBlend = Boolean(this._config?.allow_layer_blending);
    const cardId = this._config?.card_id || updated.card_id || "default";
    const isAdmin = this._hass?.user?.is_admin === true;
    const currentlyLocked = this._isEffectiveAdminLocked();

    if (!isAdmin && currentlyLocked) {
      const nextCfg = { ...deepClone(this._config) };
      for (const k of USER_SCOPED_KEYS) {
        if (Object.prototype.hasOwnProperty.call(updated, k)) {
          nextCfg[k] = updated[k];
        }
      }
      this._config = {
        ...nextCfg,
        admin_lock: true,
        type: `custom:${CARD_TAG}`,
        card_id: cardId,
      };
    } else {
      const nextLock = isAdmin
        ? Boolean(updated.admin_lock ?? DEFAULT_CONFIG.admin_lock)
        : currentlyLocked;
      if (isAdmin) {
        writeLocalAdminLock(cardId, nextLock, this._baseSig);
        this._globalAdminLock = nextLock;
        if (typeof updated.admin_control_only === "boolean") {
          this._globalAdminOnly = updated.admin_control_only;
        }
      }
      const allowedPatch = sanitizeOverrideForCaller(updated, isAdmin, nextLock);
      this._config = {
        ...deepClone(DEFAULT_CONFIG),
        ...deepClone(this._baseConfig),
        ...allowedPatch,
        admin_lock: nextLock,
        type: `custom:${CARD_TAG}`,
        card_id: cardId,
      };
    }

    // If multi-sound layer blending was toggled off while multiple nature layers were active, collapse to primary
    if (prevAllowBlend && !this._config.allow_layer_blending) {
      const activeNature = getActiveNatureLayers(this._station);
      if (activeNature.length > 1) {
        const primary = activeNature[0];
        const levels = getNormalizedNatureLevels(this._station);
        this._queueMixerPatch({
          nature_layer: primary,
          nature_layers: [primary],
          nature_mix: levels[primary] ?? 35,
        });
      }
    }

    this._applyConfigToView();
    this._syncControlsFromStation();
    this._syncAdminLockUi();

    const now = Date.now();
    this._localOverrideUpdatedAt = now;
    writeLocalConfigOverride(cardId, this._config, this._baseSig, now);

    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
    }
    this._saveDebounceTimer = setTimeout(() => {
      this._saveDebounceTimer = null;
      this._persistUserConfigOverride();
    }, SAVE_DEBOUNCE_MS);
  }

  async _persistUserConfigOverride() {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }

    const cardId = this._config?.card_id || "default";
    const storageKey = getStorageKey(cardId);
    const payload = {
      base_sig: this._baseSig || computeConfigSignature(this._baseConfig || this._config),
      updated_at: this._localOverrideUpdatedAt || Date.now(),
      config: deepClone(this._config),
    };

    try {
      await this._hass.callWS({
        type: "frontend/set_user_data",
        key: storageKey,
        value: payload,
      });
    } catch (_) {
      // Retain localStorage override on YAML/offline receivers
    }
  }

  async _hydrateUserConfigFromHass() {
    if (
      !this.isConnected ||
      this._pickerPreviewMode ||
      this._editPreview ||
      this._isInsideEditDialog() ||
      !this._hass ||
      typeof this._hass.callWS !== "function"
    ) {
      return;
    }

    const userId = this._hass.user?.id || "anon";
    const cardId = this._config?.card_id || "default";
    const hydrateKey = `${userId}|${cardId}|${this._baseSig || ""}`;
    if (
      this._hydratedUserDataKey === hydrateKey ||
      this._hydratingUserDataKey === hydrateKey
    ) {
      return;
    }
    this._hydratingUserDataKey = hydrateKey;

    try {
      const res = await this._hass.callWS({
        type: "frontend/get_user_data",
        key: getStorageKey(cardId),
      });
      this._hydratedUserDataKey = hydrateKey;
      this._hydratingUserDataKey = null;

      if (
        !this.isConnected ||
        this._pickerPreviewMode ||
        this._editPreview ||
        this._isInsideEditDialog() ||
        this._saveDebounceTimer
      ) {
        return;
      }

      const remoteEnv = parseOverrideEnvelope(res?.value, this._baseSig);
      if (
        res &&
        Object.prototype.hasOwnProperty.call(res, "value") &&
        res.value &&
        !remoteEnv
      ) {
        Promise.resolve(
          this._hass.callWS({
            type: "frontend/set_user_data",
            key: getStorageKey(cardId),
            value: null,
          })
        ).catch(() => {});
        return;
      }

      if (remoteEnv && remoteEnv.updated_at >= (this._localOverrideUpdatedAt || 0)) {
        const isAdmin = this._hass?.user?.is_admin === true;
        const effectiveLock =
          isAdmin && typeof remoteEnv.config?.admin_lock === "boolean"
            ? remoteEnv.config.admin_lock
            : this._isEffectiveAdminLocked();
        if (isAdmin && typeof remoteEnv.config?.admin_lock === "boolean") {
          writeLocalAdminLock(cardId, effectiveLock, this._baseSig);
        }
        const sanitizedRemote = sanitizeOverrideForCaller(
          remoteEnv.config,
          isAdmin,
          effectiveLock
        );
        this._localOverrideUpdatedAt = remoteEnv.updated_at;
        this._config = {
          ...deepClone(this._baseConfig || DEFAULT_CONFIG),
          ...sanitizedRemote,
          admin_lock: effectiveLock,
          type: `custom:${CARD_TAG}`,
          card_id: cardId,
        };
        writeLocalConfigOverride(cardId, this._config, this._baseSig, remoteEnv.updated_at);
        const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
        if (liveEditor && typeof liveEditor.setConfig === "function") {
          liveEditor.setConfig(this._config);
        }
        this._applyConfigToView();
        this._syncControlsFromStation();
        this._syncAdminLockUi();
      }
    } catch (_) {
      this._hydratingUserDataKey = null;
    }
  }

  /* ---------------------- Acoustic Horizon Visualizer ---------------------- */

  _detectDarkSurface(rawColor) {
    if (typeof this._hass?.themes?.darkMode === "boolean") {
      return this._hass.themes.darkMode;
    }
    const c = String(rawColor || "").trim();
    const hexMatch = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
      const hex = hexMatch[1];
      const r =
        hex.length === 3 ? parseInt(hex[0] + hex[0], 16) : parseInt(hex.slice(0, 2), 16);
      const g =
        hex.length === 3 ? parseInt(hex[1] + hex[1], 16) : parseInt(hex.slice(2, 4), 16);
      const b =
        hex.length === 3 ? parseInt(hex[2] + hex[2], 16) : parseInt(hex.slice(4, 6), 16);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b < 135;
    }
    const rgbMatch = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgbMatch) {
      const r = Number(rgbMatch[1]);
      const g = Number(rgbMatch[2]);
      const b = Number(rgbMatch[3]);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b < 135;
    }
    return false;
  }

  _readThemeColors() {
    if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
      return {
        bg: "#f5f5f5",
        muted: "#727272",
        isDark: false,
        layer1: "#0288d1",
        layer2: "#00897b",
        layer3: "#8e24aa",
        layer4: "#ef6c00",
      };
    }
    const cs = window.getComputedStyle(this);
    const cardBg =
      cs.getPropertyValue("--ha-card-background").trim() ||
      cs.getPropertyValue("--card-background-color").trim() ||
      "#ffffff";
    const bg = cs.getPropertyValue("--secondary-background-color").trim() || cardBg || "#f5f5f5";
    const muted = cs.getPropertyValue("--secondary-text-color").trim() || "#727272";
    const isDark = this._detectDarkSurface(bg || cardBg);
    if (this.dataset.dark !== String(isDark)) {
      this.dataset.dark = String(isDark);
    }
    return {
      bg,
      muted,
      isDark,
      layer1: isDark ? "#29b6f6" : "#0288d1",
      layer2: isDark ? "#00e676" : "#00897b",
      layer3: isDark ? "#e040fb" : "#8e24aa",
      layer4: isDark ? "#ffb300" : "#ef6c00",
    };
  }

  _applyConfigToView() {
    if (!this._domBuilt) return;
    if (this._pickerPreviewMode) {
      this._applyPickerPreviewMode();
      return;
    }

    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    this._applyFullscreenHeight(viewport);

    const headerBar = this.shadowRoot.querySelector('[data-role="header-bar"]');
    const titleText = this.shadowRoot.querySelector('[data-role="title-text"]');
    if (titleText) {
      titleText.textContent = this._config.title || CARD_TITLE;
    }
    if (headerBar) {
      headerBar.hidden = !this._config.show_header;
    }

    const visWrap = this.shadowRoot.querySelector('[data-role="visualizer-wrap"]');
    const legendBar = this.shadowRoot.querySelector('[data-role="legend-bar"]');
    if (visWrap) {
      visWrap.hidden = !this._config.show_visualizer;
    }
    if (legendBar) {
      legendBar.hidden = !this._config.show_visualizer;
    }

    const offlineExportSec = this.shadowRoot.querySelector(
      '[data-role="offline-export-section"]'
    );
    if (offlineExportSec) {
      offlineExportSec.hidden = this._config.show_offline_export === false;
    }

    const diagStrip = this.shadowRoot.querySelector('[data-role="diag-strip"]');
    if (diagStrip) {
      diagStrip.hidden = !this._config.show_diagnostics;
    }

    this._syncDefaultSpeakerFromConfig();
    this._syncSpeakerSelectOptions();
    this._syncControlsFromStation();
    this._syncAdminLockUi();

    this._cachedThemeColors = this._readThemeColors();
    if (typeof this._resizeCanvasNow === "function") {
      this._resizeCanvasNow();
    }
  }

  _setupResizeObserver() {
    const visWrap = this.shadowRoot?.querySelector('[data-role="visualizer-wrap"]');
    const canvas = this.shadowRoot?.querySelector('[data-role="canvas"]');
    if (!visWrap || !canvas) return;

    const resize = () => {
      const rect = visWrap.getBoundingClientRect();
      const dpr = Math.min((typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1, 2);
      const width = Math.max(1, Math.floor((rect.width || 300) * dpr));
      const height = Math.max(1, Math.floor((rect.height || 60) * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };

    this._resizeCanvasNow = resize;
    resize();
    if (typeof ResizeObserver === "function" && !this._resizeObserver) {
      this._resizeObserver = new ResizeObserver(resize);
      this._resizeObserver.observe(visWrap);
    }
  }

  _startAnimationLoop() {
    if (this._rafId !== null || !this.isConnected || this._pickerPreviewMode) return;
    if (typeof document !== "undefined" && document.hidden) return;
    this._lastTimestamp = performance.now();

    const tick = (now) => {
      if (
        !this.isConnected ||
        this._pickerPreviewMode ||
        (typeof document !== "undefined" && document.hidden)
      ) {
        this._rafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - this._lastTimestamp) / 1000));
      this._lastTimestamp = now;
      this._renderVisualizerFrame(dt);
      this._rafId = window.requestAnimationFrame(tick);
    };

    this._rafId = window.requestAnimationFrame(tick);
  }

  _stopAnimationLoop() {
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _sampleNatureWaveformOffset(source, intensityNorm, u, ph, h) {
    const nAmp = h * (0.03 + 0.22 * intensityNorm);
    if (source === "ocean") {
      // Slower, deeper heavy surf waves as intensityNorm increases
      const cycles = 3.5 - 0.85 * intensityNorm;
      const speed = 1.15 - 0.25 * intensityNorm;
      const theta = u * Math.PI * cycles - ph * speed;
      const skewed = Math.sin(theta + (0.45 + 0.25 * intensityNorm) * Math.sin(theta));
      const foam =
        Math.pow(Math.max(0, skewed), 2.3) *
        Math.sin(u * 74 - ph * 4.8) *
        (0.12 + 0.16 * intensityNorm);
      return -(skewed * 0.85 + foam) * nAmp;
    }
    if (source === "rain") {
      // Fine sparse ripples at low % -> dense driving rain pattern at 100%
      const shower = Math.sin(u * Math.PI * 2.4 - ph * 0.7) * 0.22;
      const d1 = Math.sin(u * (36 + 30 * intensityNorm) + ph * (4.0 + 2.0 * intensityNorm)) * 0.36;
      const d2 = Math.cos(u * (72 + 38 * intensityNorm) - ph * (5.2 + 2.4 * intensityNorm)) * 0.28;
      const d3 =
        intensityNorm > 0.25
          ? Math.sin(u * 145 + ph * 8.4) * (0.24 * intensityNorm)
          : 0;
      return (shower + d1 + d2 + d3) * nAmp;
    }
    if (source === "thunder") {
      // Deep rolling cloud swells (no sharp spikes)
      const rumbleEnv = Math.pow(
        0.5 + 0.5 * Math.sin(ph * (0.45 + 0.25 * intensityNorm) - u * 1.9),
        3.4 - 0.9 * intensityNorm
      );
      const roll =
        Math.sin(u * Math.PI * (3.6 + 1.8 * intensityNorm) + ph * 1.9) * 0.68 +
        Math.cos(u * Math.PI * 7.2 - ph * 1.3) * 0.32;
      return roll * (0.22 + 0.78 * rumbleEnv) * nAmp * 1.15;
    }
    if (source === "wind") {
      const gustEnv = Math.pow(
        0.5 + 0.5 * Math.sin(u * Math.PI * (1.8 + 0.7 * intensityNorm) - ph * 0.88),
        1.65
      );
      const sweepPhase = u * Math.PI * (2.6 + (2.2 + 3.0 * intensityNorm) * gustEnv) - ph * 1.6;
      return Math.sin(sweepPhase) * (0.16 + 0.88 * gustEnv) * nAmp;
    }
    return 0;
  }

  _renderVisualizerFrame(dt) {
    if (!this._config.show_visualizer) return;
    const canvas = this.shadowRoot?.querySelector('[data-role="canvas"]');
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    this._themeSampleTick = ((this._themeSampleTick || 0) + 1) % 90;
    if (!this._cachedThemeColors || this._themeSampleTick === 0) {
      this._cachedThemeColors = this._readThemeColors();
    }

    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const hlLayer = nowMs < (this._highlightUntil || 0) ? this._highlightLayer : 0;

    const st = this._station || DEFAULT_STATION_STATE;
    const tp = computeLiveTelemetryPreview(st);
    const playing = Boolean(st.is_broadcasting || this._previewPlaying);
    const energized = playing || hlLayer > 0;
    const speed = playing ? 1.55 : hlLayer > 0 ? 1.15 : 0.42;
    this._wavePhase = (this._wavePhase + dt * speed) % (Math.PI * 240);

    const w = canvas.width || 300;
    const h = canvas.height || 60;
    const dpr = Math.max(1, h / 60);
    const { bg, isDark, layer1, layer2, layer3, layer4 } = this._cachedThemeColors;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const baseOff = st.base_type === "none";
    const warmthNorm = clampNum(tp.effWarmth / 100, 0, 1);
    const driftNorm = clampNum((Number(st.telemetry_drift) ?? 40) / 100, 0, 1);
    const driftOff = driftNorm <= 0.001;

    const activeNature = getActiveNatureLayers(st);
    const natureLevels = getNormalizedNatureLevels(st);
    const weightedNature = activeNature
      .map((k) => [k, clampNum((natureLevels[k] ?? 35) / 100, 0, 1)])
      .filter(([, wVal]) => wVal > 0.005);
    const natureOff = weightedNature.length === 0;
    const maxNatureNorm = natureOff
      ? 0
      : Math.max(...weightedNature.map(([, wVal]) => wVal));

    const freqOff = st.sleep_frequency === "off" || (Number(st.frequency_level) || 0) <= 0;
    const freqNorm = freqOff
      ? 0
      : clampNum((Number(st.frequency_level) ?? 0) / 25, 0, 1);

    const steps = 96;
    const ph = this._wavePhase;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // =========================================================================
    // LAYER 1 (Cyan): 1. Masking — Warmth spectral slope + Fan harmonics
    // =========================================================================
    const yBaseCenter = h * 0.76;
    ctx.save();
    if (baseOff) {
      ctx.beginPath();
      ctx.setLineDash([4 * dpr, 5 * dpr]);
      ctx.moveTo(0, yBaseCenter);
      ctx.lineTo(w, yBaseCenter);
      ctx.strokeStyle = layer1;
      ctx.globalAlpha = isDark ? 0.28 : 0.24;
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();
    } else {
      const baseMixWeight = natureOff ? 1.0 : 0.35 + 0.65 * Math.cos(maxNatureNorm * Math.PI * 0.5);
      const baseAmp =
        h * (0.08 + 0.13 * warmthNorm) * baseMixWeight * (energized ? 1.0 : 0.78);
      const baseCycles = 5.2 - 3.5 * warmthNorm;
      const brightJitterAmp = h * 0.042 * (1.0 - warmthNorm) * baseMixWeight;
      const hasFan = st.base_type === "box_fan" || st.base_type === "noise_fan_blend";
      const fanMixNorm = clampNum((Number(st.fan_mix) ?? 50) / 100, 0, 1);
      const fanScale =
        st.base_type === "box_fan"
          ? 1.0
          : st.base_type === "noise_fan_blend"
            ? 0.25 + 0.75 * fanMixNorm
            : 0.0;
      const driftShift = Math.sin(ph * 0.31) * driftNorm * 1.35;

      const l1Points = new Array(steps + 1);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * w;
        const mainRoll =
          Math.sin(u * Math.PI * baseCycles + ph * 0.95 + driftShift) * baseAmp +
          Math.cos(u * Math.PI * (baseCycles * 1.7) - ph * 0.62) * (baseAmp * 0.32 * (0.4 + driftNorm));
        const trebleGrain =
          brightJitterAmp > 0.05
            ? (Math.sin(u * 68 + ph * 4.4) * 0.6 + Math.cos(u * 113 - ph * 5.7) * 0.4) *
              brightJitterAmp
            : 0;
        const fanBlade = hasFan
          ? (Math.sin(u * 34 + ph * 3.6) * 0.68 + Math.sin(u * 68 + ph * 7.2 + 0.5) * 0.32) *
            h *
            0.055 *
            fanScale *
            baseMixWeight
          : 0;
        const y = Math.max(h * 0.18, Math.min(h * 0.96, yBaseCenter + mainRoll + trebleGrain + fanBlade));
        l1Points[i] = [x, y];
      }

      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= steps; i++) {
        ctx.lineTo(l1Points[i][0], l1Points[i][1]);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const grad1 = ctx.createLinearGradient(0, h * 0.38, 0, h);
      grad1.addColorStop(0, layer1);
      grad1.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad1;
      ctx.globalAlpha = hlLayer === 1 ? 0.36 : energized ? 0.24 : 0.16;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        if (i === 0) ctx.moveTo(l1Points[i][0], l1Points[i][1]);
        else ctx.lineTo(l1Points[i][0], l1Points[i][1]);
      }
      ctx.strokeStyle = layer1;
      ctx.globalAlpha = hlLayer === 1 ? 1.0 : energized ? 0.92 : 0.72;
      ctx.lineWidth = (hlLayer === 1 ? 2.9 : 2.1) * dpr;
      if (hlLayer === 1) {
        ctx.shadowColor = layer1;
        ctx.shadowBlur = 8 * dpr;
      }
      ctx.stroke();
    }
    ctx.restore();

    // =========================================================================
    // LAYER 4 (Amber): 4. Telemetry Drift — Seed-Shaped Nightly Modulation Band
    // =========================================================================
    const yDriftCenter = h * 0.61;
    ctx.save();
    if (driftOff) {
      ctx.beginPath();
      ctx.setLineDash([3 * dpr, 6 * dpr]);
      ctx.moveTo(0, yDriftCenter);
      ctx.lineTo(w, yDriftCenter);
      ctx.strokeStyle = layer4;
      ctx.globalAlpha = isDark ? 0.24 : 0.2;
      ctx.lineWidth = 1.1 * dpr;
      ctx.stroke();
    } else {
      const dAmp = h * (0.03 + 0.13 * driftNorm) * (energized ? 1.0 : 0.85);
      const sPhase1 = tp.u1 * Math.PI;
      const sPhase2 = tp.u2 * Math.PI;
      const sCycles = 2.6 + Math.abs(tp.u3) * 2.2;
      ctx.beginPath();
      ctx.setLineDash([5 * dpr, 3.5 * dpr]);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * w;
        const wave =
          Math.sin(u * Math.PI * sCycles + ph * 0.65 + sPhase1) * 0.68 +
          Math.cos(u * Math.PI * (sCycles * 1.85) - ph * 0.44 + sPhase2) * 0.32;
        const y = Math.max(h * 0.12, Math.min(h * 0.94, yDriftCenter + wave * dAmp));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = layer4;
      ctx.globalAlpha = hlLayer === 4 ? 1.0 : energized ? 0.88 : 0.68;
      ctx.lineWidth = (hlLayer === 4 ? 2.8 : 1.85) * dpr;
      if (hlLayer === 4) {
        ctx.shadowColor = layer4;
        ctx.shadowBlur = 8 * dpr;
      }
      ctx.stroke();
    }
    ctx.restore();

    // =========================================================================
    // LAYER 2 (Emerald): 2. Organic Nature — Progressive Single & Blended Trace
    // =========================================================================
    const yNatureCenter = h * 0.45;
    ctx.save();
    if (natureOff) {
      ctx.beginPath();
      ctx.setLineDash([4 * dpr, 5 * dpr]);
      ctx.moveTo(0, yNatureCenter);
      ctx.lineTo(w, yNatureCenter);
      ctx.strokeStyle = layer2;
      ctx.globalAlpha = isDark ? 0.28 : 0.24;
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();
    } else {
      const sumSq = weightedNature.reduce((acc, [, wVal]) => acc + wVal * wVal, 0);
      const rmsNorm = Math.sqrt(Math.max(1e-6, sumSq));
      const energyScale = energized ? 1.0 : 0.82;

      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * w;
        let combinedOffset = 0;
        for (const [src, wVal] of weightedNature) {
          const sig = this._sampleNatureWaveformOffset(src, wVal, u, ph, h);
          combinedOffset += (sig * wVal) / rmsNorm;
        }
        const y = Math.max(
          h * 0.08,
          Math.min(h * 0.94, yNatureCenter + combinedOffset * energyScale)
        );
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = layer2;
      ctx.globalAlpha = hlLayer === 2 ? 1.0 : energized ? 0.94 : 0.76;
      ctx.lineWidth = (hlLayer === 2 ? 3.0 : 2.2) * dpr;
      if (hlLayer === 2) {
        ctx.shadowColor = layer2;
        ctx.shadowBlur = 8 * dpr;
      }
      ctx.stroke();
    }
    ctx.restore();

    // =========================================================================
    // LAYER 3 (Violet-Magenta): 3. Monaural Frequency (Hard-Capped <= 25%)
    // =========================================================================
    const yFreqCenter = h * 0.24;
    ctx.save();
    if (freqOff) {
      ctx.beginPath();
      ctx.setLineDash([2.5 * dpr, 5 * dpr]);
      ctx.moveTo(0, yFreqCenter);
      ctx.lineTo(w, yFreqCenter);
      ctx.strokeStyle = layer3;
      ctx.globalAlpha = isDark ? 0.26 : 0.22;
      ctx.lineWidth = 1.15 * dpr;
      ctx.stroke();
    } else {
      const fAmp = h * (0.03 + 0.15 * freqNorm) * (energized ? 1.0 : 0.84);
      const fMode = st.sleep_frequency;

      if (fMode === "warm_drone") {
        for (const [mult, alphaMul, wMul] of [
          [1.0, 1.0, 1.0],
          [1.5, 0.52, 0.7],
        ]) {
          ctx.beginPath();
          for (let i = 0; i <= steps; i++) {
            const u = i / steps;
            const x = u * w;
            const y =
              yFreqCenter +
              Math.sin(u * Math.PI * 4.0 * mult + ph * 1.25 * mult) * fAmp * (mult === 1 ? 0.78 : 0.52);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = layer3;
          ctx.globalAlpha = (hlLayer === 3 ? 1.0 : energized ? 0.92 : 0.74) * alphaMul;
          ctx.lineWidth = (hlLayer === 3 ? 2.8 : 2.05) * wMul * dpr;
          if (hlLayer === 3 && mult === 1.0) {
            ctx.shadowColor = layer3;
            ctx.shadowBlur = 8 * dpr;
          }
          ctx.stroke();
        }
      } else {
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = u * w;
          let offset = 0;
          if (fMode === "theta") {
            const beat = 0.55 + 0.45 * Math.sin(u * Math.PI * 11.0 - ph * 2.6);
            offset = Math.sin(u * Math.PI * 22.0 + ph * 3.1) * beat * fAmp;
          } else if (fMode === "delta") {
            const beat = 0.5 + 0.5 * Math.sin(u * Math.PI * 5.0 - ph * 1.25);
            offset = Math.sin(u * Math.PI * 10.0 + ph * 1.6) * beat * fAmp;
          } else if (fMode === "auto_fade_ramp") {
            const fadeEnv = u < 0.72 ? 1.0 : 0.5 * (1.0 + Math.cos((Math.PI * (u - 0.72)) / 0.28));
            const localCycles = 16.0 - 10.0 * u;
            offset = Math.sin(u * Math.PI * localCycles - ph * 1.9) * fadeEnv * fAmp;
          } else {
            offset = Math.sin(u * Math.PI * 7.0 - ph * 1.8) * fAmp;
          }
          const y = Math.max(h * 0.06, Math.min(h * 0.88, yFreqCenter + offset));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = layer3;
        ctx.globalAlpha = hlLayer === 3 ? 1.0 : energized ? 0.94 : 0.76;
        ctx.lineWidth = (hlLayer === 3 ? 2.9 : 2.1) * dpr;
        if (hlLayer === 3) {
          ctx.shadowColor = layer3;
          ctx.shadowBlur = 8 * dpr;
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/* -------------------------------------------------------------------------- */
/* Custom Element & Home Assistant Card Picker Registration                   */
/* -------------------------------------------------------------------------- */

if (!customElements.get(EDITOR_TAG)) {
  customElements.define(EDITOR_TAG, AetherNoiseEditor);
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, AetherNoiseCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TAG)) {
  window.customCards.push({
    type: CARD_TAG,
    name: CARD_TITLE,
    description: CARD_DESCRIPTION,
    preview: true,
  });
}

if (typeof window !== "undefined") {
  window.__forgeHaLoggedCards = window.__forgeHaLoggedCards || new Set();
  if (!window.__forgeHaLoggedCards.has(CARD_TAG)) {
    window.__forgeHaLoggedCards.add(CARD_TAG);
    console.info(
      `%c ${CARD_TITLE} %c v${CARD_VERSION} `,
      "background:#03a9f4;color:#ffffff;font-weight:700;padding:2px 6px;border-radius:4px 0 0 4px;",
      "background:#212121;color:#ffffff;font-weight:600;padding:2px 6px;border-radius:0 4px 4px 0;"
    );
  }
}
