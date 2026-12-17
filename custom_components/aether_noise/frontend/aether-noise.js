/*!
 * Aether Noise (aether-noise)
 * @version 1.0.3
 * @author neural-tinker
 * @license MIT
 * Copyright (c) 2026 neural-tinker
 * Bundled Lovelace card module for Home Assistant custom integration (HACS & HA Marketplace).
 */

const CARD_TAG = "aether-noise";
const EDITOR_TAG = `${CARD_TAG}-editor`;
const CARD_TITLE = "Aether Noise";
const CARD_VERSION = "1.0.3";
const CARD_DESCRIPTION =
  "Procedural sleep soundscape station with 3-layer mixer, browser preview, and multi-room LIVE WAV fan-out.";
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
  default_speaker: "",
  show_visualizer: true,
  show_diagnostics: true,
  height_mode: "auto",
  card_height: 620,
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
    label: "Admin Control Lock (Restrict Mixer to HA Admins)",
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
    key: "show_diagnostics",
    label: "Show Buffer & Telemetry Diagnostics",
    type: "boolean",
  },
  {
    key: "height_mode",
    label: "Card Height Mode",
    type: "select",
    options: [
      { value: "auto", label: "Auto (Full-Screen on Panel & Cast)" },
      { value: "fullscreen", label: "Always Full-Screen Height" },
      { value: "fixed", label: "Always Fixed Height" },
    ],
  },
  {
    key: "card_height",
    label: "Fixed Card Height",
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
  { value: "colored_noise", label: "Colored Noise", icon: "mdi:grain" },
  { value: "box_fan", label: "Box Fan", icon: "mdi:fan" },
  { value: "noise_fan_blend", label: "Noise + Fan", icon: "mdi:air-filter" },
]);

const NATURE_LAYER_CHOICES = Object.freeze([
  { value: "none", label: "None", icon: "mdi:volume-off" },
  { value: "ocean", label: "Ocean", icon: "mdi:waves" },
  { value: "rain", label: "Rain", icon: "mdi:weather-rainy" },
  { value: "rain_thunder", label: "Rain + Thunder", icon: "mdi:weather-lightning-rainy" },
  { value: "wind", label: "Wind", icon: "mdi:weather-windy" },
]);

const SLEEP_FREQ_CHOICES = Object.freeze([
  { value: "off", label: "Off" },
  { value: "theta", label: "Theta (5.5 Hz)" },
  { value: "delta", label: "Delta (2.5 Hz)" },
  { value: "warm_drone", label: "Warm Drone" },
  { value: "auto_fade_ramp", label: "45m Auto-Ramp" },
]);

const DURATION_CHOICES = Object.freeze([
  { value: "0", label: "All Night" },
  { value: "30", label: "30 min" },
  { value: "60", label: "60 min" },
  { value: "90", label: "90 min" },
  { value: "120", label: "2 hours" },
  { value: "480", label: "8 hours" },
]);

const DEFAULT_STATION_STATE = Object.freeze({
  status: "dormant",
  is_broadcasting: false,
  random_override_active: false,
  base_type: "colored_noise",
  warmth: 65,
  nature_layer: "ocean",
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
});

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
        await window.loadCardHelpers();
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

    // Touch-safe native <select> fallback when <ha-selector> is absent (never <datalist> autofill)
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
    this._watchdogTipOpen = false;
    this._domBuilt = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._pendingHaptics = new Map();

    this._station = deepClone(DEFAULT_STATION_STATE);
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
    return Math.max(1, Math.round(this._getCardHeight() / 50));
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 8,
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

      // Pre-fetch updated WAV clip into memory while existing audio keeps playing uninterrupted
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
      const natureName =
        NATURE_LAYER_CHOICES.find((c) => c.value === p?.effective_params?.nature_layer)?.label ||
        "None";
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
        nextStation[k] = v;
      }
      this._station = nextStation;
      this._backendHydrated = true;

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
    }
  }

  _syncFromFallbackEntities() {
    const states = this._hass?.states || {};
    const statusSt = states["sensor.aether_noise_status"];
    if (!statusSt) return;
    const attrs = statusSt.attributes || {};
    const isBcast = statusSt.state === "broadcasting";
    this._station = {
      ...this._station,
      status: isBcast ? "broadcasting" : "dormant",
      is_broadcasting: isBcast,
      random_override_active: isBcast ? Boolean(this._station.random_override_active) : false,
      active_speakers: Array.isArray(attrs.active_speakers) ? attrs.active_speakers : [],
      subscribers: isBcast ? this._station.subscribers : [],
      subscriber_count: isBcast ? Number(attrs.subscriber_count) || 0 : 0,
      buffer_seconds: isBcast ? this._station.buffer_seconds : 0,
      daily_seed: Number(attrs.seed) || this._station.daily_seed || 0,
      noise_alpha: Number(attrs.noise_alpha) || 1.43,
      nature_layer: String(attrs.nature_layer || this._station.nature_layer),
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
    Object.assign(this._pendingMixerPatch, patch);
    Object.assign(this._station, patch);
    this._syncControlsFromStation();

    if (this._mixerDebounceTimer) {
      clearTimeout(this._mixerDebounceTimer);
    }
    this._mixerDebounceTimer = setTimeout(() => {
      this._mixerDebounceTimer = null;
      this._flushMixerPatch();
    }, MIXER_DEBOUNCE_MS);
  }

  async _flushMixerPatch() {
    const patch = { ...this._pendingMixerPatch };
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
    if (!viewport) return;

    if (!fullHeight) {
      viewport.style.height = `${this._getCardHeight()}px`;
      return;
    }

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
    const viewport = this.shadowRoot.querySelector('[data-role="viewport"]');
    if (viewport) {
      viewport.style.height = "180px";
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
    // Avoid resizing fullscreen viewport when mobile soft keyboard opens inside the Settings Drawer
    if (!drawerFocused || nextFullscreen !== this.dataset.fullscreen) {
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
          font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, Noto, system-ui, -apple-system, sans-serif));
        }
        :host([data-dark="true"]) {
          --an-layer-1: #29b6f6;
          --an-layer-2: #00e676;
          --an-layer-3: #e040fb;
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
          height: 620px;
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
          flex: 1;
          min-height: 0;
          min-width: 0;
          display: flex;
          flex-direction: column;
        }
        .header-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 10px 52px 6px 14px;
          min-width: 0;
        }
        .title-group {
          display: flex;
          align-items: center;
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
        }
        .status-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 3px 9px;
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
        .visualizer-wrap {
          position: relative;
          height: 66px;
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
        .visualizer-legend {
          position: absolute;
          top: 5px;
          inset-inline-start: 8px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 2px 7px;
          border-radius: 999px;
          background: color-mix(in srgb, var(--an-bg) 78%, transparent);
          border: 1px solid color-mix(in srgb, var(--an-border) 65%, transparent);
          font-size: 9.5px;
          font-weight: 600;
          letter-spacing: 0.02em;
          color: var(--an-text);
          pointer-events: none;
          user-select: none;
        }
        .legend-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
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
        .subwave-bar {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 0 14px 7px;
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
          height: 30px;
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
        .watchdog-pill {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 9px;
          border-radius: 999px;
          border: 1px solid var(--an-border);
          background: color-mix(in srgb, var(--an-primary) 11%, var(--an-bg));
          color: var(--an-text);
          font-size: 11.5px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .watchdog-pill ha-icon {
          --mdc-icon-size: 14px;
          color: var(--an-primary);
        }
        .watchdog-pill .tip-hint-icon {
          --mdc-icon-size: 13px;
          color: var(--an-muted);
        }
        .watchdog-pill:hover,
        .watchdog-pill[aria-expanded="true"] {
          border-color: var(--an-primary);
          background: color-mix(in srgb, var(--an-primary) 18%, var(--an-bg));
        }
        .watchdog-tip-popover {
          position: absolute;
          top: calc(100% - 2px);
          inset-inline-end: 14px;
          z-index: 8;
          width: min(300px, calc(100% - 28px));
          padding: 10px 12px;
          border-radius: 10px;
          background: var(--an-bg);
          border: 1px solid var(--an-border);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
          font-size: 11.5px;
          line-height: 1.45;
          color: var(--an-text);
          box-sizing: border-box;
        }
        .watchdog-tip-title {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          font-weight: 600;
          margin-bottom: 4px;
          color: var(--an-text);
        }
        .watchdog-tip-body {
          color: var(--an-muted);
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .watchdog-tip-body strong {
          color: var(--an-text);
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
          gap: 8px;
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
          gap: 6px;
          padding-inline-start: 8px;
          border-inline-start: 3px solid var(--layer-accent);
          border-radius: 2px;
          min-width: 0;
        }
        .layer-block + .layer-block {
          margin-top: 4px;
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
          font-size: 11.5px;
          font-weight: 600;
          padding: 2px 7px;
          border-radius: 999px;
          background: color-mix(in srgb, var(--layer-accent, var(--an-primary)) 15%, var(--an-bg));
          border: 1px solid color-mix(in srgb, var(--layer-accent, var(--an-primary)) 34%, transparent);
          color: var(--an-text);
          white-space: nowrap;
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
          gap: 5px;
          border: 1px solid var(--an-border);
          background: var(--an-bg);
          color: var(--an-text);
          border-radius: 999px;
          padding: 4px 9px;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
        }
        .choice-btn ha-icon {
          --mdc-icon-size: 14px;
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
        .slider-row {
          display: grid;
          grid-template-columns: minmax(76px, auto) 1fr auto;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }
        .slider-label {
          font-size: 12px;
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
          padding: 6px 11px;
          min-height: 32px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          border: 1px solid transparent;
          transition: opacity 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
        }
        .icon-btn {
          padding: 6px 9px;
          background: var(--an-bg);
          border-color: var(--an-border);
          color: var(--an-text);
        }
        .icon-btn:hover,
        .btn-secondary:hover {
          border-color: var(--an-primary);
          color: var(--an-primary);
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
        .choice-btn:focus-visible,
        .icon-btn:focus-visible,
        .preview-btn:focus-visible,
        .watchdog-pill:focus-visible,
        .btn-primary:focus-visible,
        .btn-secondary:focus-visible,
        .btn-danger:focus-visible,
        .chip-stop-btn:focus-visible,
        .speaker-chip-name:focus-visible,
        select.compact-select:focus-visible,
        input[type="range"]:focus-visible,
        .settings-gear-btn:focus-visible,
        .drawer-close-btn:focus-visible {
          outline: 2px solid var(--an-primary);
          outline-offset: 2px;
        }
        .settings-gear-btn {
          position: absolute;
          top: 10px;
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
              <path d="M0,118 C68,90 132,138 200,110 C268,84 332,132 400,104 L400,180 L0,180 Z" fill="var(--an-layer-1)" opacity="0.18"/>
              <path d="M0,118 C68,90 132,138 200,110 C268,84 332,132 400,104" fill="none" stroke="var(--an-layer-1)" stroke-width="2.5" opacity="0.85"/>
              <path d="M0,96 C58,64 118,122 192,86 C264,52 336,114 400,82" fill="none" stroke="var(--an-layer-2)" stroke-width="2.4" opacity="0.85"/>
              <path d="M18,58 Q98,36 184,58 T382,54" fill="none" stroke="var(--an-layer-3)" stroke-width="2.2" opacity="0.8"/>
            </svg>
            <div class="picker-badge" data-role="picker-title">Aether Noise</div>
          </div>

          <div class="console-shell" data-role="console-shell">
            <header class="header-bar" data-role="header-bar">
              <div class="title-group">
                <ha-icon class="station-icon" icon="mdi:waveform" aria-hidden="true"></ha-icon>
                <span class="title-text" data-role="title-text"></span>
              </div>
              <div class="status-pill" data-role="status-pill" data-status="dormant">
                <span class="status-dot"></span>
                <span data-role="status-label">Dormant</span>
              </div>
            </header>

            <div class="visualizer-wrap" data-role="visualizer-wrap">
              <canvas data-role="canvas"></canvas>
              <div class="visualizer-legend" aria-hidden="true">
                <span class="legend-chip" data-role="legend-layer-1">
                  <span class="legend-dot" data-layer="1"></span>
                  <span>1·Bed</span>
                </span>
                <span class="legend-chip" data-role="legend-layer-2">
                  <span class="legend-dot" data-layer="2"></span>
                  <span>2·Nature</span>
                </span>
                <span class="legend-chip" data-role="legend-layer-3">
                  <span class="legend-dot" data-layer="3"></span>
                  <span>3·Freq</span>
                </span>
              </div>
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

              <div
                class="watchdog-tip-popover"
                data-role="watchdog-tip"
                role="region"
                aria-label="Stream Watchdog Explanation"
                hidden
              >
                <div class="watchdog-tip-title">
                  <span>Stream Watchdog (<span data-role="watchdog-tip-mode">Strict</span>)</span>
                </div>
                <div class="watchdog-tip-body">
                  <span>Monitors active local LAN speaker streams and silently reconnects dropped Wi-Fi or Cast sessions.</span>
                  <span><strong>Strict:</strong> Recovers unexpected drops while letting voice ("Hey Google, stop") or physical stop end playback cleanly.</span>
                  <span><strong>Aggressive:</strong> Always restarts playback after any drop or external stop until stopped in Home Assistant.</span>
                </div>
              </div>
            </div>

            <div class="console-scroll">
              <section class="section-card" aria-label="Three Layer Sleep Mixer">
                <div class="layer-block" data-layer="1">
                  <div class="row-between">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>1. Masking Bed</span>
                    </span>
                    <span class="metric-pill" data-role="warmth-badge">65%</span>
                  </div>
                  <div class="pill-group" data-role="base-type-pills"></div>
                  <div class="slider-row">
                    <label class="slider-label" for="an-warmth">Warmth</label>
                    <input id="an-warmth" type="range" min="0" max="100" step="1" data-role="warmth-slider" aria-label="Warmth" />
                    <span class="metric-pill" data-role="alpha-badge">α 1.43</span>
                  </div>
                </div>

                <div class="layer-block" data-layer="2">
                  <div class="row-between">
                    <span class="section-label">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>2. Organic Nature</span>
                    </span>
                    <span class="metric-pill" data-role="nature-badge">35%</span>
                  </div>
                  <div class="pill-group" data-role="nature-pills"></div>
                  <div class="slider-row">
                    <label class="slider-label" for="an-nature-mix">Nature Mix</label>
                    <input id="an-nature-mix" type="range" min="0" max="100" step="1" data-role="nature-slider" aria-label="Nature Mix" />
                    <span class="metric-pill" data-role="nature-layer-badge">Ocean</span>
                  </div>
                </div>

                <div class="layer-block" data-layer="3">
                  <div class="row-between">
                    <label class="section-label" for="an-sleep-freq">
                      <span class="layer-swatch" aria-hidden="true"></span>
                      <span>3. Monaural Frequency (25% Cap)</span>
                    </label>
                    <span class="metric-pill" data-role="freq-badge">15.0%</span>
                  </div>
                  <div class="speaker-grid">
                    <select id="an-sleep-freq" class="compact-select" data-role="freq-select" aria-label="Monaural Sleep Frequency"></select>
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
                  <div class="slider-row">
                    <label class="slider-label" for="an-freq-level">Level</label>
                    <input id="an-freq-level" type="range" min="0" max="25" step="0.5" data-role="freq-slider" aria-label="Monaural Frequency Level" />
                    <span class="metric-pill">Max 25%</span>
                  </div>
                </div>
                <div class="slider-row" style="margin-top:4px;padding-top:6px;border-top:1px solid color-mix(in srgb, var(--an-border) 55%, transparent);">
                  <label class="slider-label" for="an-drift">Telemetry</label>
                  <input id="an-drift" type="range" min="0" max="100" step="1" data-role="drift-slider" aria-label="Telemetry Drift" />
                  <span class="metric-pill" data-role="drift-badge">40%</span>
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

              <div class="diag-strip" data-role="diag-strip">
                <span data-role="diag-seed">Seed: --</span>
                <span data-role="diag-buffer">Buffer: 0.0 s</span>
                <span data-role="diag-reconnects">Reconnects: 0</span>
              </div>
            </div>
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

  _populateStaticChoiceControls() {
    const baseGroup = this.shadowRoot.querySelector('[data-role="base-type-pills"]');
    for (const item of BASE_TYPE_CHOICES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-btn";
      btn.dataset.choiceValue = item.value;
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
      btn.addEventListener("click", () => {
        this._triggerLayerHighlight(1);
        this._queueMixerPatch({ base_type: item.value });
      });
      baseGroup.appendChild(btn);
    }

    const natureGroup = this.shadowRoot.querySelector('[data-role="nature-pills"]');
    for (const item of NATURE_LAYER_CHOICES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-btn";
      btn.dataset.choiceValue = item.value;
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
      btn.addEventListener("click", () => {
        this._triggerLayerHighlight(2);
        this._queueMixerPatch({ nature_layer: item.value });
      });
      natureGroup.appendChild(btn);
    }

    const freqSelect = this.shadowRoot.querySelector('[data-role="freq-select"]');
    for (const item of SLEEP_FREQ_CHOICES) {
      const opt = document.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      freqSelect.appendChild(opt);
    }

    const durSelect = this.shadowRoot.querySelector('[data-role="duration-select"]');
    for (const item of DURATION_CHOICES) {
      const opt = document.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      durSelect.appendChild(opt);
    }
    durSelect.value = this._selectedDuration;
  }

  _toggleWatchdogTip(open) {
    this._watchdogTipOpen = Boolean(open);
    const pill = this.shadowRoot?.querySelector('[data-role="watchdog-pill"]');
    const popover = this.shadowRoot?.querySelector('[data-role="watchdog-tip"]');
    if (pill) {
      pill.setAttribute("aria-expanded", String(this._watchdogTipOpen));
    }
    if (popover) {
      popover.hidden = !this._watchdogTipOpen;
    }
  }

  _bindInteractiveEvents() {
    const gearBtn = this.shadowRoot.querySelector('[data-role="settings-gear"]');
    const closeBtn = this.shadowRoot.querySelector('[data-role="settings-close"]');
    const backdrop = this.shadowRoot.querySelector('[data-role="drawer-backdrop"]');
    const watchdogPill = this.shadowRoot.querySelector('[data-role="watchdog-pill"]');
    const watchdogTip = this.shadowRoot.querySelector('[data-role="watchdog-tip"]');

    gearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (gearBtn.hidden) return;
      this._toggleWatchdogTip(false);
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

    watchdogPill.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleWatchdogTip(!this._watchdogTipOpen);
    });
    watchdogTip.addEventListener("click", (ev) => {
      ev.stopPropagation();
    });
    this.shadowRoot.addEventListener("click", () => {
      if (this._watchdogTipOpen) {
        this._toggleWatchdogTip(false);
      }
    });

    this.shadowRoot.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        if (this._watchdogTipOpen) {
          ev.stopPropagation();
          this._toggleWatchdogTip(false);
        } else if (this._drawerOpen) {
          ev.stopPropagation();
          this._toggleDrawer(false);
        }
      }
    });

    const bindRange = (role, paramKey, layerIdx, capWarnAt = null) => {
      const slider = this.shadowRoot.querySelector(`[data-role="${role}"]`);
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
        this._queueMixerPatch({ [paramKey]: val });
      });
    };

    bindRange("warmth-slider", "warmth", 1);
    bindRange("nature-slider", "nature_mix", 2);
    bindRange("freq-slider", "frequency_level", 3, 25);
    bindRange("drift-slider", "telemetry_drift", 1);

    const freqSelect = this.shadowRoot.querySelector('[data-role="freq-select"]');
    freqSelect.addEventListener("change", () => {
      this._haptic("selection");
      this._triggerLayerHighlight(3);
      this._queueMixerPatch({ sleep_frequency: freqSelect.value });
    });

    const speakerSelect = this.shadowRoot.querySelector('[data-role="speaker-select"]');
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

    if (this.shadowRoot.activeElement !== select) {
      select.replaceChildren(...options);
      select.value = preferred;
    }
  }

  _syncControlsFromStation() {
    if (!this._domBuilt) return;
    const st = this._station || DEFAULT_STATION_STATE;
    const locked = this._isControlLockedForCaller();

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

    for (const btn of this.shadowRoot.querySelectorAll('[data-role="base-type-pills"] .choice-btn')) {
      btn.setAttribute("aria-pressed", String(btn.dataset.choiceValue === st.base_type));
      btn.disabled = locked;
    }
    for (const btn of this.shadowRoot.querySelectorAll('[data-role="nature-pills"] .choice-btn')) {
      btn.setAttribute("aria-pressed", String(btn.dataset.choiceValue === st.nature_layer));
      btn.disabled = locked;
    }

    const syncInput = (role, val) => {
      const el = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (!el) return;
      el.disabled = locked;
      if (this.shadowRoot.activeElement !== el) {
        el.value = String(val);
      }
    };

    syncInput("warmth-slider", st.warmth);
    syncInput("nature-slider", st.nature_mix);
    syncInput("freq-slider", Math.min(25, Number(st.frequency_level) || 0));
    syncInput("drift-slider", st.telemetry_drift);
    syncInput("freq-select", st.sleep_frequency);

    const setBadge = (role, text) => {
      const el = this.shadowRoot.querySelector(`[data-role="${role}"]`);
      if (el) el.textContent = text;
    };

    const natureChoice = NATURE_LAYER_CHOICES.find((c) => c.value === st.nature_layer);
    const isAggressive = st.watchdog_mode === "aggressive";
    const watchdogLabel = isAggressive ? "Aggressive" : "Strict";
    setBadge("warmth-badge", `${Math.round(Number(st.warmth) || 0)}%`);
    setBadge("alpha-badge", `α ${Number(st.noise_alpha ?? 1.43).toFixed(2)}`);
    setBadge("nature-badge", `${Math.round(Number(st.nature_mix) || 0)}%`);
    setBadge("nature-layer-badge", natureChoice ? natureChoice.label : "Ocean");

    const leg2 = this.shadowRoot.querySelector('[data-role="legend-layer-2"]');
    if (leg2) {
      leg2.dataset.muted = String(st.nature_layer === "none" || (Number(st.nature_mix) || 0) <= 0);
    }
    const leg3 = this.shadowRoot.querySelector('[data-role="legend-layer-3"]');
    if (leg3) {
      leg3.dataset.muted = String(
        st.sleep_frequency === "off" || (Number(st.frequency_level) || 0) <= 0
      );
    }
    setBadge("drift-badge", `${Math.round(Number(st.telemetry_drift) || 0)}%`);
    setBadge("freq-badge", `${Number(st.frequency_level || 0).toFixed(1)}%`);
    setBadge("watchdog-badge", watchdogLabel);
    setBadge("watchdog-tip-mode", watchdogLabel);

    const watchdogPill = this.shadowRoot.querySelector('[data-role="watchdog-pill"]');
    if (watchdogPill) {
      const tipSummary = isAggressive
        ? "Stream Watchdog: Aggressive (Always Recover) — Automatically restarts playback after any drop or external stop until stopped from Home Assistant. Click for details."
        : "Stream Watchdog: Strict (Voice-Stop Friendly) — Auto-reconnects dropped Wi-Fi/Cast streams while letting 'Hey Google, stop' or physical stop end playback cleanly. Click for details.";
      watchdogPill.title = tipSummary;
      watchdogPill.setAttribute("aria-label", tipSummary);
    }

    setBadge("diag-seed", `Seed: ${st.daily_seed ? `#${st.daily_seed}` : "Auto"}`);
    setBadge(
      "diag-buffer",
      `Buffer: ${Number(st.buffer_seconds || 0).toFixed(1)} s${
        st.lifeboat_active ? " (Lifeboat)" : ""
      }`
    );
    setBadge("diag-reconnects", `Reconnects: ${Number(st.watchdog_reconnects) || 0}`);

    const previewBtn = this.shadowRoot.querySelector('[data-role="preview-btn"]');
    if (previewBtn) {
      previewBtn.disabled = locked;
    }
    const rerollBtn = this.shadowRoot.querySelector('[data-role="reroll-btn"]');
    if (rerollBtn) {
      rerollBtn.disabled = locked;
    }
    const startBtn = this.shadowRoot.querySelector('[data-role="start-btn"]');
    if (startBtn) {
      startBtn.disabled = locked;
    }
    const randomBtn = this.shadowRoot.querySelector('[data-role="random-btn"]');
    if (randomBtn) {
      randomBtn.disabled = locked;
    }
    const stopAllBtn = this.shadowRoot.querySelector('[data-role="stop-all-btn"]');
    if (stopAllBtn) {
      stopAllBtn.disabled = locked || !st.is_broadcasting;
    }

    this._renderSubscriberChips();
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

    this._applyConfigToView();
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
    if (visWrap) {
      visWrap.hidden = !this._config.show_visualizer;
    }

    const diagStrip = this.shadowRoot.querySelector('[data-role="diag-strip"]');
    if (diagStrip) {
      diagStrip.hidden = !this._config.show_diagnostics;
    }

    this._syncDefaultSpeakerFromConfig();
    this._syncSpeakerSelectOptions();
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
      const height = Math.max(1, Math.floor((rect.height || 66) * dpr));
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
    const playing = Boolean(st.is_broadcasting || this._previewPlaying);
    const energized = playing || hlLayer > 0;
    const speed = playing ? 1.55 : hlLayer > 0 ? 1.15 : 0.42;
    this._wavePhase = (this._wavePhase + dt * speed) % (Math.PI * 240);

    const w = canvas.width || 300;
    const h = canvas.height || 66;
    const dpr = Math.max(1, h / 66);
    const { bg, muted, isDark, layer1, layer2, layer3 } = this._cachedThemeColors;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const warmthNorm = Math.max(0, Math.min(1, (Number(st.warmth) ?? 65) / 100));
    const driftNorm = Math.max(0, Math.min(1, (Number(st.telemetry_drift) ?? 40) / 100));
    const natureOff = st.nature_layer === "none" || (Number(st.nature_mix) || 0) <= 0;
    const natureNorm = natureOff
      ? 0
      : Math.max(0, Math.min(1, (Number(st.nature_mix) ?? 35) / 100));
    const freqOff = st.sleep_frequency === "off" || (Number(st.frequency_level) || 0) <= 0;
    const freqNorm = freqOff
      ? 0
      : Math.max(0, Math.min(1, (Number(st.frequency_level) ?? 0) / 25));

    const steps = 96;
    const ph = this._wavePhase;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // =========================================================================
    // LAYER 1 (Cyan): Base Masking Bed — Warmth spectral slope + Fan harmonics
    // =========================================================================
    const yBaseCenter = h * 0.72;
    // As Nature Mix approaches 100%, Layer 1 gently yields headroom just like equal-power DSP
    const baseMixWeight = natureOff ? 1.0 : 0.35 + 0.65 * Math.cos(natureNorm * Math.PI * 0.5);
    const baseAmp =
      h * (0.09 + 0.14 * warmthNorm) * baseMixWeight * (energized ? 1.0 : 0.78);
    // Low warmth (0%) = bright dense high-frequency texture; High warmth (100%) = wide smooth bass rollers
    const baseCycles = 5.2 - 3.5 * warmthNorm;
    const brightJitterAmp = h * 0.045 * (1.0 - warmthNorm) * baseMixWeight;
    const hasFan = st.base_type === "box_fan" || st.base_type === "noise_fan_blend";
    const fanScale = st.base_type === "box_fan" ? 1.0 : st.base_type === "noise_fan_blend" ? 0.6 : 0.0;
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
          0.058 *
          fanScale *
          baseMixWeight
        : 0;
      const y = Math.max(h * 0.16, Math.min(h * 0.96, yBaseCenter + mainRoll + trebleGrain + fanBlade));
      l1Points[i] = [x, y];
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= steps; i++) {
      ctx.lineTo(l1Points[i][0], l1Points[i][1]);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    const grad1 = ctx.createLinearGradient(0, h * 0.35, 0, h);
    grad1.addColorStop(0, layer1);
    grad1.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad1;
    ctx.globalAlpha = hlLayer === 1 ? 0.36 : energized ? 0.25 : 0.16;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      if (i === 0) ctx.moveTo(l1Points[i][0], l1Points[i][1]);
      else ctx.lineTo(l1Points[i][0], l1Points[i][1]);
    }
    ctx.strokeStyle = layer1;
    ctx.globalAlpha = hlLayer === 1 ? 1.0 : energized ? 0.92 : 0.72;
    ctx.lineWidth = (hlLayer === 1 ? 3.0 : 2.15) * dpr;
    if (hlLayer === 1) {
      ctx.shadowColor = layer1;
      ctx.shadowBlur = 8 * dpr;
    }
    ctx.stroke();
    ctx.restore();

    // =========================================================================
    // LAYER 2 (Emerald): Organic Nature — Ocean Surf, Rain Patter, Thunder, Wind
    // =========================================================================
    const yNatureCenter = h * 0.52;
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
      const nAmp = h * (0.04 + 0.23 * natureNorm) * (energized ? 1.0 : 0.82);
      const nMode = st.nature_layer;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * w;
        let offset = 0;
        if (nMode === "ocean") {
          // Steep breaking surf crests + long receding beach troughs
          const theta = u * Math.PI * 3.2 - ph * 1.05;
          const skewed = Math.sin(theta + 0.62 * Math.sin(theta));
          const foam = Math.pow(Math.max(0, skewed), 2.4) * Math.sin(u * 74 - ph * 4.8) * 0.22;
          offset = -(skewed * 0.85 + foam) * nAmp;
        } else if (nMode === "rain" || nMode === "rain_thunder") {
          // Lively multi-droplet pitter-patter ripples (+ rolling low thunder swell)
          const shower = Math.sin(u * Math.PI * 2.4 - ph * 0.7) * 0.25;
          const drops =
            Math.sin(u * 58 + ph * 5.2) * 0.36 +
            Math.cos(u * 97 - ph * 6.9) * 0.28 +
            Math.sin(u * 141 + ph * 8.3) * 0.18;
          let thunder = 0;
          if (nMode === "rain_thunder") {
            const rumbleEnv = Math.pow(0.5 + 0.5 * Math.sin(ph * 0.55 - u * 1.8), 4.0);
            thunder = Math.sin(u * Math.PI * 5.0 + ph * 2.3) * rumbleEnv * 0.68;
          }
          offset = (shower + drops + thunder) * nAmp;
        } else if (nMode === "wind") {
          // Sweeping variable-frequency resonant wind gusts with calm valleys
          const gustEnv = Math.pow(
            0.5 + 0.5 * Math.sin(u * Math.PI * 2.1 - ph * 0.88),
            1.7
          );
          const sweepPhase = u * Math.PI * (3.0 + 4.5 * gustEnv) - ph * 1.65;
          offset = Math.sin(sweepPhase) * (0.18 + 0.88 * gustEnv) * nAmp;
        }
        const y = Math.max(h * 0.1, Math.min(h * 0.94, yNatureCenter + offset));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = layer2;
      ctx.globalAlpha = hlLayer === 2 ? 1.0 : energized ? 0.94 : 0.76;
      ctx.lineWidth = (hlLayer === 2 ? 3.1 : 2.25) * dpr;
      if (hlLayer === 2) {
        ctx.shadowColor = layer2;
        ctx.shadowBlur = 8 * dpr;
      }
      ctx.stroke();
    }
    ctx.restore();

    // =========================================================================
    // LAYER 3 (Violet-Magenta): Monaural Sleep Frequency (Hard-Capped <= 25%)
    // =========================================================================
    const yFreqCenter = h * 0.28;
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
      const fAmp = h * (0.03 + 0.16 * freqNorm) * (energized ? 1.0 : 0.84);
      const fMode = st.sleep_frequency;

      if (fMode === "warm_drone") {
        // Dual-harmonic fifth chord ribbon (1x carrier + 1.5x fifth harmonic)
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
          ctx.lineWidth = (hlLayer === 3 ? 2.9 : 2.1) * wMul * dpr;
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
            // Faster 5.5 Hz rhythmic monaural wave train
            const beat = 0.55 + 0.45 * Math.sin(u * Math.PI * 11.0 - ph * 2.6);
            offset = Math.sin(u * Math.PI * 22.0 + ph * 3.1) * beat * fAmp;
          } else if (fMode === "delta") {
            // Slower, wider 2.5 Hz deep-sleep monaural pulse
            const beat = 0.5 + 0.5 * Math.sin(u * Math.PI * 5.0 - ph * 1.25);
            offset = Math.sin(u * Math.PI * 10.0 + ph * 1.6) * beat * fAmp;
          } else if (fMode === "auto_fade_ramp") {
            // Left-to-right 45m glide from Theta -> Delta -> smooth cosine fade to silence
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
        ctx.lineWidth = (hlLayer === 3 ? 3.0 : 2.15) * dpr;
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
