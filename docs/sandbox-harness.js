/* forge-custom-sandbox */
/**
 * Aether Noise — Tailored Static GitHub Pages Home Assistant Sandbox Harness
 *
 * Runs 100% in-memory in any static browser environment (GitHub Pages / local HTTP)
 * with zero external CDN imports:
 *   1. Registers lightweight `<ha-card>`, `<hui-panel-view>`, `<ha-entity-picker>`,
 *      `<ha-icon-picker>`, and `<ha-selector>` shims + `window.loadCardHelpers()`.
 *   2. Emulates a reference-diffed Home Assistant `hass` object with 5 interactive fake entity
 *      domains (`light`, `weather` + `sun`, `sensor` + `binary_sensor`, `climate`, `media_player`),
 *      localized `formatEntity*` helpers, and `sessionStorage`-backed `frontend/*_user_data`.
 *   3. Emulates Python Custom Integration WebSocket APIs (`<domain>/get_state`, `<domain>/subscribe`,
 *      `<domain>/mutate`, `<domain>/household_users`), custom `<domain>.*` Python services, ACLs, and
 *      authenticated `/api/<domain>/image` uploads & signed URLs in memory.
 */

function deepClone(val) {
  if (val === null || typeof val !== "object") return val;
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(val);
    } catch (_) {}
  }
  return JSON.parse(JSON.stringify(val));
}

function nowIso() {
  return new Date().toISOString();
}

function escapeSandboxHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* -------------------------------------------------------------------------- */
/* 1. Lightweight `<ha-card>`, `<hui-panel-view>`, `<ha-selector>` & Helpers  */
/* -------------------------------------------------------------------------- */

const SANDBOX_MDI_PATHS = Object.freeze({
  "mdi:ceiling-light": "M8 9H16L21 16H3L8 9M11 2H13V7H11V2M12 19A3 3 0 0 0 15 16H9A3 3 0 0 0 12 19Z",
  "mdi:flash": "M7 2V13H10V22L17 10H13L17 2H7Z",
  "mdi:lightning-bolt": "M11 15H6L13 1V9H18L11 23V15Z",
  "mdi:motion-sensor":
    "M10 2A2 2 0 0 1 12 4A2 2 0 0 1 10 6A2 2 0 0 1 8 4A2 2 0 0 1 10 2M15.89 8.11C15.5 7.72 14.83 7 13.53 7H11C9.6 7 8.5 5.9 8.5 4.5H7C7 6.45 8.27 8.1 10 8.7V13.5L7.2 16.3L8.6 17.7L12 14.3V10H13.1L15.1 12H18V10.5H15.8L14.5 9.2M18.5 3.5L17.4 4.6C18.4 5.6 19 7 19 8.5H20.5C20.5 6.6 19.7 4.8 18.5 3.5M16.3 5.7L15.2 6.8C15.7 7.3 16 8 16 8.5H17.5C17.5 7.4 17 6.4 16.3 5.7Z",
  "mdi:speaker-wireless":
    "M12 12A3 3 0 0 0 9 15A3 3 0 0 0 12 18A3 3 0 0 0 15 15A3 3 0 0 0 12 12M12 20A5 5 0 0 1 7 15A5 5 0 0 1 12 10A5 5 0 0 1 17 15A5 5 0 0 1 12 20M12 4A2 2 0 0 1 14 6A2 2 0 0 1 12 8C10.89 8 10 7.1 10 6C10 4.89 10.89 4 12 4M17 2H7C5.89 2 5 2.89 5 4V20A2 2 0 0 0 7 22H17A2 2 0 0 0 19 20V4C19 2.89 18.1 2 17 2Z",
  "mdi:thermometer":
    "M15 13V5A3 3 0 0 0 9 5V13A5 5 0 1 0 15 13M12 4A1 1 0 0 1 13 5V8H11V5A1 1 0 0 1 12 4Z",
  "mdi:weather-partly-cloudy":
    "M12.74 5.47C15.1 6.5 16.35 9.03 15.92 11.46C17.19 12.56 18 14.19 18 16V16.17C19.65 16.58 21 18.14 21 20A4 4 0 0 1 17 24H6A5 5 0 0 1 1 19C1 16.36 3.06 14.22 5.65 14.03C6.63 11.67 8.95 10 11.67 10C12.35 10 13 10.11 13.62 10.31C13.86 8.7 13 7.05 11.45 6.37C9.9 5.69 8.1 6.24 7.21 7.64L5.53 6.57C7 4.24 10.03 4.29 12.74 5.47M12 2L13.09 4.26L15.5 4.63L13.75 6.34L14.18 8.75L12 7.61L9.82 8.75L10.25 6.34L8.5 4.63L10.91 4.26L12 2Z",
  "mdi:white-balance-sunny":
    "M3.55 19.09L4.96 20.5L6.76 18.71L5.34 17.29M12 6C8.69 6 6 8.69 6 12S8.69 18 12 18 18 15.31 18 12C18 8.68 15.31 6 12 6M20 13H23V11H20M17.24 18.71L19.04 20.5L20.45 19.09L18.66 17.29M20.45 5L19.04 3.6L17.24 5.39L18.66 6.81M13 1H11V4H13M6.76 5.39L4.96 3.6L3.55 5L5.34 6.81L6.76 5.39M1 13H4V11H1M13 20H11V23H13",
  "mdi:gauge":
    "M12 16A3 3 0 0 1 9 13C9 11.88 9.61 10.9 10.5 10.39L20.21 4.77L14.68 14.35C14.18 15.33 13.17 16 12 16M12 3C13.81 3 15.5 3.5 16.97 4.32L14.87 5.53C14 5.19 13 5 12 5A8 8 0 0 0 4 13C4 15.21 4.89 17.21 6.34 18.65H6.35C6.74 19.04 6.74 19.67 6.35 20.06C5.96 20.45 5.32 20.45 4.93 20.07V20.07C3.12 18.26 2 15.76 2 13A10 10 0 0 1 12 3M22 13C22 15.76 20.88 18.26 19.07 20.07V20.07C18.68 20.45 18.05 20.45 17.66 20.06C17.27 19.67 17.27 19.04 17.66 18.65V18.65C19.11 17.2 20 15.21 20 13C20 12 19.81 11 19.46 10.1L20.67 8C21.5 9.5 22 11.18 22 13Z",
  "mdi:water-percent":
    "M12 3.25C12 3.25 6 10 6 14C6 17.32 8.69 20 12 20A6 6 0 0 0 18 14C18 10 12 3.25 12 3.25M14.47 9.97L15.53 11.03L9.53 17.03L8.47 15.97M9.75 10A1.25 1.25 0 0 1 11 11.25A1.25 1.25 0 0 1 9.75 12.5A1.25 1.25 0 0 1 8.5 11.25A1.25 1.25 0 0 1 9.75 10M14.25 14.5A1.25 1.25 0 0 1 15.5 15.75A1.25 1.25 0 0 1 14.25 17A1.25 1.25 0 0 1 13 15.75A1.25 1.25 0 0 1 14.25 14.5Z",
  "mdi:battery-high":
    "M16 18H8V6H16M16.67 4H15V2H9V4H7.33A1.33 1.33 0 0 0 6 5.33V20.67C6 21.4 6.6 22 7.33 22H16.67A1.33 1.33 0 0 0 18 20.67V5.33C18 4.6 17.4 4 16.67 4M15 14H9V17H15V14M15 10H9V13H15V10Z",
  "mdi:solar-power":
    "M4 2H20L22 14H2L4 2M4.24 10H9.67L9.89 6H4.91L4.24 10M14.11 6L14.33 10H19.76L19.09 6H14.11M11.67 10H12.33L12.11 6H11.89L11.67 10M11 16H13V20H17V22H7V20H11V16Z",
  "mdi:hvac":
    "M12 2A10 10 0 1 0 22 12A10 10 0 0 0 12 2M12 4A8 8 0 0 1 19.93 11H15.82A4 4 0 0 0 13 8.18V4.07A8 8 0 0 1 12 4M11 4.07V8.18A4 4 0 0 0 8.18 11H4.07A8 8 0 0 1 11 4.07M12 10A2 2 0 1 1 10 12A2 2 0 0 1 12 10M4.07 13H8.18A4 4 0 0 0 11 15.82V19.93A8 8 0 0 1 4.07 13M13 19.93V15.82A4 4 0 0 0 15.82 13H19.93A8 8 0 0 1 13 19.93Z",
  "mdi:chart-bar": "M22 21H2V3H4V19H6V10H10V19H12V6H16V19H18V14H22V21Z",
  "mdi:chart-line": "M16 11.78L20.24 4.45L21.97 5.45L16.74 14.5L10.23 10.75L5.46 19H22V21H2V3H4V17.54L9.5 8L16 11.78Z",
  "mdi:chart-donut":
    "M13 2.05V5.08C16.39 5.57 19 8.47 19 12C19 12.9 18.82 13.75 18.5 14.54L21.12 16.07C21.68 14.83 22 13.45 22 12C22 6.82 18.05 2.55 13 2.05M12 19A7 7 0 0 1 5 12C5 8.47 7.61 5.57 11 5.08V2.05C5.94 2.55 2 6.81 2 12A10 10 0 0 0 17.66 20.24L16.05 17.57C14.9 18.47 13.5 19 12 19Z",
  "mdi:home-lightning-bolt": "M12 3L2 12H5V20H19V12H22L12 3M11.5 18V14H9L12.5 7V11H15L11.5 18Z",
  "mdi:sofa":
    "M4 11V8A3 3 0 0 1 7 5H17A3 3 0 0 1 20 8V11A2 2 0 0 1 22 13V18H20V16H4V18H2V13A2 2 0 0 1 4 11M6 8V11H18V8A1 1 0 0 0 17 7H7A1 1 0 0 0 6 8Z",
  "mdi:cart-outline":
    "M17 18A2 2 0 0 1 19 20A2 2 0 0 1 17 22C15.89 22 15 21.1 15 20C15 18.89 15.89 18 17 18M1 2H4.27L5.21 4H20A1 1 0 0 1 21 5C21 5.17 20.95 5.34 20.88 5.5L17.3 11.97C16.96 12.58 16.3 13 15.55 13H8.1L7.2 14.63L7.17 14.75A0.25 0.25 0 0 0 7.42 15H19V17H7C5.89 17 5 16.1 5 15C5 14.65 5.09 14.32 5.24 14.04L6.6 11.59L3 4H1V2M7 18A2 2 0 0 1 9 20A2 2 0 0 1 7 22C5.89 22 5 21.1 5 20C5 18.89 5.89 18 7 18M16 11L18.78 6H6.14L8.5 11H16Z",
});

function inferSandboxEntityIcon(entityId, stateObj) {
  const explicit = stateObj?.attributes?.icon;
  if (explicit && SANDBOX_MDI_PATHS[explicit]) return explicit;
  const domain = String(entityId || "").split(".")[0];
  const dc = String(stateObj?.attributes?.device_class || "").toLowerCase();
  if (domain === "light") return "mdi:ceiling-light";
  if (domain === "weather") return "mdi:weather-partly-cloudy";
  if (domain === "sun") return "mdi:white-balance-sunny";
  if (domain === "climate" || dc === "temperature") return "mdi:thermometer";
  if (domain === "media_player") return "mdi:speaker-wireless";
  if (domain === "binary_sensor" || dc === "occupancy" || dc === "motion") return "mdi:motion-sensor";
  if (dc === "power") return "mdi:flash";
  if (dc === "energy") return "mdi:solar-power";
  if (dc === "humidity") return "mdi:water-percent";
  if (dc === "battery") return "mdi:battery-high";
  return "mdi:gauge";
}

function renderSandboxMdiSvg(iconName) {
  const path = SANDBOX_MDI_PATHS[iconName] || SANDBOX_MDI_PATHS["mdi:gauge"];
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

function formatSandboxEntityPreview(hass, stateObj) {
  if (!stateObj) return "";
  const domain = String(stateObj.entity_id || "").split(".")[0];
  const attrs = stateObj.attributes || {};
  const unit = attrs.unit_of_measurement || attrs.temperature_unit || "";
  if (domain === "climate" && attrs.current_temperature !== undefined) {
    return `${attrs.current_temperature} ${unit || hass?.config?.unit_system?.temperature || "°C"}`;
  }
  if (domain === "weather" && attrs.temperature !== undefined) {
    return `${stateObj.state} · ${attrs.temperature}${unit || "°C"}`;
  }
  if (domain === "light") {
    if (stateObj.state === "on" && attrs.brightness !== undefined) {
      return `on · ${Math.round((Number(attrs.brightness) / 255) * 100)}%`;
    }
    return String(stateObj.state || "");
  }
  if (domain === "sun" && attrs.elevation !== undefined) {
    return `${attrs.elevation}°`;
  }
  if (typeof hass?.formatEntityState === "function") {
    try {
      return hass.formatEntityState(stateObj);
    } catch (_) {}
  }
  return unit ? `${stateObj.state} ${unit}` : String(stateObj.state ?? "");
}

const SANDBOX_COMBO_STYLES = `
  :host {
    display: block;
    width: 100%;
    box-sizing: border-box;
    font-family: var(--ha-font-family-body, system-ui, -apple-system, sans-serif);
    color: var(--primary-text-color, #212121);
  }
  .sbx-picker-label {
    display: block;
    font-size: 12px;
    font-weight: 500;
    color: var(--secondary-text-color, #616161);
    margin-bottom: 4px;
  }
  .sbx-picker-label[hidden] {
    display: none;
  }
  .sbx-combo {
    position: relative;
    width: 100%;
  }
  .sbx-combo-wrap {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
  }
  input[type="text"],
  input[type="number"],
  textarea,
  select {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 52px 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--input-idle-line-color, var(--divider-color, rgba(0, 0, 0, 0.24)));
    background: var(--ha-card-background, var(--card-background-color, #ffffff));
    color: var(--primary-text-color, #212121);
    font-family: inherit;
    font-size: 12.5px;
    outline: none;
  }
  input[type="number"],
  textarea,
  select {
    padding-inline-end: 10px;
  }
  input:focus,
  textarea:focus,
  select:focus {
    border-color: var(--primary-color, #03a9f4);
  }
  input:focus-visible,
  textarea:focus-visible,
  select:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  input:disabled,
  textarea:disabled,
  select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .sbx-combo-actions {
    position: absolute;
    inset-inline-end: 4px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .sbx-combo-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--secondary-text-color, #616161);
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
  }
  .sbx-combo-btn:hover {
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.06));
    color: var(--primary-text-color, #212121);
  }
  .sbx-combo-btn[hidden] {
    display: none;
  }
  .sbx-combo-menu {
    display: none;
    position: absolute;
    top: calc(100% + 4px);
    inset-inline: 0;
    max-height: 220px;
    overflow-y: auto;
    z-index: 90;
    padding: 4px;
    border-radius: 9px;
    border: 1px solid var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.18)));
    background: var(--ha-card-background, var(--card-background-color, #ffffff));
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
  }
  .sbx-combo-menu[data-open="true"] {
    display: block;
  }
  .sbx-combo-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
    color: var(--primary-text-color, #212121);
  }
  .sbx-combo-opt:hover,
  .sbx-combo-opt[data-active="true"] {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 15%, transparent);
  }
  .sbx-combo-opt[data-selected="true"] {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .sbx-combo-opt-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .sbx-combo-opt-icon {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--state-icon-color, var(--primary-color, #03a9f4));
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .sbx-combo-opt-icon svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
  }
  .sbx-combo-opt-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .sbx-combo-opt-title {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sbx-combo-opt-sub {
    font-size: 10.5px;
    color: var(--secondary-text-color, #616161);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sbx-combo-opt-badge {
    font-size: 10.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.08));
    color: var(--secondary-text-color, #616161);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .sbx-combo-empty {
    padding: 8px 10px;
    font-size: 11.5px;
    color: var(--secondary-text-color, #616161);
  }
  .sbx-helper {
    margin-top: 3px;
    font-size: 11px;
    color: var(--secondary-text-color, #616161);
  }
  .sbx-helper[hidden] {
    display: none;
  }
`;

if (!customElements.get("ha-card")) {
  class ForgeSandboxHaCard extends HTMLElement {
    static get observedAttributes() {
      return ["header", "outlined"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            background: var(--ha-card-background, var(--card-background-color, #ffffff));
            box-shadow: var(--ha-card-box-shadow, 0 2px 6px rgba(0, 0, 0, 0.08));
            box-sizing: border-box;
            border-radius: var(--ha-card-border-radius, 12px);
            color: var(--primary-text-color, #212121);
            display: block;
            transition: all 0.2s ease-out;
            position: relative;
            border-width: var(--ha-card-border-width, 1px);
            border-style: solid;
            border-color: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
          }
          .card-header {
            color: var(--ha-card-header-color, var(--primary-text-color, #212121));
            font-family: var(--ha-card-header-font-family, inherit);
            font-size: var(--ha-card-header-font-size, 22px);
            font-weight: 500;
            letter-spacing: -0.012em;
            line-height: 28px;
            padding: 16px 16px 8px;
            display: none;
          }
          :host([header]) .card-header {
            display: block;
          }
        </style>
        <div class="card-header" part="header"></div>
        <slot></slot>
      `;
    }

    connectedCallback() {
      this._syncHeader();
    }

    attributeChangedCallback() {
      this._syncHeader();
    }

    _syncHeader() {
      const el = this.shadowRoot?.querySelector(".card-header");
      if (!el) return;
      const text = this.getAttribute("header") || "";
      el.textContent = text;
      el.style.display = text ? "block" : "none";
    }
  }
  customElements.define("ha-card", ForgeSandboxHaCard);
}

if (!customElements.get("hui-panel-view")) {
  class ForgeSandboxPanelView extends HTMLElement {
    constructor() {
      super();
      this.isPanel = true;
    }
  }
  customElements.define("hui-panel-view", ForgeSandboxPanelView);
}

if (!customElements.get("ha-entity-picker")) {
  class ForgeSandboxHaEntityPicker extends HTMLElement {
    static get isForgeSandboxShim() {
      return true;
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._hass = null;
      this._value = "";
      this._label = "";
      this._placeholder = "Search or select entity...";
      this._helper = "";
      this._disabled = false;
      this._required = false;
      this._allowCustomEntity = true;
      this._includeDomains = null;
      this._excludeDomains = null;
      this._includeDeviceClasses = null;
      this._entityFilter = null;
      this._isOpen = false;
      this._isFiltering = false;
      this._activeIdx = -1;
      this._options = [];
      this._buildDOM();
    }

    set hass(v) {
      this._hass = v;
      if (this._isOpen) this._renderOptions();
    }
    get hass() {
      return this._hass;
    }

    set value(v) {
      this._value = v === null || v === undefined ? "" : String(v);
      this._syncInput();
    }
    get value() {
      return this._value;
    }

    set label(v) {
      this._label = v ? String(v) : "";
      this._syncMeta();
    }
    get label() {
      return this._label;
    }

    set placeholder(v) {
      this._placeholder = v ? String(v) : "Search or select entity...";
      this._syncMeta();
    }
    get placeholder() {
      return this._placeholder;
    }

    set helper(v) {
      this._helper = v ? String(v) : "";
      this._syncMeta();
    }
    get helper() {
      return this._helper;
    }

    set disabled(v) {
      this._disabled = Boolean(v);
      this._syncMeta();
    }
    get disabled() {
      return this._disabled;
    }

    set required(v) {
      this._required = Boolean(v);
    }
    get required() {
      return this._required;
    }

    set allowCustomEntity(v) {
      this._allowCustomEntity = v !== false;
    }
    get allowCustomEntity() {
      return this._allowCustomEntity;
    }

    set includeDomains(v) {
      this._includeDomains = Array.isArray(v) ? v : v ? [String(v)] : null;
      if (this._isOpen) this._renderOptions();
    }
    get includeDomains() {
      return this._includeDomains;
    }

    set excludeDomains(v) {
      this._excludeDomains = Array.isArray(v) ? v : v ? [String(v)] : null;
      if (this._isOpen) this._renderOptions();
    }
    get excludeDomains() {
      return this._excludeDomains;
    }

    set includeDeviceClasses(v) {
      this._includeDeviceClasses = Array.isArray(v) ? v : v ? [String(v)] : null;
      if (this._isOpen) this._renderOptions();
    }
    get includeDeviceClasses() {
      return this._includeDeviceClasses;
    }

    set entityFilter(fn) {
      this._entityFilter = typeof fn === "function" ? fn : null;
      if (this._isOpen) this._renderOptions();
    }
    get entityFilter() {
      return this._entityFilter;
    }

    _buildDOM() {
      this.shadowRoot.innerHTML = `
        <style>${SANDBOX_COMBO_STYLES}</style>
        <label class="sbx-picker-label" hidden></label>
        <div class="sbx-combo">
          <div class="sbx-combo-wrap">
            <input
              type="text"
              role="combobox"
              autocomplete="off"
              spellcheck="false"
              aria-autocomplete="list"
              aria-expanded="false"
              aria-label="Entity"
            />
            <div class="sbx-combo-actions">
              <button type="button" class="sbx-combo-btn" data-role="clear" aria-label="Clear entity" tabindex="-1" hidden>&times;</button>
              <button type="button" class="sbx-combo-btn" data-role="toggle" aria-label="Toggle entity list" tabindex="-1">&#9662;</button>
            </div>
          </div>
          <div class="sbx-combo-menu" role="listbox" data-open="false"></div>
        </div>
        <div class="sbx-helper" hidden></div>
      `;

      this._labelEl = this.shadowRoot.querySelector(".sbx-picker-label");
      this._inputEl = this.shadowRoot.querySelector("input");
      this._clearBtn = this.shadowRoot.querySelector('[data-role="clear"]');
      this._toggleBtn = this.shadowRoot.querySelector('[data-role="toggle"]');
      this._menuEl = this.shadowRoot.querySelector(".sbx-combo-menu");
      this._helperEl = this.shadowRoot.querySelector(".sbx-helper");

      this._syncMeta();
      this._syncInput();

      this._inputEl.addEventListener("focus", () => {
        if (!this._disabled) this._openMenu(false);
      });
      this._inputEl.addEventListener("click", () => {
        if (!this._disabled && !this._isOpen) this._openMenu(false);
      });
      this._inputEl.addEventListener("input", () => {
        const trimmed = this._inputEl.value.trim();
        this._clearBtn.hidden = !trimmed || this._disabled;
        this._activeIdx = 0;
        this._openMenu(true);
        if (trimmed === "") {
          this._commit("");
        } else if (this._hass?.states?.[trimmed]) {
          this._commit(trimmed, false);
        }
      });
      this._inputEl.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          if (!this._isOpen) this._openMenu(this._isFiltering);
          if (this._options.length > 0) {
            this._activeIdx = (this._activeIdx + 1) % this._options.length;
            this._renderOptions();
            this._menuEl.querySelector(`[data-opt-idx="${this._activeIdx}"]`)?.scrollIntoView({ block: "nearest" });
          }
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          if (!this._isOpen) this._openMenu(this._isFiltering);
          if (this._options.length > 0) {
            this._activeIdx = this._activeIdx <= 0 ? this._options.length - 1 : this._activeIdx - 1;
            this._renderOptions();
            this._menuEl.querySelector(`[data-opt-idx="${this._activeIdx}"]`)?.scrollIntoView({ block: "nearest" });
          }
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          if (this._isOpen && this._activeIdx >= 0 && this._options[this._activeIdx]) {
            this._commit(this._options[this._activeIdx].entityId);
          } else if (this._allowCustomEntity) {
            this._commit(this._inputEl.value.trim());
          }
        } else if (ev.key === "Escape" && this._isOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          this._isFiltering = false;
          this._syncInput();
          this._closeMenu();
        }
      });
      this._inputEl.addEventListener("blur", () => {
        const trimmed = this._inputEl.value.trim();
        const validCustom =
          trimmed === "" ||
          Boolean(this._hass?.states?.[trimmed]) ||
          (this._allowCustomEntity && /^[a-z0-9_]+\.[a-z0-9_]+$/i.test(trimmed));
        this._isFiltering = false;
        this._closeMenu();
        if (trimmed !== this._value && validCustom) {
          this._commit(trimmed);
        } else {
          this._syncInput();
        }
      });

      this._clearBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      this._clearBtn.addEventListener("click", () => {
        if (this._disabled) return;
        this._commit("");
        this._inputEl.focus();
        this._openMenu(false);
      });

      this._toggleBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      this._toggleBtn.addEventListener("click", () => {
        if (this._disabled) return;
        if (this._isOpen) {
          this._closeMenu();
        } else {
          this._inputEl.focus();
          this._openMenu(false);
        }
      });
    }

    _syncMeta() {
      if (!this._inputEl) return;
      this._labelEl.textContent = this._label;
      this._labelEl.hidden = !this._label;
      this._inputEl.placeholder = this._placeholder;
      this._inputEl.ariaLabel = this._label || "Entity";
      this._inputEl.disabled = this._disabled;
      this._toggleBtn.disabled = this._disabled;
      this._helperEl.textContent = this._helper;
      this._helperEl.hidden = !this._helper;
      this._clearBtn.hidden = !this._value || this._disabled;
    }

    _syncInput() {
      if (!this._inputEl) return;
      if (this.shadowRoot.activeElement !== this._inputEl || !this._isFiltering) {
        this._inputEl.value = this._value;
      }
      this._clearBtn.hidden = !(this._inputEl.value || this._value) || this._disabled;
    }

    _getMatchingEntities() {
      const states = this._hass?.states || {};
      const incDom = this._includeDomains ? new Set(this._includeDomains.map((d) => String(d).toLowerCase())) : null;
      const excDom = this._excludeDomains ? new Set(this._excludeDomains.map((d) => String(d).toLowerCase())) : null;
      const incDc = this._includeDeviceClasses
        ? new Set(this._includeDeviceClasses.map((d) => String(d).toLowerCase()))
        : null;
      const needle = this._isFiltering ? this._inputEl.value.trim().toLowerCase() : "";

      const list = [];
      for (const [entityId, st] of Object.entries(states)) {
        if (!entityId || !st) continue;
        const domain = entityId.split(".")[0].toLowerCase();
        if (incDom && !incDom.has(domain)) continue;
        if (excDom && excDom.has(domain)) continue;
        const dc = String(st.attributes?.device_class || "").toLowerCase();
        if (incDc && !incDc.has(dc)) continue;
        if (this._entityFilter && !this._entityFilter(st)) continue;

        const friendly =
          st.attributes?.friendly_name ||
          entityId
            .split(".")[1]
            .replace(/_/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase());
        const badge = formatSandboxEntityPreview(this._hass, st);
        const unit = st.attributes?.unit_of_measurement || st.attributes?.temperature_unit || "";

        if (needle) {
          const hay = `${entityId} ${friendly} ${domain} ${dc} ${unit} ${badge}`.toLowerCase();
          if (!hay.includes(needle)) continue;
        }

        list.push({
          entityId,
          friendly,
          icon: inferSandboxEntityIcon(entityId, st),
          badge,
        });
      }

      list.sort((a, b) => a.friendly.localeCompare(b.friendly));
      return list;
    }

    _renderOptions() {
      this._options = this._getMatchingEntities();
      if (this._activeIdx >= this._options.length) {
        this._activeIdx = this._options.length - 1;
      }
      if (this._options.length === 0) {
        this._menuEl.innerHTML = `<div class="sbx-combo-empty">No matching entities — press Enter to use custom ID.</div>`;
        return;
      }
      this._menuEl.innerHTML = this._options
        .map(
          (opt, idx) => `
            <div
              class="sbx-combo-opt"
              role="option"
              data-opt-idx="${idx}"
              data-entity-option="${escapeSandboxHtml(opt.entityId)}"
              data-active="${idx === this._activeIdx}"
              data-selected="${opt.entityId === this._value}"
              aria-selected="${opt.entityId === this._value}"
            >
              <div class="sbx-combo-opt-left">
                <span class="sbx-combo-opt-icon">${renderSandboxMdiSvg(opt.icon)}</span>
                <div class="sbx-combo-opt-text">
                  <span class="sbx-combo-opt-title">${escapeSandboxHtml(opt.friendly)}</span>
                  <span class="sbx-combo-opt-sub">${escapeSandboxHtml(opt.entityId)}</span>
                </div>
              </div>
              ${opt.badge ? `<span class="sbx-combo-opt-badge">${escapeSandboxHtml(opt.badge)}</span>` : ""}
            </div>
          `
        )
        .join("");

      for (const optEl of this._menuEl.querySelectorAll(".sbx-combo-opt")) {
        const selectOpt = (ev) => {
          ev.preventDefault();
          const chosen = this._options[Number(optEl.dataset.optIdx)];
          if (chosen) this._commit(chosen.entityId);
        };
        optEl.addEventListener("mousedown", selectOpt);
        optEl.addEventListener("click", selectOpt);
      }
    }

    _openMenu(filtering) {
      this._isOpen = true;
      this._isFiltering = Boolean(filtering);
      this._menuEl.dataset.open = "true";
      this._inputEl.setAttribute("aria-expanded", "true");
      this._renderOptions();
    }

    _closeMenu() {
      this._isOpen = false;
      this._activeIdx = -1;
      this._menuEl.dataset.open = "false";
      this._inputEl.setAttribute("aria-expanded", "false");
    }

    _commit(nextVal, shouldClose = true) {
      const clean = String(nextVal ?? "").trim();
      const changed = clean !== this._value;
      this._value = clean;
      if (shouldClose) {
        this._isFiltering = false;
        this._syncInput();
        this._closeMenu();
      } else {
        this._clearBtn.hidden = !clean || this._disabled;
      }
      if (changed) {
        this.dispatchEvent(
          new CustomEvent("value-changed", {
            detail: { value: clean },
            bubbles: true,
            composed: true,
          })
        );
      }
    }
  }
  customElements.define("ha-entity-picker", ForgeSandboxHaEntityPicker);
}

if (!customElements.get("ha-icon-picker")) {
  class ForgeSandboxHaIconPicker extends HTMLElement {
    static get isForgeSandboxShim() {
      return true;
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._hass = null;
      this._value = "";
      this._label = "";
      this._placeholder = "mdi:gauge";
      this._disabled = false;
      this._isOpen = false;
      this._isFiltering = false;
      this._activeIdx = -1;
      this._options = [];
      this._buildDOM();
    }

    set hass(v) {
      this._hass = v;
    }
    get hass() {
      return this._hass;
    }

    set value(v) {
      this._value = v === null || v === undefined ? "" : String(v);
      this._syncInput();
    }
    get value() {
      return this._value;
    }

    set label(v) {
      this._label = v ? String(v) : "";
      this._syncMeta();
    }
    get label() {
      return this._label;
    }

    set placeholder(v) {
      this._placeholder = v ? String(v) : "mdi:gauge";
      this._syncMeta();
    }
    get placeholder() {
      return this._placeholder;
    }

    set disabled(v) {
      this._disabled = Boolean(v);
      this._syncMeta();
    }
    get disabled() {
      return this._disabled;
    }

    _buildDOM() {
      this.shadowRoot.innerHTML = `
        <style>${SANDBOX_COMBO_STYLES}</style>
        <label class="sbx-picker-label" hidden></label>
        <div class="sbx-combo">
          <div class="sbx-combo-wrap">
            <input
              type="text"
              role="combobox"
              autocomplete="off"
              spellcheck="false"
              aria-autocomplete="list"
              aria-expanded="false"
              aria-label="Icon"
            />
            <div class="sbx-combo-actions">
              <button type="button" class="sbx-combo-btn" data-role="clear" aria-label="Clear icon" tabindex="-1" hidden>&times;</button>
              <button type="button" class="sbx-combo-btn" data-role="toggle" aria-label="Toggle icon list" tabindex="-1">&#9662;</button>
            </div>
          </div>
          <div class="sbx-combo-menu" role="listbox" data-open="false"></div>
        </div>
      `;

      this._labelEl = this.shadowRoot.querySelector(".sbx-picker-label");
      this._inputEl = this.shadowRoot.querySelector("input");
      this._clearBtn = this.shadowRoot.querySelector('[data-role="clear"]');
      this._toggleBtn = this.shadowRoot.querySelector('[data-role="toggle"]');
      this._menuEl = this.shadowRoot.querySelector(".sbx-combo-menu");

      this._syncMeta();
      this._syncInput();

      this._inputEl.addEventListener("focus", () => {
        if (!this._disabled) this._openMenu(false);
      });
      this._inputEl.addEventListener("click", () => {
        if (!this._disabled && !this._isOpen) this._openMenu(false);
      });
      this._inputEl.addEventListener("input", () => {
        const trimmed = this._inputEl.value.trim();
        this._clearBtn.hidden = !trimmed || this._disabled;
        this._activeIdx = 0;
        this._openMenu(true);
        if (trimmed === "") {
          this._commit("");
        } else if (SANDBOX_MDI_PATHS[trimmed]) {
          this._commit(trimmed, false);
        }
      });
      this._inputEl.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          if (!this._isOpen) this._openMenu(this._isFiltering);
          if (this._options.length > 0) {
            this._activeIdx = (this._activeIdx + 1) % this._options.length;
            this._renderOptions();
          }
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          if (!this._isOpen) this._openMenu(this._isFiltering);
          if (this._options.length > 0) {
            this._activeIdx = this._activeIdx <= 0 ? this._options.length - 1 : this._activeIdx - 1;
            this._renderOptions();
          }
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          if (this._isOpen && this._activeIdx >= 0 && this._options[this._activeIdx]) {
            this._commit(this._options[this._activeIdx]);
          } else {
            this._commit(this._inputEl.value.trim());
          }
        } else if (ev.key === "Escape" && this._isOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          this._isFiltering = false;
          this._syncInput();
          this._closeMenu();
        }
      });
      this._inputEl.addEventListener("blur", () => {
        const trimmed = this._inputEl.value.trim();
        const valid = trimmed === "" || /^mdi:[a-z0-9-]+$/i.test(trimmed);
        this._isFiltering = false;
        this._closeMenu();
        if (trimmed !== this._value && valid) {
          this._commit(trimmed);
        } else {
          this._syncInput();
        }
      });

      this._clearBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      this._clearBtn.addEventListener("click", () => {
        if (this._disabled) return;
        this._commit("");
        this._inputEl.focus();
        this._openMenu(false);
      });

      this._toggleBtn.addEventListener("mousedown", (ev) => ev.preventDefault());
      this._toggleBtn.addEventListener("click", () => {
        if (this._disabled) return;
        if (this._isOpen) this._closeMenu();
        else {
          this._inputEl.focus();
          this._openMenu(false);
        }
      });
    }

    _syncMeta() {
      if (!this._inputEl) return;
      this._labelEl.textContent = this._label;
      this._labelEl.hidden = !this._label;
      this._inputEl.placeholder = this._placeholder;
      this._inputEl.ariaLabel = this._label || "Icon";
      this._inputEl.disabled = this._disabled;
      this._toggleBtn.disabled = this._disabled;
      this._clearBtn.hidden = !this._value || this._disabled;
    }

    _syncInput() {
      if (!this._inputEl) return;
      if (this.shadowRoot.activeElement !== this._inputEl || !this._isFiltering) {
        this._inputEl.value = this._value;
      }
      this._clearBtn.hidden = !(this._inputEl.value || this._value) || this._disabled;
    }

    _renderOptions() {
      const needle = this._isFiltering ? this._inputEl.value.trim().toLowerCase() : "";
      this._options = Object.keys(SANDBOX_MDI_PATHS).filter(
        (iconId) => !needle || iconId.toLowerCase().includes(needle)
      );
      if (this._activeIdx >= this._options.length) {
        this._activeIdx = this._options.length - 1;
      }
      if (this._options.length === 0) {
        this._menuEl.innerHTML = `<div class="sbx-combo-empty">No matching built-in icons — press Enter to use custom mdi:* name.</div>`;
        return;
      }
      this._menuEl.innerHTML = this._options
        .map(
          (iconId, idx) => `
            <div
              class="sbx-combo-opt"
              role="option"
              data-opt-idx="${idx}"
              data-icon-option="${escapeSandboxHtml(iconId)}"
              data-active="${idx === this._activeIdx}"
              data-selected="${iconId === this._value}"
              aria-selected="${iconId === this._value}"
            >
              <div class="sbx-combo-opt-left">
                <span class="sbx-combo-opt-icon">${renderSandboxMdiSvg(iconId)}</span>
                <div class="sbx-combo-opt-text">
                  <span class="sbx-combo-opt-title">${escapeSandboxHtml(iconId)}</span>
                </div>
              </div>
            </div>
          `
        )
        .join("");

      for (const optEl of this._menuEl.querySelectorAll(".sbx-combo-opt")) {
        const selectOpt = (ev) => {
          ev.preventDefault();
          const chosen = this._options[Number(optEl.dataset.optIdx)];
          if (chosen) this._commit(chosen);
        };
        optEl.addEventListener("mousedown", selectOpt);
        optEl.addEventListener("click", selectOpt);
      }
    }

    _openMenu(filtering) {
      this._isOpen = true;
      this._isFiltering = Boolean(filtering);
      this._menuEl.dataset.open = "true";
      this._inputEl.setAttribute("aria-expanded", "true");
      this._renderOptions();
    }

    _closeMenu() {
      this._isOpen = false;
      this._activeIdx = -1;
      this._menuEl.dataset.open = "false";
      this._inputEl.setAttribute("aria-expanded", "false");
    }

    _commit(nextVal, shouldClose = true) {
      const clean = String(nextVal ?? "").trim();
      const changed = clean !== this._value;
      this._value = clean;
      if (shouldClose) {
        this._isFiltering = false;
        this._syncInput();
        this._closeMenu();
      } else {
        this._clearBtn.hidden = !clean || this._disabled;
      }
      if (changed) {
        this.dispatchEvent(
          new CustomEvent("value-changed", {
            detail: { value: clean },
            bubbles: true,
            composed: true,
          })
        );
      }
    }
  }
  customElements.define("ha-icon-picker", ForgeSandboxHaIconPicker);
}

if (!customElements.get("ha-selector")) {
  class ForgeSandboxHaSelector extends HTMLElement {
    static get isForgeSandboxShim() {
      return true;
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._hass = null;
      this._selector = null;
      this._value = undefined;
      this._label = "";
      this._helper = "";
      this._disabled = false;
      this._required = false;
      this._innerEl = null;
      this._renderedKindSig = "";
    }

    set hass(v) {
      this._hass = v;
      if (this._innerEl && "hass" in this._innerEl) {
        this._innerEl.hass = v;
      }
    }
    get hass() {
      return this._hass;
    }

    set selector(v) {
      this._selector = v && typeof v === "object" ? v : {};
      this._renderSelector();
    }
    get selector() {
      return this._selector;
    }

    set value(v) {
      this._value = v;
      this._syncValue();
    }
    get value() {
      return this._value;
    }

    set label(v) {
      this._label = v ? String(v) : "";
      this._syncProps();
    }
    get label() {
      return this._label;
    }

    set helper(v) {
      this._helper = v ? String(v) : "";
      this._syncProps();
    }
    get helper() {
      return this._helper;
    }

    set disabled(v) {
      this._disabled = Boolean(v);
      this._syncProps();
    }
    get disabled() {
      return this._disabled;
    }

    set required(v) {
      this._required = Boolean(v);
    }
    get required() {
      return this._required;
    }

    _emit(nextValue) {
      this._value = nextValue;
      this.dispatchEvent(
        new CustomEvent("value-changed", {
          detail: { value: nextValue },
          bubbles: true,
          composed: true,
        })
      );
    }

    _renderSelector() {
      const sel = this._selector || {};
      const kind = Object.keys(sel)[0] || "text";
      const spec = sel[kind] && typeof sel[kind] === "object" ? sel[kind] : {};
      const sig = `${kind}:${JSON.stringify(spec)}`;
      if (sig === this._renderedKindSig && this._innerEl) {
        this._syncProps();
        this._syncValue();
        return;
      }
      this._renderedKindSig = sig;
      this.shadowRoot.innerHTML = `<style>${SANDBOX_COMBO_STYLES}</style>`;
      this._innerEl = null;

      if (kind === "entity") {
        const picker = document.createElement("ha-entity-picker");
        const domFilter = spec.domain ?? spec.include_domains ?? spec.filter?.domain ?? null;
        const excFilter = spec.exclude_domains ?? null;
        const dcFilter = spec.device_class ?? spec.filter?.device_class ?? null;
        if (domFilter) picker.includeDomains = domFilter;
        if (excFilter) picker.excludeDomains = excFilter;
        if (dcFilter) picker.includeDeviceClasses = dcFilter;
        picker.hass = this._hass;
        picker.addEventListener("value-changed", (ev) => {
          ev.stopPropagation();
          this._emit(ev.detail?.value ?? "");
        });
        this._innerEl = picker;
        this.shadowRoot.appendChild(picker);
      } else if (kind === "icon") {
        const picker = document.createElement("ha-icon-picker");
        if (spec.placeholder) picker.placeholder = spec.placeholder;
        picker.hass = this._hass;
        picker.addEventListener("value-changed", (ev) => {
          ev.stopPropagation();
          this._emit(ev.detail?.value ?? "");
        });
        this._innerEl = picker;
        this.shadowRoot.appendChild(picker);
      } else if (kind === "boolean") {
        const wrap = document.createElement("label");
        wrap.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12.5px;cursor:pointer;";
        const span = document.createElement("span");
        span.dataset.role = "lbl";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.style.cssText = "width:17px;height:17px;accent-color:var(--primary-color,#03a9f4);";
        cb.addEventListener("change", () => this._emit(cb.checked));
        wrap.append(span, cb);
        this._innerEl = cb;
        this.shadowRoot.appendChild(wrap);
      } else if (kind === "number") {
        const lbl = document.createElement("label");
        lbl.className = "sbx-picker-label";
        const inp = document.createElement("input");
        inp.type = spec.mode === "slider" && spec.min !== undefined && spec.max !== undefined ? "range" : "number";
        if (spec.min !== undefined) inp.min = String(spec.min);
        if (spec.max !== undefined) inp.max = String(spec.max);
        if (spec.step !== undefined) inp.step = String(spec.step);
        inp.addEventListener("input", () => {
          const n = Number(inp.value);
          if (Number.isFinite(n)) this._emit(n);
        });
        this._innerEl = inp;
        this.shadowRoot.append(lbl, inp);
      } else if (kind === "select") {
        const lbl = document.createElement("label");
        lbl.className = "sbx-picker-label";
        const selEl = document.createElement("select");
        for (const opt of spec.options || []) {
          const o = document.createElement("option");
          if (opt && typeof opt === "object") {
            o.value = String(opt.value ?? "");
            o.textContent = String(opt.label ?? opt.value ?? "");
          } else {
            o.value = String(opt);
            o.textContent = String(opt);
          }
          selEl.appendChild(o);
        }
        selEl.addEventListener("change", () => this._emit(selEl.value));
        this._innerEl = selEl;
        this.shadowRoot.append(lbl, selEl);
      } else if (kind === "color_rgb") {
        const lbl = document.createElement("label");
        lbl.className = "sbx-picker-label";
        const inp = document.createElement("input");
        inp.type = "color";
        inp.style.cssText = "width:44px;height:30px;padding:0;border-radius:6px;";
        inp.addEventListener("input", () => {
          const hex = inp.value.replace(/^#/, "");
          const rgb = [
            parseInt(hex.slice(0, 2), 16) || 0,
            parseInt(hex.slice(2, 4), 16) || 0,
            parseInt(hex.slice(4, 6), 16) || 0,
          ];
          this._emit(rgb);
        });
        this._innerEl = inp;
        this.shadowRoot.append(lbl, inp);
      } else {
        const lbl = document.createElement("label");
        lbl.className = "sbx-picker-label";
        const inp = spec.multiline ? document.createElement("textarea") : document.createElement("input");
        if (!spec.multiline) inp.type = spec.type || "text";
        inp.addEventListener("input", () => this._emit(inp.value));
        this._innerEl = inp;
        this.shadowRoot.append(lbl, inp);
      }

      this._syncProps();
      this._syncValue();
    }

    _syncProps() {
      if (!this._innerEl) return;
      if (this._innerEl.tagName === "HA-ENTITY-PICKER" || this._innerEl.tagName === "HA-ICON-PICKER") {
        this._innerEl.label = this._label;
        this._innerEl.disabled = this._disabled;
        if ("helper" in this._innerEl) this._innerEl.helper = this._helper;
        return;
      }
      const inlineLbl = this.shadowRoot.querySelector('[data-role="lbl"]');
      if (inlineLbl) inlineLbl.textContent = this._label;
      const blockLbl = this.shadowRoot.querySelector(".sbx-picker-label");
      if (blockLbl) {
        blockLbl.textContent = this._label;
        blockLbl.hidden = !this._label;
      }
      this._innerEl.disabled = this._disabled;
      this._innerEl.ariaLabel = this._label || "Selector";
    }

    _syncValue() {
      if (!this._innerEl) return;
      if (this._innerEl.tagName === "HA-ENTITY-PICKER" || this._innerEl.tagName === "HA-ICON-PICKER") {
        this._innerEl.value = this._value ?? "";
      } else if (this._innerEl.type === "checkbox") {
        this._innerEl.checked = Boolean(this._value);
      } else if (this._innerEl.type === "color" && Array.isArray(this._value)) {
        const [r = 3, g = 169, b = 244] = this._value;
        this._innerEl.value = `#${[r, g, b].map((n) => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, "0")).join("")}`;
      } else if (this.shadowRoot.activeElement !== this._innerEl) {
        this._innerEl.value = this._value === null || this._value === undefined ? "" : String(this._value);
      }
    }
  }
  customElements.define("ha-selector", ForgeSandboxHaSelector);
}

if (typeof window.loadCardHelpers !== "function") {
  window.loadCardHelpers = async () => ({
    createCardElement(cardConfig) {
      const rawType = String(cardConfig?.type || "");
      const tag = rawType.startsWith("custom:") ? rawType.slice(7) : `hui-${rawType}-card`;
      const el = document.createElement(tag);
      if (typeof el.setConfig === "function") {
        el.setConfig(cardConfig);
      }
      return el;
    },
    showAlertDialog(_el, params) {
      console.info("[sandbox-dialog:alert]", params?.title || "", params?.text || "");
    },
    showConfirmationDialog(_el, params) {
      console.info("[sandbox-dialog:confirm]", params?.title || "", params?.text || "");
      return Promise.resolve(true);
    },
    computeCssColor(color) {
      const known = new Set([
        "primary", "accent", "red", "pink", "purple", "deep-purple", "indigo",
        "blue", "light-blue", "cyan", "teal", "green", "light-green", "lime",
        "yellow", "amber", "orange", "deep-orange", "brown", "grey", "blue-grey",
      ]);
      return known.has(String(color)) ? `var(--${color}-color)` : String(color || "");
    },
    computeCssVariableName(color) {
      return `--${String(color || "primary")}-color`;
    },
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Seed 5 Fake Entity Domains & Registry Context                           */
/* -------------------------------------------------------------------------- */

const USERS = {
  admin: {
    id: "sbx_user_admin_01",
    name: "Alex (Admin)",
    is_owner: true,
    is_admin: true,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
  member: {
    id: "sbx_user_member_02",
    name: "Sam (Household Member)",
    is_owner: false,
    is_admin: false,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
  guest: {
    id: "sbx_user_member_03",
    name: "Taylor (Household Member)",
    is_owner: false,
    is_admin: false,
    credentials: [{ auth_provider_type: "homeassistant", auth_provider_id: null }],
    mfa_modules: [],
  },
};

function buildDefaultFakeStates(extraEntities = {}, useGenericEntities = true) {
  const ts = nowIso();
  const makeState = (entity_id, state, attributes) => ({
    entity_id,
    state: String(state),
    attributes: { ...attributes },
    last_changed: ts,
    last_updated: ts,
    context: { id: `sbx_${Math.random().toString(36).slice(2, 10)}`, parent_id: null, user_id: null },
  });

  if (useGenericEntities === false) {
    const customStates = {};
    for (const [entityId, rawSpec] of Object.entries(extraEntities || {})) {
      if (!entityId || !entityId.includes(".")) continue;
      if (rawSpec && typeof rawSpec === "object" && rawSpec.state !== undefined) {
        customStates[entityId] = makeState(entityId, rawSpec.state, {
          friendly_name:
            rawSpec.attributes?.friendly_name ||
            entityId.split(".")[1].replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          ...(rawSpec.attributes || {}),
        });
      }
    }
    return customStates;
  }

  const base = {
    "light.living_room": makeState("light.living_room", "on", {
      friendly_name: "Living Room Light",
      icon: "mdi:ceiling-light",
      supported_color_modes: ["hs", "brightness"],
      color_mode: "hs",
      brightness: 196,
      hs_color: [199, 78],
      rgb_color: [56, 189, 248],
      supported_features: 32,
    }),
    "weather.home": makeState("weather.home", "partlycloudy", {
      friendly_name: "Home Weather",
      temperature: 21.5,
      temperature_unit: "°C",
      humidity: 54,
      pressure: 1015,
      pressure_unit: "hPa",
      wind_speed: 14.2,
      wind_speed_unit: "km/h",
      wind_bearing: 235,
      visibility: 16,
      visibility_unit: "km",
      supported_features: 3,
    }),
    "sun.sun": makeState("sun.sun", "above_horizon", {
      friendly_name: "Sun",
      elevation: 41.8,
      azimuth: 196.4,
      rising: false,
      next_dawn: new Date(Date.now() + 14 * 3600 * 1000).toISOString(),
      next_setting: new Date(Date.now() + 5 * 3600 * 1000).toISOString(),
    }),
    "sensor.energy_usage": makeState("sensor.energy_usage", "1.84", {
      friendly_name: "Home Power Load",
      unit_of_measurement: "kW",
      device_class: "power",
      state_class: "measurement",
      icon: "mdi:flash",
    }),
    "binary_sensor.motion_occupancy": makeState("binary_sensor.motion_occupancy", "on", {
      friendly_name: "Living Room Occupancy",
      device_class: "occupancy",
      icon: "mdi:motion-sensor",
    }),
    "climate.living_room": makeState("climate.living_room", "heat_cool", {
      friendly_name: "Living Room Thermostat",
      hvac_modes: ["off", "heat", "cool", "heat_cool"],
      hvac_action: "idle",
      current_temperature: 21.4,
      temperature: 22.0,
      target_temp_low: 20.0,
      target_temp_high: 23.5,
      min_temp: 15,
      max_temp: 30,
      target_temp_step: 0.5,
      unit_of_measurement: "°C",
      supported_features: 3,
    }),
    "media_player.lounge_speaker": makeState("media_player.lounge_speaker", "playing", {
      friendly_name: "Lounge Speaker",
      volume_level: 0.48,
      is_volume_muted: false,
      media_content_type: "music",
      media_title: "Solaris Drift",
      media_artist: "Open Home Ensemble",
      media_duration: 248,
      media_position: 84,
      icon: "mdi:speaker-wireless",
      supported_features: 152463,
    }),
  };

  for (const [entityId, rawSpec] of Object.entries(extraEntities || {})) {
    if (!entityId || !entityId.includes(".") || base[entityId]) continue;
    const domain = entityId.split(".")[0];
    if (rawSpec && typeof rawSpec === "object" && rawSpec.state !== undefined) {
      base[entityId] = makeState(entityId, rawSpec.state, {
        friendly_name:
          rawSpec.attributes?.friendly_name ||
          entityId.split(".")[1].replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        ...(rawSpec.attributes || {}),
      });
    } else if (domain === "weather") {
      base[entityId] = makeState(entityId, "sunny", { ...base["weather.home"].attributes, friendly_name: entityId });
    } else if (domain === "light") {
      base[entityId] = makeState(entityId, "on", { ...base["light.living_room"].attributes, friendly_name: entityId });
    } else if (domain === "climate") {
      base[entityId] = makeState(entityId, "heat", { ...base["climate.living_room"].attributes, friendly_name: entityId });
    } else if (domain === "media_player") {
      base[entityId] = makeState(entityId, "paused", { ...base["media_player.lounge_speaker"].attributes, friendly_name: entityId });
    } else if (domain === "binary_sensor" || domain === "switch") {
      base[entityId] = makeState(entityId, "on", { friendly_name: entityId });
    } else {
      base[entityId] = makeState(entityId, "42", { friendly_name: entityId, unit_of_measurement: "%" });
    }
  }

  return base;
}

function buildForecastEntries(weatherStateObj) {
  const baseTemp = Number(weatherStateObj?.attributes?.temperature ?? 21);
  const condCycle = ["sunny", "partlycloudy", "cloudy", "rainy", "partlycloudy", "sunny"];
  const startCond = String(weatherStateObj?.state || "partlycloudy");
  return Array.from({ length: 6 }, (_, idx) => ({
    datetime: new Date(Date.now() + (idx + 1) * 3 * 3600 * 1000).toISOString(),
    condition: idx === 0 ? startCond : condCycle[idx % condCycle.length],
    temperature: Number((baseTemp + Math.sin(idx) * 2.4).toFixed(1)),
    templow: Number((baseTemp - 4.2 + Math.cos(idx) * 1.2).toFixed(1)),
    precipitation_probability: condCycle[idx % condCycle.length].includes("rain") ? 65 : 10,
    wind_speed: Number((Number(weatherStateObj?.attributes?.wind_speed ?? 12) + idx * 1.1).toFixed(1)),
  }));
}

function createPlaceholderImageDataUri(label = "Media") {
  const safe = String(label).replace(/[<>&"]/g, "").slice(0, 22);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs><rect width="240" height="180" rx="16" fill="url(#g)"/><circle cx="72" cy="64" r="18" fill="#38bdf8" opacity="0.5"/><path d="M24 148l56-48 42 34 36-26 58 40H24z" fill="#e0f2fe" opacity="0.28"/><text x="120" y="102" text-anchor="middle" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="14" font-weight="700">${safe}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/* -------------------------------------------------------------------------- */
/* 3. Fake Python Custom Integration Store, WS, Service & Media Runtime       */
/* -------------------------------------------------------------------------- */

class FakePythonIntegrationBackend {
  constructor(config, onLog) {
    this.config = config;
    this.domain = config.domain || "";
    this.slug = config.slug || "";
    this.onLog = onLog;
    this.storageSessionKey = `forge_sbx_store_${this.domain || this.slug}`;
    this.mediaMap = new Map();
    this.subscribers = new Set();
    this.processedOps = [];
    this.state = this._loadOrSeedState();
  }

  _normalizeSeedUserIds(node) {
    const knownUserIds = new Set(Object.values(USERS).map((u) => u.id));
    const remap = (val) => {
      if (!val || typeof val !== "object") return val;
      if (Array.isArray(val)) {
        for (const item of val) remap(item);
        return val;
      }
      if (typeof val.owner_id === "string" && val.owner_id && !knownUserIds.has(val.owner_id)) {
        val.owner_id = USERS.admin.id;
        if ("owner_name" in val) val.owner_name = USERS.admin.name;
      }
      if (typeof val.user_id === "string" && val.user_id && !knownUserIds.has(val.user_id)) {
        val.user_id = USERS.admin.id;
        if ("user_name" in val) val.user_name = USERS.admin.name;
      }
      if (Array.isArray(val.shared_user_ids)) {
        val.shared_user_ids = val.shared_user_ids.filter((id) => knownUserIds.has(id));
      }
      for (const child of Object.values(val)) {
        if (child && typeof child === "object") remap(child);
      }
      return val;
    };
    return remap(node);
  }

  _buildDefaultIntegrationSeed() {
    const seeded = deepClone(this.config.initial_integration_state || null);
    if (seeded && typeof seeded === "object") {
      const normalized = this._normalizeSeedUserIds({
        ...seeded,
        revision: Number(seeded.revision || 1),
        global_settings: { admin_control_only: false, ...(seeded.global_settings || {}) },
        card_settings: { ...(seeded.card_settings || {}) },
      });
      return normalized;
    }
    return {
      revision: 1,
      global_settings: { admin_control_only: false },
      card_settings: {},
      records: {
        rec_demo_1: {
          id: "rec_demo_1",
          name: "Sample Household Item",
          title: "Sample Household Item",
          checked: false,
          completed: false,
          quantity: 1,
          category: "General",
          owner_id: USERS.admin.id,
          shared_user_ids: [USERS.member.id, USERS.guest.id],
          updated_at: Date.now(),
        },
      },
    };
  }

  _loadOrSeedState() {
    try {
      const raw = window.sessionStorage.getItem(this.storageSessionKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return this._normalizeSeedUserIds(parsed);
        }
      }
    } catch (_) {}
    return this._buildDefaultIntegrationSeed();
  }

  _persist() {
    try {
      window.sessionStorage.setItem(this.storageSessionKey, JSON.stringify(this.state));
    } catch (_) {}
  }

  reset() {
    try {
      window.sessionStorage.removeItem(this.storageSessionKey);
    } catch (_) {}
    this.mediaMap.clear();
    this.processedOps = [];
    this.state = this._buildDefaultIntegrationSeed();
    this._notifySubscribers();
  }

  resolveSignedMediaUrl(filenameOrUrl) {
    const raw = String(filenameOrUrl || "").split("?")[0];
    const fname = raw.split("/").pop() || "";
    if (!fname) return "";
    if (this.mediaMap.has(fname)) {
      return this.mediaMap.get(fname);
    }
    const placeholder = createPlaceholderImageDataUri(fname.slice(0, 8));
    this.mediaMap.set(fname, placeholder);
    return placeholder;
  }

  _signMediaInSnapshot(snapshot) {
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (typeof node.image_id === "string" && node.image_id) {
        node.image_url = this.resolveSignedMediaUrl(node.image_id);
      } else if (typeof node.image_url === "string" && node.image_url.includes(`/api/${this.domain}/image/`)) {
        node.image_url = this.resolveSignedMediaUrl(node.image_url);
      }
      if (node.image && typeof node.image === "object") {
        const imgId = node.image.image_id || node.image.url;
        if (imgId) {
          node.image.url = this.resolveSignedMediaUrl(imgId);
        }
      }
      for (const child of Object.values(node)) {
        if (child && typeof child === "object") visit(child);
      }
    };
    const out = deepClone(snapshot);
    visit(out);
    return out;
  }

  _userCanAccessEntry(user, entry) {
    if (!entry || typeof entry !== "object") return true;
    if (!entry.owner_id) return true;
    const uid = user?.id || "";
    if (!uid) return true;
    if (entry.owner_id === uid) return true;
    return Array.isArray(entry.shared_user_ids) && entry.shared_user_ids.includes(uid);
  }

  getStateForUser(user) {
    const snapshot = this._signMediaInSnapshot(this.state);
    if (user?.id && Array.isArray(snapshot.lists)) {
      snapshot.lists = snapshot.lists.filter((entry) => this._userCanAccessEntry(user, entry));
    }
    return snapshot;
  }

  subscribe(userGetter, callback) {
    const entry = { userGetter, callback };
    this.subscribers.add(entry);
    try {
      callback(this.getStateForUser(userGetter()));
    } catch (_) {}
    return () => {
      this.subscribers.delete(entry);
    };
  }

  _notifySubscribers() {
    for (const sub of Array.from(this.subscribers)) {
      try {
        sub.callback(this.getStateForUser(sub.userGetter()));
      } catch (_) {}
    }
  }

  async uploadImageFromFormData(formData) {
    const file = formData?.get?.("file");
    const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    const ext = file?.type === "image/jpeg" ? "jpg" : file?.type === "image/webp" ? "webp" : "png";
    const imageId = `${hex}.${ext}`;
    let dataUri = createPlaceholderImageDataUri(file?.name || "Uploaded");
    if (file && typeof FileReader !== "undefined") {
      dataUri = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || dataUri));
        reader.onerror = () => resolve(dataUri);
        reader.readAsDataURL(file);
      });
    }
    this.mediaMap.set(imageId, dataUri);
    this.onLog("HTTP POST", `/api/${this.domain}/image -> ${imageId} (signed data URI)`);
    return { image_id: imageId, url: dataUri };
  }

  _findPrimaryCollectionKey(payload = {}) {
    const excluded = new Set([
      "global_settings",
      "card_settings",
      "processed_ops",
      "schema_version",
      "revision",
      "updated_at",
      "history",
    ]);
    if (typeof payload.collection === "string" && this.state[payload.collection]) {
      return payload.collection;
    }
    if ((payload.store_id || payload.storeId || payload.list_id || payload.listId) && this.state.lists) {
      return "lists";
    }
    // Prefer arrays (e.g. lists, items, tasks) over empty fallback objects
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (Array.isArray(v)) return k;
    }
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (v && typeof v === "object" && Object.keys(v).length > 0) return k;
    }
    for (const [k, v] of Object.entries(this.state)) {
      if (excluded.has(k)) continue;
      if (v && typeof v === "object") return k;
    }
    this.state.records = this.state.records || {};
    return "records";
  }

  _cloneDefaultAislesFromSiblings() {
    if (Array.isArray(this.state.lists)) {
      for (const existing of this.state.lists) {
        if (Array.isArray(existing?.visible_aisles) && existing.visible_aisles.length > 0) {
          const defaults = existing.visible_aisles.filter((a) => a && a.is_default !== false);
          if (defaults.length > 0) return deepClone(defaults);
          return deepClone(existing.visible_aisles);
        }
      }
    }
    return [
      { id: "produce", name: "Produce", is_default: true },
      { id: "bakery", name: "Bakery", is_default: true },
      { id: "meat-seafood", name: "Meat & Seafood", is_default: true },
      { id: "deli", name: "Deli", is_default: true },
      { id: "dairy-eggs", name: "Dairy & Eggs", is_default: true },
      { id: "frozen", name: "Frozen", is_default: true },
      { id: "pantry", name: "Pantry", is_default: true },
      { id: "beverages", name: "Beverages", is_default: true },
      { id: "snacks", name: "Snacks", is_default: true },
      { id: "household", name: "Household", is_default: true },
      { id: "personal-care", name: "Personal Care", is_default: true },
      { id: "uncategorized", name: "Uncategorized", is_default: true },
    ];
  }

  _upsertHistoryEntry(storeObj, item, nowTs) {
    if (!Array.isArray(this.state.history)) return null;
    const cleanName = String(item?.name || "").trim();
    if (!cleanName) return null;
    const key = cleanName.toLowerCase().replace(/\s+/g, " ");
    let entry = this.state.history.find((h) => h && h.key === key);
    if (!entry) {
      entry = {
        key,
        name: cleanName,
        default_aisle_id: item.aisle_id || "uncategorized",
        store_aisle_overrides: {},
        last_description: String(item.description || ""),
        last_quantity: String(item.quantity || "1"),
        image: item.image ? deepClone(item.image) : null,
        last_used: nowTs,
        last_purchased: null,
        purchases: [],
      };
      this.state.history.push(entry);
    } else {
      entry.name = cleanName;
      if (item.aisle_id) {
        entry.default_aisle_id = item.aisle_id;
        if (storeObj?.id) {
          entry.store_aisle_overrides = entry.store_aisle_overrides || {};
          entry.store_aisle_overrides[storeObj.id] = item.aisle_id;
        }
      }
      if (item.description !== undefined) entry.last_description = String(item.description || "");
      if (item.quantity !== undefined) entry.last_quantity = String(item.quantity || "1");
      if (item.image !== undefined) entry.image = item.image ? deepClone(item.image) : null;
      entry.last_used = nowTs;
    }
    return entry;
  }

  _checkMutationPermission(user, lowerAct, payload) {
    const isAdmin = Boolean(user?.is_admin);
    if (isAdmin) return;
    const gs = this.state?.global_settings || {};
    const adminLocked = Boolean(gs.admin_control_only);
    const hasGranularLocks =
      "admin_lock_card_settings" in gs ||
      "admin_lock_global_history" in gs ||
      "admin_lock_inlist_history" in gs ||
      "admin_lock_list_creation" in gs;

    const throwUnauth = (msg = "You do not have permission for this action.") => {
      const err = new Error(msg);
      err.code = "unauthorized";
      throw err;
    };

    if (lowerAct === "update_global_settings" || lowerAct === "set_admin_lock") {
      throwUnauth();
    }
    if (gs.admin_control_only === true && !isAdmin) {
      throwUnauth("Mixer and broadcast controls are locked to Home Assistant Administrators.");
    }
    if (!adminLocked) return;

    if (lowerAct === "update_card_settings") {
      if (!hasGranularLocks || gs.admin_lock_card_settings !== false) {
        throwUnauth("Card settings are locked to Home Assistant Administrators.");
      }
      return;
    }
    if (
      lowerAct === "create_store" ||
      lowerAct === "create_list" ||
      lowerAct === "add_store" ||
      lowerAct === "add_list"
    ) {
      if (gs.admin_lock_list_creation === true) {
        throwUnauth("Creating new lists is locked to Home Assistant Administrators.");
      }
      return;
    }
    if (lowerAct === "update_history" || lowerAct === "delete_history") {
      const isInList = String(payload?.source || "") === "inlist";
      if (isInList && gs.admin_lock_inlist_history === true) {
        throwUnauth("Deleting lookup history is locked to Home Assistant Administrators.");
      }
      if (!isInList && gs.admin_lock_global_history !== false) {
        throwUnauth("Managing household history is locked to Home Assistant Administrators.");
      }
    }
  }

  _recomputeAetherStation(telemetryOverride = null) {
    const st = this.state.station;
    if (!st || typeof st !== "object") return null;
    const drift =
      telemetryOverride !== null && Number.isFinite(Number(telemetryOverride))
        ? Math.max(0, Math.min(100, Number(telemetryOverride)))
        : Math.max(0, Math.min(100, Number(st.telemetry_drift ?? 40)));
    const summary = st.telemetry_summary || {
      weather_condition: "clear-night",
      temp_delta_c: 2.4,
      activity_score: 0.42,
    };
    const cond = String(summary.weather_condition || "clear-night");
    const weatherWarmthNudge =
      cond === "rainy" ? 6 : cond === "windy" ? 4 : cond === "busy-day" ? 9 : 0;
    const weatherNatureNudge =
      cond === "rainy" ? 12 : cond === "windy" ? 8 : cond === "busy-day" ? 5 : 0;
    const scale = drift / 100;
    const effWarmth = Math.max(0, Math.min(100, Number(st.warmth ?? 65) + weatherWarmthNudge * scale));
    const effNatureMix = Math.max(0, Math.min(100, Number(st.nature_mix ?? 35) + weatherNatureNudge * scale));
    const effAlpha = Number((0.6 + (effWarmth / 100) * 1.25).toFixed(4));
    const baseSeed = Number(st.daily_seed || 20261214);
    st.noise_alpha = effAlpha;
    st.effective_params = {
      seed: baseSeed,
      base_type: st.base_type || "colored_noise",
      warmth: Number(effWarmth.toFixed(1)),
      noise_alpha: effAlpha,
      nature_layer: st.nature_layer || "ocean",
      nature_mix: Number(effNatureMix.toFixed(1)),
      sleep_frequency: st.sleep_frequency || "off",
      frequency_level: Math.max(0, Math.min(25, Number(st.frequency_level ?? 15))),
    };
    return {
      seed: baseSeed,
      telemetry_inputs: deepClone(summary),
      effective_params: deepClone(st.effective_params),
    };
  }

  mutate(user, action, payload = {}, opId = null) {
    if (opId && this.processedOps.includes(opId)) {
      return {
        state: this.getStateForUser(user),
        meta: { deduplicated: true, op_id: opId, revision: this.state.revision || 1 },
      };
    }

    const act = String(action || "").trim();
    const lowerAct = act.toLowerCase();
    this._checkMutationPermission(user, lowerAct, payload);

    let extraMeta = {};

    if (lowerAct === "update_global_settings" || lowerAct === "set_admin_lock") {
      this.state.global_settings = {
        ...(this.state.global_settings || {}),
        ...deepClone(payload),
      };
    } else if (lowerAct === "update_card_settings") {
      const cardType = String(payload.card_type || this.slug || "card");
      const cardId = String(payload.card_id || "default");
      const slotKey = `${cardType}:${cardId}`;
      this.state.card_settings = this.state.card_settings || {};
      this.state.card_settings[slotKey] = {
        card_type: cardType,
        card_id: cardId,
        updated_at: Date.now(),
        settings: deepClone(payload.settings || {}),
        base_config: deepClone(payload.base_config || {}),
      };
    } else if (lowerAct === "update_mixer" && this.state.station) {
      const st = this.state.station;
      const allowed = [
        "base_type",
        "warmth",
        "nature_layer",
        "nature_mix",
        "sleep_frequency",
        "frequency_level",
        "telemetry_drift",
        "default_sleep_volume",
        "default_fade_out_minutes",
        "watchdog_mode",
      ];
      for (const k of allowed) {
        if (payload[k] !== undefined) {
          if (k === "frequency_level") {
            st[k] = Math.max(0, Math.min(25, Number(payload[k])));
          } else if (k === "warmth" || k === "nature_mix" || k === "telemetry_drift") {
            st[k] = Math.max(0, Math.min(100, Number(payload[k])));
          } else if (k === "default_sleep_volume") {
            st[k] = Math.max(0.05, Math.min(0.6, Number(payload[k])));
          } else {
            st[k] = payload[k];
          }
        }
      }
      this._recomputeAetherStation();
    } else if (lowerAct === "reroll_seed" && this.state.station) {
      const st = this.state.station;
      st.reroll_offset = Number(st.reroll_offset || 0) + 1;
      st.daily_seed = ((Number(st.daily_seed || 20261214) * 1664525 + 1013904223) >>> 0) % 999999999;
      this._recomputeAetherStation();
      extraMeta = { seed: st.daily_seed };
    } else if (lowerAct === "preview_soundscape" && this.state.station) {
      const preview = this._recomputeAetherStation(payload.telemetry_drift ?? null);
      extraMeta = { preview };
    } else if ((lowerAct === "start_speakers" || lowerAct === "start") && this.state.station) {
      const st = this.state.station;
      const rawTargets = payload.entity_ids || payload.entity_id || [];
      const targets = (Array.isArray(rawTargets) ? rawTargets : [rawTargets])
        .map((x) => String(x || "").trim())
        .filter((x) => x.startsWith("media_player."));
      if (targets.length === 0) {
        throw new Error("At least one media_player target is required.");
      }
      const vol = Math.max(
        0.05,
        Math.min(0.6, Number(payload.sleep_volume ?? st.default_sleep_volume ?? 0.25))
      );
      const dur = Math.max(0, Number(payload.duration_minutes ?? 0));
      const mode = String(payload.watchdog_mode || st.watchdog_mode || "strict");
      const existing = new Map((st.subscribers || []).map((s) => [s.entity_id, s]));
      for (const eid of targets) {
        existing.set(eid, {
          entity_id: eid,
          subscriber_id: eid.slice(-8),
          state: "playing",
          target_volume: Number(vol.toFixed(2)),
          fade_in_seconds: Number(payload.fade_in_seconds ?? st.fade_in_seconds ?? 5),
          watchdog_mode: mode,
          duration_minutes: dur,
          reconnect_count: existing.get(eid)?.reconnect_count || 0,
        });
      }
      st.subscribers = Array.from(existing.values()).sort((a, b) =>
        a.entity_id.localeCompare(b.entity_id)
      );
      st.active_speakers = st.subscribers.map((s) => s.entity_id);
      st.subscriber_count = st.active_speakers.length;
      st.is_broadcasting = st.subscriber_count > 0;
      st.status = st.is_broadcasting ? "broadcasting" : "dormant";
      if (st.is_broadcasting && !st.lifeboat_active) {
        st.buffer_seconds = 24.0;
      }
      this._recomputeAetherStation();
      extraMeta = { started: targets };
    } else if ((lowerAct === "stop_speakers" || lowerAct === "stop") && this.state.station) {
      const st = this.state.station;
      const rawTargets = payload.entity_ids || payload.entity_id || null;
      const targets = rawTargets
        ? (Array.isArray(rawTargets) ? rawTargets : [rawTargets]).map((x) => String(x || "").trim())
        : null;
      const prev = st.active_speakers || [];
      if (!targets || targets.length === 0) {
        st.subscribers = [];
      } else {
        const dropSet = new Set(targets);
        st.subscribers = (st.subscribers || []).filter((s) => !dropSet.has(s.entity_id));
      }
      st.active_speakers = st.subscribers.map((s) => s.entity_id);
      st.subscriber_count = st.active_speakers.length;
      st.is_broadcasting = st.subscriber_count > 0;
      st.status = st.is_broadcasting ? "broadcasting" : "dormant";
      if (!st.is_broadcasting) {
        st.buffer_seconds = 0.0;
        st.lifeboat_active = false;
      }
      extraMeta = { stopped: targets && targets.length ? targets : prev };
    } else if (lowerAct === "toggle_lifeboat" && this.state.station) {
      const st = this.state.station;
      if (st.is_broadcasting) {
        st.lifeboat_active = !st.lifeboat_active;
        st.buffer_seconds = st.lifeboat_active ? 4.2 : 24.0;
      }
    } else if (lowerAct === "simulate_cast_drop" && this.state.station) {
      const st = this.state.station;
      if (st.is_broadcasting && st.subscribers.length > 0) {
        st.watchdog_reconnects = Number(st.watchdog_reconnects || 0) + 1;
        st.subscribers[0].reconnect_count = Number(st.subscribers[0].reconnect_count || 0) + 1;
      }
    } else if (lowerAct === "set_telemetry_context" && this.state.station) {
      const st = this.state.station;
      st.telemetry_summary = {
        weather_condition: String(payload.weather_condition || "clear-night"),
        temp_delta_c: Number(payload.temp_delta_c ?? 2.4),
        activity_score: Number(payload.activity_score ?? 0.42),
      };
      this._recomputeAetherStation();
    } else if (lowerAct === "upsert_record") {
      const id = String(payload.id || `rec_${Date.now().toString(36)}`);
      this.state.records = this.state.records || {};
      this.state.records[id] = { ...(this.state.records[id] || {}), ...deepClone(payload), id };
    } else if (lowerAct === "delete_record") {
      const id = String(payload.id || "");
      if (this.state.records && id) {
        delete this.state.records[id];
      }
    } else {
      extraMeta = this._applyGenericDomainAction(user, lowerAct, payload) || {};
    }

    this.state.revision = Number(this.state.revision || 1) + 1;
    this.state.updated_at = Date.now();
    if (opId) {
      this.processedOps.push(opId);
      if (this.processedOps.length > 256) this.processedOps.shift();
    }
    this._persist();
    const snapshot = this.getStateForUser(user);
    this._notifySubscribers();
    return { state: snapshot, meta: { revision: this.state.revision, ...extraMeta } };
  }

  _applyGenericDomainAction(user, lowerAct, payload) {
    // Intelligent generic reducer for custom integration domain collections (lists, stores, items, aisles, history, records)
    const nowTs = Date.now();
    const listContainer = this.state.lists;
    let targetListId = payload.store_id || payload.storeId || payload.list_id || payload.listId;

    // Support service-style `store` (name or id) lookup when `store_id` is omitted (e.g. `aisle_flow.add_item`)
    if (!targetListId && payload.store && Array.isArray(listContainer)) {
      const needle = String(payload.store).trim().toLowerCase();
      const matched = listContainer.find(
        (l) => l && (String(l.id || "").toLowerCase() === needle || String(l.name || "").toLowerCase().includes(needle))
      );
      if (matched) targetListId = matched.id;
    }

    // 1. Create list / store
    if (
      lowerAct === "create_store" ||
      lowerAct === "add_store" ||
      lowerAct === "create_list" ||
      lowerAct === "add_list" ||
      lowerAct.includes("create_list") ||
      lowerAct.includes("add_list") ||
      lowerAct.includes("create_store") ||
      lowerAct.includes("add_store")
    ) {
      const id = String(payload.id || payload.store_id || payload.list_id || `list_${nowTs.toString(36)}`);
      const newList = {
        id,
        name: String(payload.name || payload.title || "New List").trim() || "New List",
        icon: String(payload.icon || "mdi:cart-outline").trim() || "mdi:cart-outline",
        owner_id: user?.id || USERS.admin.id,
        owner_name: user?.name || USERS.admin.name,
        shared_user_ids: Array.isArray(payload.shared_user_ids) ? deepClone(payload.shared_user_ids) : [],
        visible_aisles: Array.isArray(payload.visible_aisles)
          ? deepClone(payload.visible_aisles)
          : this._cloneDefaultAislesFromSiblings(),
        hidden_aisles: Array.isArray(payload.hidden_aisles) ? deepClone(payload.hidden_aisles) : [],
        items: Array.isArray(payload.items) ? deepClone(payload.items) : [],
      };
      if (Array.isArray(this.state.lists)) {
        const existingIdx = this.state.lists.findIndex((l) => l && l.id === id);
        if (existingIdx >= 0) {
          this.state.lists[existingIdx] = { ...this.state.lists[existingIdx], ...newList };
        } else {
          this.state.lists.push(newList);
        }
      } else {
        this.state.lists = this.state.lists || [];
        if (Array.isArray(this.state.lists)) {
          this.state.lists.push(newList);
        } else {
          this.state.lists[id] = newList;
        }
      }
      return { store_id: id, list_id: id };
    }

    // 2. Global history mutations
    if (lowerAct === "delete_history" && Array.isArray(this.state.history)) {
      const key = String(payload.key || "").trim().toLowerCase();
      if (key) {
        this.state.history = this.state.history.filter((h) => h && h.key !== key);
      }
      return {};
    }
    if (lowerAct === "update_history" && Array.isArray(this.state.history)) {
      const key = String(payload.key || "").trim().toLowerCase();
      const entry = this.state.history.find((h) => h && h.key === key);
      if (entry) {
        if (payload.name !== undefined) {
          entry.name = String(payload.name).trim() || entry.name;
          entry.key = entry.name.toLowerCase().replace(/\s+/g, " ");
        }
        if (payload.default_aisle_id !== undefined) entry.default_aisle_id = String(payload.default_aisle_id);
        if (payload.last_description !== undefined) entry.last_description = String(payload.last_description);
        if (payload.last_quantity !== undefined) entry.last_quantity = String(payload.last_quantity);
        if (payload.image !== undefined) entry.image = payload.image ? deepClone(payload.image) : null;
      }
      return {};
    }

    // 3. Targeted list / store mutations
    if (listContainer && targetListId) {
      const listObj = Array.isArray(listContainer)
        ? listContainer.find((l) => l && l.id === targetListId)
        : listContainer[targetListId];

      if (listObj) {
        listObj.items = Array.isArray(listObj.items) ? listObj.items : [];

        if (
          lowerAct === "delete_store" ||
          lowerAct === "remove_store" ||
          lowerAct.includes("delete_list") ||
          lowerAct.includes("remove_list")
        ) {
          if (Array.isArray(listContainer)) {
            const idx = listContainer.indexOf(listObj);
            if (idx >= 0) listContainer.splice(idx, 1);
          } else {
            delete listContainer[targetListId];
          }
          return {};
        }

        if (lowerAct === "update_store_meta" || lowerAct === "rename_store" || lowerAct === "rename_list") {
          if (payload.name !== undefined) listObj.name = String(payload.name).trim() || listObj.name;
          if (payload.icon !== undefined) listObj.icon = String(payload.icon).trim() || listObj.icon;
          return {};
        }

        if (lowerAct === "set_store_sharing" || lowerAct === "share_list") {
          listObj.shared_user_ids = Array.isArray(listObj.shared_user_ids) ? listObj.shared_user_ids : [];
          if (Array.isArray(payload.shared_user_ids)) {
            listObj.shared_user_ids = Array.from(new Set(payload.shared_user_ids.map(String).filter(Boolean)));
          } else if (payload.target_user_id) {
            const targetUid = String(payload.target_user_id);
            if (payload.shared) {
              if (!listObj.shared_user_ids.includes(targetUid)) listObj.shared_user_ids.push(targetUid);
            } else {
              listObj.shared_user_ids = listObj.shared_user_ids.filter((id) => id !== targetUid);
            }
          }
          return {};
        }

        if (lowerAct === "leave_store" || lowerAct === "leave_list") {
          if (Array.isArray(listObj.shared_user_ids) && user?.id) {
            listObj.shared_user_ids = listObj.shared_user_ids.filter((id) => id !== user.id);
          }
          return {};
        }

        // Aisle management actions
        if (lowerAct === "add_aisle") {
          listObj.visible_aisles = Array.isArray(listObj.visible_aisles) ? listObj.visible_aisles : [];
          const newAisle = {
            id: String(payload.aisle_id || payload.id || `aisle_${nowTs.toString(36)}`),
            name: String(payload.name || "Custom Aisle").trim() || "Custom Aisle",
            is_default: false,
          };
          const uncatIdx = listObj.visible_aisles.findIndex((a) => a && a.id === "uncategorized");
          if (uncatIdx >= 0) {
            listObj.visible_aisles.splice(uncatIdx, 0, newAisle);
          } else {
            listObj.visible_aisles.push(newAisle);
          }
          return {};
        }
        if (lowerAct === "rename_aisle") {
          const aid = String(payload.aisle_id || payload.id || "");
          const target = [...(listObj.visible_aisles || []), ...(listObj.hidden_aisles || [])].find(
            (a) => a && a.id === aid
          );
          if (target && payload.name) target.name = String(payload.name).trim() || target.name;
          return {};
        }
        if (lowerAct === "reorder_aisles" && Array.isArray(payload.order) && Array.isArray(listObj.visible_aisles)) {
          const byId = new Map(listObj.visible_aisles.map((a) => [a.id, a]));
          const reordered = [];
          for (const aid of payload.order) {
            if (byId.has(aid)) {
              reordered.push(byId.get(aid));
              byId.delete(aid);
            }
          }
          for (const rest of byId.values()) reordered.push(rest);
          listObj.visible_aisles = reordered;
          return {};
        }
        if (lowerAct === "hide_aisle" && Array.isArray(listObj.visible_aisles)) {
          const aid = String(payload.aisle_id || "");
          const idx = listObj.visible_aisles.findIndex((a) => a && a.id === aid);
          if (idx >= 0) {
            const [aisle] = listObj.visible_aisles.splice(idx, 1);
            listObj.hidden_aisles = Array.isArray(listObj.hidden_aisles) ? listObj.hidden_aisles : [];
            listObj.hidden_aisles.push(aisle);
            for (const it of listObj.items) {
              if (it.aisle_id === aid) it.aisle_id = "uncategorized";
            }
          }
          return {};
        }
        if (lowerAct === "restore_aisle" && Array.isArray(listObj.hidden_aisles)) {
          const aid = String(payload.aisle_id || "");
          const idx = listObj.hidden_aisles.findIndex((a) => a && a.id === aid);
          if (idx >= 0) {
            const [aisle] = listObj.hidden_aisles.splice(idx, 1);
            listObj.visible_aisles = Array.isArray(listObj.visible_aisles) ? listObj.visible_aisles : [];
            const uncatIdx = listObj.visible_aisles.findIndex((a) => a && a.id === "uncategorized");
            if (uncatIdx >= 0) listObj.visible_aisles.splice(uncatIdx, 0, aisle);
            else listObj.visible_aisles.push(aisle);
          }
          return {};
        }
        if (lowerAct === "delete_aisle" && Array.isArray(listObj.hidden_aisles)) {
          const aid = String(payload.aisle_id || "");
          listObj.hidden_aisles = listObj.hidden_aisles.filter((a) => a && a.id !== aid);
          for (const it of listObj.items) {
            if (it.aisle_id === aid) it.aisle_id = "uncategorized";
          }
          return {};
        }

        // Checkout & Undo
        if (lowerAct.includes("checkout") && !lowerAct.includes("undo")) {
          const requestedIds = Array.isArray(payload.item_ids) ? new Set(payload.item_ids) : null;
          const checked = listObj.items.filter((it) =>
            requestedIds ? requestedIds.has(it.id) : Boolean(it.checked || it.completed)
          );
          const checkoutId = String(payload.checkout_id || `chk_${nowTs.toString(36)}`);
          const purchasedAt = Number(payload.purchased_at) || nowTs;
          this._lastCheckoutBackup = { listId: listObj.id, checkoutId, items: deepClone(checked) };
          const checkedSet = new Set(checked.map((it) => it.id));
          listObj.items = listObj.items.filter((it) => !checkedSet.has(it.id));

          for (const it of checked) {
            const hist = this._upsertHistoryEntry(listObj, it, purchasedAt);
            if (hist) {
              hist.purchases = Array.isArray(hist.purchases) ? hist.purchases : [];
              hist.purchases.push({
                checkout_id: checkoutId,
                ts: purchasedAt,
                store_id: listObj.id,
                store_name: listObj.name,
                quantity: String(it.quantity || "1"),
                user_id: user?.id || USERS.admin.id,
                user_name: user?.name || USERS.admin.name,
              });
              hist.last_purchased = purchasedAt;
            }
          }
          return { checkout_id: checkoutId, checked_out_count: checked.length };
        }

        if (lowerAct.includes("undo")) {
          const restoreItems = Array.isArray(payload.items)
            ? deepClone(payload.items)
            : this._lastCheckoutBackup?.listId === listObj.id
              ? deepClone(this._lastCheckoutBackup.items || [])
              : [];
          const existingIds = new Set(listObj.items.map((it) => it.id));
          for (const it of restoreItems) {
            if (it && !existingIds.has(it.id)) {
              listObj.items.push(it);
            }
          }
          const undoChkId = String(payload.checkout_id || this._lastCheckoutBackup?.checkoutId || "").trim();
          if (undoChkId && Array.isArray(this.state.history)) {
            for (const hist of this.state.history) {
              if (!Array.isArray(hist?.purchases)) continue;
              const nextP = hist.purchases.filter((p) => p && p.checkout_id !== undoChkId);
              if (nextP.length !== hist.purchases.length) {
                hist.purchases = nextP;
                hist.last_purchased = nextP.length > 0 ? nextP[nextP.length - 1].ts : null;
              }
            }
          }
          this._lastCheckoutBackup = null;
          return {};
        }

        // Item actions
        const itemId = payload.item_id || payload.itemId || payload.id;
        if ((lowerAct.includes("delete") || lowerAct.includes("remove")) && itemId) {
          listObj.items = listObj.items.filter((it) => it.id !== itemId);
          return {};
        }
        if ((lowerAct.includes("toggle") || lowerAct.includes("check")) && itemId) {
          const item = listObj.items.find((it) => it.id === itemId);
          if (item) {
            const next = payload.checked !== undefined ? Boolean(payload.checked) : !item.checked;
            item.checked = next;
            item.completed = next;
          }
          return {};
        }
        if (lowerAct === "add_item" || ((lowerAct.includes("add") || lowerAct.includes("create") || lowerAct.includes("upsert")) && !lowerAct.includes("list") && !lowerAct.includes("store"))) {
          const itemName = String(payload.name || payload.item || payload.title || payload.text || "New Item").trim();
          const nameKey = itemName.toLowerCase().replace(/\s+/g, " ");
          const existing =
            (itemId && listObj.items.find((it) => it.id === itemId)) ||
            listObj.items.find((it) => String(it.name || "").trim().toLowerCase().replace(/\s+/g, " ") === nameKey);
          if (existing) {
            existing.checked = false;
            existing.completed = false;
            if (payload.quantity !== undefined) existing.quantity = String(payload.quantity);
            if (payload.description !== undefined) existing.description = String(payload.description);
            if (payload.aisle_id || payload.aisle) existing.aisle_id = String(payload.aisle_id || payload.aisle);
            if (payload.image !== undefined) existing.image = payload.image ? deepClone(payload.image) : null;
            this._upsertHistoryEntry(listObj, existing, nowTs);
          } else {
            const newItem = {
              id: String(itemId || `item_${nowTs.toString(36)}`),
              name: itemName,
              description: String(payload.description || ""),
              quantity: String(payload.quantity ?? "1").trim() || "1",
              aisle_id: String(payload.aisle_id || payload.aisle || payload.dictionary_aisle_id || "uncategorized"),
              image: payload.image ? deepClone(payload.image) : null,
              checked: false,
            };
            listObj.items.push(newItem);
            this._upsertHistoryEntry(listObj, newItem, nowTs);
          }
          return {};
        }
        if (itemId) {
          const item = listObj.items.find((it) => it.id === itemId);
          if (item) {
            if (payload.name !== undefined) item.name = String(payload.name).trim() || item.name;
            if (payload.description !== undefined) item.description = String(payload.description);
            if (payload.quantity !== undefined) item.quantity = String(payload.quantity);
            if (payload.aisle_id !== undefined) item.aisle_id = String(payload.aisle_id);
            if (payload.image !== undefined) item.image = payload.image ? deepClone(payload.image) : null;
            if (payload.checked !== undefined) item.checked = Boolean(payload.checked);
            this._upsertHistoryEntry(listObj, item, nowTs);
            return {};
          }
        }
      }
    }

    // 4. Generic fallback for any other custom integration collection
    const colKey = this._findPrimaryCollectionKey(payload);
    const col = this.state[colKey];
    const recId = String(payload.id || payload.item_id || payload.record_id || `id_${nowTs.toString(36)}`);

    if (Array.isArray(col)) {
      const idx = col.findIndex((entry) => entry && entry.id === recId);
      if (lowerAct.includes("delete") || lowerAct.includes("remove")) {
        if (idx >= 0) col.splice(idx, 1);
      } else if (lowerAct.includes("toggle") && idx >= 0) {
        col[idx].checked = !col[idx].checked;
        col[idx].enabled = !col[idx].enabled;
      } else if (idx >= 0) {
        Object.assign(col[idx], deepClone(payload));
      } else {
        col.push({ id: recId, owner_id: user?.id, ...deepClone(payload) });
      }
    } else if (col && typeof col === "object") {
      if (lowerAct.includes("delete") || lowerAct.includes("remove")) {
        delete col[recId];
      } else if (lowerAct.includes("toggle") && col[recId]) {
        col[recId].checked = !col[recId].checked;
      } else {
        col[recId] = { ...(col[recId] || {}), id: recId, ...deepClone(payload) };
      }
    }
    return {};
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Main Sandbox Controller                                                 */
/* -------------------------------------------------------------------------- */

async function loadJsonConfig() {
  const resp = await fetch("./sandbox-config.json", { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed loading ./sandbox-config.json (HTTP ${resp.status})`);
  }
  return await resp.json();
}

function prioritizeCandidatesForLocation(candidates) {
  const inRepoDocsDir = /\/docs\/(?:index\.html)?$/i.test(window.location.pathname || "");
  return [...candidates].sort((a, b) => {
    const aParent = String(a).startsWith("../");
    const bParent = String(b).startsWith("../");
    if (aParent === bParent) return 0;
    return inRepoDocsDir ? (aParent ? -1 : 1) : (aParent ? 1 : -1);
  });
}

async function importFirstAvailable(candidates) {
  let lastErr = null;
  for (const url of prioritizeCandidatesForLocation(candidates)) {
    try {
      await import(url);
      return url;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Unable to import module from candidates: ${candidates.join(", ")}`);
}

async function bootstrapSandbox() {
  const cfg = await loadJsonConfig();
  const isIntegration = cfg.target_type === "integration";
  const slug = cfg.slug;
  const domain = cfg.domain || slug.replace(/-/g, "_");

  const callLog = [];
  const logListEl = document.getElementById("sbx-log-list");
  const pushLog = (kind, detail) => {
    const entry = { ts: new Date().toLocaleTimeString(), kind, detail };
    callLog.unshift(entry);
    if (callLog.length > 60) callLog.pop();
    if (logListEl) {
      logListEl.innerHTML = callLog
        .slice(0, 30)
        .map(
          (item) =>
            `<div class="sbx-log-item"><strong>[${escapeSandboxHtml(item.ts)}] ${escapeSandboxHtml(
              item.kind
            )}:</strong> ${escapeSandboxHtml(item.detail)}</div>`
        )
        .join("");
    }
  };

  document.getElementById("sbx-clear-log-btn")?.addEventListener("click", () => {
    callLog.length = 0;
    if (logListEl) logListEl.innerHTML = "";
  });

  window.addEventListener("haptic", (ev) => {
    pushLog("haptic", String(ev.detail || "light"));
  });

  // Update header metadata
  document.title = `${cfg.card_title} — Interactive Home Assistant Sandbox`;
  const titleEl = document.getElementById("sbx-title");
  if (titleEl) titleEl.textContent = cfg.card_title;
  const verEl = document.getElementById("sbx-version-pill");
  if (verEl) verEl.textContent = `v${cfg.version}`;
  const modePill = document.getElementById("sbx-mode-pill");
  if (modePill) {
    modePill.dataset.kind = cfg.target_type;
    modePill.textContent = isIntegration ? `Integration (${domain})` : "Standalone Card";
  }
  const repoLink = document.getElementById("sbx-repo-link");
  if (repoLink && cfg.repo_url) {
    repoLink.href = cfg.repo_url;
  }

  if (isIntegration) {
    const iconBox = document.getElementById("sbx-brand-icon");
    if (iconBox) {
      const inRepoDocsDir = /\/docs\/(?:index\.html)?$/i.test(window.location.pathname || "");
      const primaryIcon = inRepoDocsDir
        ? `../custom_components/${domain}/brand/icon@2x.png`
        : "./brand/icon@2x.png";
      const fallbackIcon = inRepoDocsDir
        ? "./brand/icon@2x.png"
        : `../custom_components/${domain}/brand/icon@2x.png`;
      const img = new Image();
      img.alt = "";
      img.onload = () => {
        iconBox.textContent = "";
        iconBox.appendChild(img);
      };
      img.onerror = () => {
        if (!img.dataset.triedFallback) {
          img.dataset.triedFallback = "1";
          img.src = fallbackIcon;
        }
      };
      img.src = primaryIcon;
    }
    const userWrap = document.getElementById("sbx-user-switcher-wrap");
    if (userWrap) userWrap.hidden = false;
  }

  // Initialize Fake Python Backend if integration
  const pyBackend = isIntegration ? new FakePythonIntegrationBackend(cfg, pushLog) : null;

  // Intercept window.fetch for `/api/<domain>/image` so direct `fetch()` calls in cards work on GH Pages
  if (isIntegration && pyBackend) {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
      const rawUrl = typeof input === "string" ? input : input?.url || "";
      if (rawUrl.includes(`/api/${domain}/image`)) {
        const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
        if (method === "POST") {
          const uploaded = await pyBackend.uploadImageFromFormData(init?.body);
          return new Response(JSON.stringify(uploaded), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        const resolved = pyBackend.resolveSignedMediaUrl(rawUrl);
        return origFetch(resolved);
      }
      return origFetch(input, init);
    };
  }

  // State machine & reference-diffed `hass` builder
  let activeTheme = "dark";
  let activeUserRole = "admin";
  let activeLayout = "card";
  let activeCardTag = slug;
  let statesMap = buildDefaultFakeStates(cfg.extra_entities || {}, cfg.use_generic_entities !== false);
  let autoFluctuateTimer = null;
  let cardEl = null;
  let splitEditorEl = null;

  const getActiveUser = () => USERS[activeUserRole] || USERS.admin;

  function syncAetherEntitiesFromBackend() {
    if (!pyBackend?.state?.station) return;
    const st = pyBackend.state.station;
    const activeMap = new Map((st.subscribers || []).map((s) => [s.entity_id, s]));
    let changed = false;
    for (const [eid, cur] of Object.entries(statesMap)) {
      if (eid.startsWith("media_player.")) {
        const sub = activeMap.get(eid);
        const nextState = sub ? "playing" : "idle";
        const nextVol = sub ? sub.target_volume : cur.attributes?.volume_level ?? 0.35;
        if (cur.state !== nextState || cur.attributes?.volume_level !== nextVol) {
          statesMap = {
            ...statesMap,
            [eid]: {
              ...cur,
              state: nextState,
              attributes: {
                ...cur.attributes,
                volume_level: nextVol,
                media_title: sub ? "Aether Noise (LIVE WAV)" : undefined,
              },
              last_updated: nowIso(),
            },
          };
          changed = true;
        }
      }
    }
    if (statesMap["sensor.aether_noise_status"]) {
      const nextSt = st.is_broadcasting ? "broadcasting" : "dormant";
      if (statesMap["sensor.aether_noise_status"].state !== nextSt) {
        statesMap = {
          ...statesMap,
          "sensor.aether_noise_status": {
            ...statesMap["sensor.aether_noise_status"],
            state: nextSt,
            last_updated: nowIso(),
          },
        };
        changed = true;
      }
    }
    if (changed) {
      pushHassToMountedElements();
    }
  }

  const pageBaseDir = new URL("./", window.location.href).href;

  function buildEntityRegistry(states) {
    const reg = {};
    for (const entityId of Object.keys(states)) {
      reg[entityId] = {
        entity_id: entityId,
        name: null,
        icon: states[entityId]?.attributes?.icon || null,
        area_id: "living_room",
        device_id: `dev_${entityId.replace(".", "_")}`,
        platform: domain || "demo",
      };
    }
    return reg;
  }

  const areasRegistry = {
    living_room: { area_id: "living_room", name: "Living Room", floor_id: "ground_floor", icon: "mdi:sofa" },
  };
  const floorsRegistry = {
    ground_floor: { floor_id: "ground_floor", name: "Ground Floor", level: 0 },
  };

  async function handleWsCommand(msg) {
    const wsType = String(msg?.type || "");
    const actionSuffix = wsType === `${domain}/mutate` && msg?.action ? ` (${msg.action})` : "";
    pushLog("WS", `${wsType}${actionSuffix}`);

    if (wsType === "frontend/get_user_data") {
      const key = `forge_sbx_ud_${getActiveUser().id}_${msg.key || "default"}`;
      let val = null;
      try {
        const raw = window.sessionStorage.getItem(key);
        val = raw ? JSON.parse(raw) : null;
      } catch (_) {}
      return { value: val };
    }

    if (wsType === "frontend/set_user_data") {
      const key = `forge_sbx_ud_${getActiveUser().id}_${msg.key || "default"}`;
      try {
        if (msg.value === null || msg.value === undefined) {
          window.sessionStorage.removeItem(key);
        } else {
          window.sessionStorage.setItem(key, JSON.stringify(msg.value));
        }
      } catch (_) {}
      return {};
    }

    if (wsType === "config/area_registry/list") {
      return Object.values(areasRegistry);
    }
    if (wsType === "config/entity_registry/list") {
      return Object.values(buildEntityRegistry(statesMap));
    }
    if (wsType === "lovelace/resources") {
      return [];
    }
    if (wsType === "history/history_during_period" || wsType === "recorder/statistics_during_period") {
      const ids = msg.entity_ids || msg.statistic_ids || ["sensor.energy_usage"];
      const out = {};
      const baseNum = Number(statesMap["sensor.energy_usage"]?.state || 1.8) || 1.8;
      for (const id of ids) {
        out[id] = Array.from({ length: 12 }, (_, idx) => {
          const tsSec = Math.floor((Date.now() - (11 - idx) * 1800 * 1000) / 1000);
          const v = Number((baseNum + Math.sin(idx * 0.7) * 0.65).toFixed(2));
          return { s: String(v), lu: tsSec, mean: v, state: v, start: tsSec * 1000 };
        });
      }
      return out;
    }

    if (isIntegration && pyBackend) {
      if (wsType === `${domain}/get_state`) {
        return pyBackend.getStateForUser(getActiveUser());
      }
      if (wsType === `${domain}/household_users`) {
        return [
          { id: USERS.admin.id, name: USERS.admin.name, is_admin: true },
          { id: USERS.member.id, name: USERS.member.name, is_admin: false },
          { id: USERS.guest.id, name: USERS.guest.name, is_admin: false },
        ];
      }
      if (wsType === `${domain}/mutate`) {
        try {
          const res = pyBackend.mutate(getActiveUser(), msg.action, msg.payload || {}, msg.op_id || null);
          syncAetherEntitiesFromBackend();
          renderEntitiesPanel();
          renderBackendInspector();
          pushLog("WS OK", `${msg.action || "mutate"} -> rev ${res?.meta?.revision ?? "?"}`);
          return res;
        } catch (err) {
          pushLog("WS ERROR", `${msg.action || "mutate"}: ${err?.message || err}`);
          throw err;
        }
      }
      if (wsType.startsWith(`${domain}/`)) {
        return pyBackend.getStateForUser(getActiveUser());
      }
    }

    return {};
  }

  async function handleServiceCall(svcDomain, service, serviceData = {}, target = {}) {
    pushLog("Service", `${svcDomain}.${service} ${JSON.stringify(serviceData || {})}`);
    const rawTargetId =
      serviceData?.entity_id ||
      target?.entity_id ||
      (svcDomain === "light"
        ? "light.living_room"
        : svcDomain === "climate"
          ? "climate.living_room"
          : svcDomain === "media_player"
            ? "media_player.lounge_speaker"
            : "");
    const targetIds = Array.isArray(rawTargetId) ? rawTargetId : rawTargetId ? [rawTargetId] : [];

    if (svcDomain === "light") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextState =
          service === "turn_off" ? "off" : service === "toggle" ? (cur.state === "on" ? "off" : "on") : "on";
        const nextAttrs = { ...cur.attributes };
        if (serviceData.brightness !== undefined) nextAttrs.brightness = Number(serviceData.brightness);
        if (serviceData.brightness_pct !== undefined) {
          nextAttrs.brightness = Math.round((Number(serviceData.brightness_pct) / 100) * 255);
        }
        if (Array.isArray(serviceData.rgb_color)) nextAttrs.rgb_color = serviceData.rgb_color;
        if (Array.isArray(serviceData.hs_color)) nextAttrs.hs_color = serviceData.hs_color;
        mutateEntityState(id, nextState, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "climate") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextMode = serviceData.hvac_mode || cur.state;
        const nextAttrs = { ...cur.attributes };
        if (serviceData.temperature !== undefined) nextAttrs.temperature = Number(serviceData.temperature);
        if (serviceData.target_temp_low !== undefined) nextAttrs.target_temp_low = Number(serviceData.target_temp_low);
        if (serviceData.target_temp_high !== undefined) nextAttrs.target_temp_high = Number(serviceData.target_temp_high);
        mutateEntityState(id, nextMode, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "media_player") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        let nextSt = cur.state;
        if (service === "media_play") nextSt = "playing";
        else if (service === "media_pause") nextSt = "paused";
        else if (service === "media_stop") nextSt = "idle";
        else if (service === "media_play_pause") nextSt = cur.state === "playing" ? "paused" : "playing";
        const nextAttrs = { ...cur.attributes };
        if (serviceData.volume_level !== undefined) nextAttrs.volume_level = Number(serviceData.volume_level);
        if (serviceData.is_volume_muted !== undefined) nextAttrs.is_volume_muted = Boolean(serviceData.is_volume_muted);
        mutateEntityState(id, nextSt, nextAttrs);
      }
      return {};
    }

    if (svcDomain === "homeassistant") {
      for (const id of targetIds) {
        const cur = statesMap[id];
        if (!cur) continue;
        const nextSt =
          service === "turn_off" ? "off" : service === "turn_on" ? "on" : cur.state === "on" ? "off" : "on";
        mutateEntityState(id, nextSt, cur.attributes);
      }
      return {};
    }

    if (svcDomain === "weather" && service === "get_forecasts") {
      const out = {};
      for (const id of targetIds.length ? targetIds : ["weather.home"]) {
        out[id] = { forecast: buildForecastEntries(statesMap[id]) };
      }
      return { response: out };
    }

    if (isIntegration && pyBackend && svcDomain === domain) {
      pyBackend.mutate(getActiveUser(), service, serviceData || {});
      renderBackendInspector();
      return {};
    }

    return {};
  }

  const connectionShim = {
    sendMessagePromise: (msg) => handleWsCommand(msg),
    subscribeMessage: async (callback, subscribeMsg) => {
      const wsType = String(subscribeMsg?.type || "");
      pushLog("WS Subscribe", wsType);
      if (isIntegration && pyBackend && wsType === `${domain}/subscribe`) {
        return pyBackend.subscribe(getActiveUser, callback);
      }
      if (wsType === "weather/subscribe_forecast") {
        const entId = subscribeMsg.entity_id || "weather.home";
        callback({ type: subscribeMsg.forecast_type || "daily", forecast: buildForecastEntries(statesMap[entId]) });
        return () => {};
      }
      return () => {};
    },
    subscribeEvents: async (_cb, eventType) => {
      pushLog("Event Subscribe", eventType || "*");
      return () => {};
    },
  };

  function createHassSnapshot() {
    const darkMode = activeTheme === "dark";
    const devicesRegistry = {};
    for (const entityId of Object.keys(statesMap)) {
      const devId = `dev_${entityId.replace(".", "_")}`;
      devicesRegistry[devId] = {
        id: devId,
        name: statesMap[entityId]?.attributes?.friendly_name || entityId,
        area_id: "living_room",
      };
    }

    return {
      states: statesMap,
      entities: buildEntityRegistry(statesMap),
      devices: devicesRegistry,
      areas: areasRegistry,
      floors: floorsRegistry,
      services: cfg.services || {},
      config: {
        latitude: 37.7749,
        longitude: -122.4194,
        elevation: 12,
        unit_system: {
          length: "km",
          mass: "kg",
          pressure: "hPa",
          temperature: "°C",
          volume: "L",
          wind_speed: "km/h",
        },
        location_name: "Sandbox Home",
        time_zone: "UTC",
        components: ["frontend", "lovelace", "sun", "weather", "light", "climate", "media_player", ...(isIntegration ? [domain] : [])],
        version: "2026.12.0",
        state: "RUNNING",
      },
      user: getActiveUser(),
      themes: {
        default_theme: "default",
        default_dark_theme: null,
        themes: {},
        darkMode,
        theme: "default",
      },
      selectedTheme: { theme: "default", dark: darkMode },
      language: "en",
      selectedLanguage: "en",
      locale: {
        language: "en",
        number_format: "language",
        time_format: "24",
        date_format: "language",
        time_zone: "local",
        first_weekday: "monday",
      },
      panels: {},
      connected: true,
      connection: connectionShim,
      auth: {
        data: {
          hassUrl: pageBaseDir,
          access_token: "sandbox_static_token",
        },
      },
      hassUrl(path = "") {
        const clean = String(path || "");
        if (/^(?:https?:|data:|blob:)/i.test(clean)) return clean;
        return new URL(clean.replace(/^\/+/, ""), pageBaseDir).href;
      },
      callService: handleServiceCall,
      callWS: handleWsCommand,
      callApi: async (method, apiPath, parameters) => {
        pushLog(`API ${method}`, apiPath);
        if (isIntegration && pyBackend && String(apiPath).includes(`${domain}/image`)) {
          if (String(method).toUpperCase() === "POST") {
            return pyBackend.uploadImageFromFormData(parameters);
          }
        }
        return {};
      },
      fetchWithAuth: (path, init) => window.fetch(path, init),
      localize(key) {
        const tail = String(key || "").split(".").pop() || "";
        return tail.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      },
      loadBackendTranslation: async () => (key) => key,
      formatEntityState(stateObj, overrideState) {
        if (!stateObj) return "Unavailable";
        const raw = overrideState !== undefined ? overrideState : stateObj.state;
        const unit = stateObj.attributes?.unit_of_measurement;
        if (unit !== undefined && unit !== "" && !Number.isNaN(Number(raw))) {
          return `${raw} ${unit}`;
        }
        const s = String(raw ?? "");
        return s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Unavailable";
      },
      formatEntityAttributeValue(stateObj, attr, overrideVal) {
        if (!stateObj) return "";
        const val = overrideVal !== undefined ? overrideVal : stateObj.attributes?.[attr];
        if (val === undefined || val === null) return "";
        if (attr.includes("temperature")) {
          return `${val} ${stateObj.attributes?.temperature_unit || stateObj.attributes?.unit_of_measurement || "°C"}`;
        }
        return String(val);
      },
      formatEntityAttributeName(_stateObj, attr) {
        return String(attr || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      },
      formatEntityStateToParts(stateObj, overrideState) {
        const raw = overrideState !== undefined ? overrideState : stateObj?.state ?? "";
        const unit = stateObj?.attributes?.unit_of_measurement;
        const parts = [{ type: "value", value: String(raw) }];
        if (unit) {
          parts.push({ type: "literal", value: " " }, { type: "unit", value: String(unit) });
        }
        return parts;
      },
      formatEntityAttributeValueToParts(stateObj, attr, overrideVal) {
        const val = overrideVal !== undefined ? overrideVal : stateObj?.attributes?.[attr] ?? "";
        return [{ type: "value", value: String(val) }];
      },
      formatEntityName(stateObj, nameSpec, options) {
        if (typeof nameSpec === "string") return nameSpec;
        const friendly = stateObj?.attributes?.friendly_name || stateObj?.entity_id || "";
        if (!nameSpec) return friendly;
        const items = Array.isArray(nameSpec) ? nameSpec : [nameSpec];
        const sep = options?.separator ?? " ";
        const resolved = items
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            if (item.type === "text") return item.text || "";
            if (item.type === "area") return "Living Room";
            if (item.type === "floor") return "Ground Floor";
            return friendly;
          })
          .filter(Boolean);
        return resolved.join(sep) || friendly;
      },
    };
  }

  let currentHass = createHassSnapshot();

  function pushHassToMountedElements() {
    currentHass = createHassSnapshot();
    if (cardEl) {
      cardEl.hass = currentHass;
    }
    if (splitEditorEl) {
      splitEditorEl.hass = currentHass;
    }
    if (window.__FORGE_SANDBOX__) {
      window.__FORGE_SANDBOX__.hass = currentHass;
    }
  }

  function mutateEntityState(entityId, nextState, nextAttributes = null) {
    const prev = statesMap[entityId];
    if (!prev) return;
    const ts = nowIso();
    const updatedObj = {
      ...prev,
      state: String(nextState),
      attributes: nextAttributes ? { ...nextAttributes } : { ...prev.attributes },
      last_changed: String(nextState) !== prev.state ? ts : prev.last_changed,
      last_updated: ts,
    };
    // Reference-diff safe copy: unchanged entities keep their exact object identity!
    statesMap = {
      ...statesMap,
      [entityId]: updatedObj,
    };

    if (entityId === "weather.home" && statesMap["sun.sun"]) {
      const isNight = String(nextState) === "clear-night";
      statesMap = {
        ...statesMap,
        "sun.sun": {
          ...statesMap["sun.sun"],
          state: isNight ? "below_horizon" : "above_horizon",
          attributes: {
            ...statesMap["sun.sun"].attributes,
            elevation: isNight ? -14.2 : 41.8,
          },
          last_updated: ts,
        },
      };
    }

    pushHassToMountedElements();
    renderEntitiesPanel();
  }

  // Import primary and any companion card bundles
  const bundles = Array.isArray(cfg.bundles) && cfg.bundles.length > 0
    ? cfg.bundles
    : [
        {
          tag: slug,
          title: cfg.card_title,
          candidates: isIntegration
            ? [`./frontend/${slug}.js`, `./${domain}_static/${slug}.js`, `../custom_components/${domain}/frontend/${slug}.js`]
            : [`./${slug}.js`, `../${slug}.js`],
        },
      ];

  for (const bundle of bundles) {
    await importFirstAvailable(bundle.candidates);
  }

  const cardChoices = [];
  const seenCardTags = new Set();
  for (const b of bundles) {
    if (!b?.tag || seenCardTags.has(b.tag)) continue;
    seenCardTags.add(b.tag);
    cardChoices.push({ tag: b.tag, title: b.title || b.tag });
  }
  if (Array.isArray(window.customCards)) {
    for (const entry of window.customCards) {
      const candTag = String(entry?.type || "").replace(/^custom:/, "").trim();
      if (!candTag || seenCardTags.has(candTag) || !customElements.get(candTag)) continue;
      seenCardTags.add(candTag);
      cardChoices.push({ tag: candTag, title: entry?.name || candTag });
    }
  }

  if (cardChoices.length > 1) {
    const switcherWrap = document.getElementById("sbx-card-switcher-wrap");
    const switcher = document.getElementById("sbx-card-switcher");
    if (switcherWrap && switcher) {
      switcherWrap.hidden = false;
      switcher.innerHTML = cardChoices
        .map(
          (c) =>
            `<option value="${escapeSandboxHtml(c.tag)}" ${c.tag === activeCardTag ? "selected" : ""}>${escapeSandboxHtml(c.title)}</option>`
        )
        .join("");
      switcher.addEventListener("change", () => {
        activeCardTag = switcher.value;
        mountStage();
      });
    }
  }

  const stagePane = document.getElementById("sbx-stage-pane");
  const stageMount = document.getElementById("sbx-stage-mount");
  let activeCardConfigs = {};

  function getCardConfigForTag(tag) {
    if (activeCardConfigs[tag]) return deepClone(activeCardConfigs[tag]);
    const CardCtor = customElements.get(tag);
    let stub = {};
    if (CardCtor && typeof CardCtor.getStubConfig === "function") {
      try {
        stub = CardCtor.getStubConfig(currentHass, Object.keys(statesMap), Object.keys(statesMap)) || {};
      } catch (_) {
        stub = CardCtor.getStubConfig() || {};
      }
    }
    const seeded = {
      type: `custom:${tag}`,
      ...deepClone(stub),
      ...(tag === slug && cfg.initial_card_config ? deepClone(cfg.initial_card_config) : {}),
    };
    if (!seeded.card_id) {
      seeded.card_id = `sandbox_${tag.replace(/-/g, "_")}`;
    }
    activeCardConfigs[tag] = seeded;
    return deepClone(seeded);
  }

  function mountStage() {
    if (!stageMount || !stagePane) return;
    stagePane.dataset.layout = activeLayout;
    stageMount.innerHTML = "";
    splitEditorEl = null;

    let resolvedTag = activeCardTag;
    let CardCtor = customElements.get(resolvedTag);
    if (!CardCtor && Array.isArray(window.customCards) && window.customCards.length > 0) {
      for (const entry of window.customCards) {
        const candTag = String(entry?.type || "").replace(/^custom:/, "");
        if (candTag && customElements.get(candTag)) {
          resolvedTag = candTag;
          activeCardTag = candTag;
          CardCtor = customElements.get(candTag);
          break;
        }
      }
    }
    if (!CardCtor) {
      throw new Error(`Custom element <${activeCardTag}> did not register.`);
    }

    const cardConfig = getCardConfigForTag(resolvedTag);
    const el = document.createElement(resolvedTag);
    el.addEventListener("hass-more-info", (ev) => {
      pushLog("hass-more-info", ev.detail?.entityId || "(none)");
    });

    if (activeLayout === "panel") {
      const panelWrap = document.createElement("hui-panel-view");
      el.isPanel = true;
      el.setConfig(cardConfig);
      panelWrap.appendChild(el);
      stageMount.appendChild(panelWrap);
    } else if (activeLayout === "split-editor") {
      const cardCol = document.createElement("div");
      cardCol.style.minWidth = "0";
      el.setConfig(cardConfig);
      cardCol.appendChild(el);

      const editorCol = document.createElement("div");
      editorCol.className = "sbx-editor-card";
      const editorHeading = document.createElement("h2");
      editorHeading.textContent = `Visual Card Editor (<${activeCardTag}-editor>)`;
      editorCol.appendChild(editorHeading);

      if (typeof CardCtor.getConfigElement === "function") {
        Promise.resolve(CardCtor.getConfigElement()).then((ed) => {
          if (!ed) return;
          splitEditorEl = ed;
          ed.hass = currentHass;
          if (typeof ed.setConfig === "function") {
            ed.setConfig(cardConfig);
          }
          ed.addEventListener("config-changed", (ev) => {
            const nextCfg = ev.detail?.config;
            if (!nextCfg) return;
            activeCardConfigs[activeCardTag] = deepClone(nextCfg);
            pushLog("config-changed", JSON.stringify(nextCfg));
            el.setConfig(deepClone(nextCfg));
            renderBackendInspector();
          });
          editorCol.appendChild(ed);
        });
      }
      stageMount.append(cardCol, editorCol);
    } else {
      el.isPanel = false;
      el.setConfig(cardConfig);
      stageMount.appendChild(el);
    }

    cardEl = el;
    cardEl.hass = currentHass;

    if (window.__FORGE_SANDBOX__) {
      window.__FORGE_SANDBOX__.cardEl = cardEl;
      window.__FORGE_SANDBOX__.activeCardTag = activeCardTag;
    }
    renderBackendInspector();
  }

  /* ------------------------------ UI Controls ---------------------------- */

  function renderEntitiesPanel() {
    const panel = document.getElementById("sbx-entities-panel");
    if (!panel) return;

    const st = pyBackend?.state?.station || {};
    const isBcast = Boolean(st.is_broadcasting);
    const lifeboat = Boolean(st.lifeboat_active);
    const bufSec = Number(st.buffer_seconds || 0).toFixed(1);
    const alphaVal = Number(st.noise_alpha || 1.43).toFixed(2);
    const reconnects = Number(st.watchdog_reconnects || 0);
    const cond = String(st.telemetry_summary?.weather_condition || "clear-night");

    const speakerIds = Object.keys(statesMap)
      .filter((eid) => eid.startsWith("media_player."))
      .sort();
    const activeSubs = new Map((st.subscribers || []).map((s) => [s.entity_id, s]));

    const telemetryPresets = [
      { id: "clear-night", label: "Clear Night", tempDelta: 2.4, activity: 0.42, weather: "clear-night" },
      { id: "rainy", label: "Rainy Evening", tempDelta: 4.1, activity: 0.55, weather: "rainy" },
      { id: "windy", label: "Windy Front", tempDelta: 5.8, activity: 0.61, weather: "windy" },
      { id: "busy-day", label: "Busy Day", tempDelta: 1.9, activity: 0.92, weather: "partlycloudy" },
    ];

    const speakerRowsHtml = speakerIds
      .map((eid) => {
        const ent = statesMap[eid];
        const sub = activeSubs.get(eid);
        const name = ent?.attributes?.friendly_name || eid;
        const volPct = Math.round(Number(ent?.attributes?.volume_level ?? 0.3) * 100);
        const isPlaying = Boolean(sub);
        return `
          <div class="sbx-field-row" data-sandbox-entity="${escapeSandboxHtml(eid)}">
            <div style="min-width:0;">
              <div style="font-weight:600;color:var(--primary-text-color);">${escapeSandboxHtml(name)}</div>
              <div class="sbx-entity-id">${escapeSandboxHtml(eid)} · Vol ${volPct}%</div>
            </div>
            <button type="button" class="sbx-chip" data-act="toggle-speaker" data-eid="${escapeSandboxHtml(eid)}" data-active="${isPlaying}">
              ${isPlaying ? "STREAMING" : "IDLE"}
            </button>
          </div>
        `;
      })
      .join("");

    panel.innerHTML = `
      <div class="sbx-entity-box">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">1. Shared DSP Engine &amp; Ring Buffer</div>
            <div class="sbx-entity-id">22.05 kHz 16-bit mono PCM · α ${escapeSandboxHtml(alphaVal)}</div>
          </div>
          <span class="sbx-state-badge">${isBcast ? (lifeboat ? "LIFEBOAT" : "BROADCASTING") : "DORMANT (0% DSP)"}</span>
        </div>
        <div class="sbx-field-row">
          <span>Ring Buffer</span>
          <span class="sbx-state-badge">${escapeSandboxHtml(bufSec)} s / 30.0 s</span>
        </div>
        <div class="sbx-field-row">
          <span>Watchdog Reconnects</span>
          <span class="sbx-state-badge">${reconnects}</span>
        </div>
        <div class="sbx-chip-row">
          <button type="button" class="sbx-chip" data-act="toggle-lifeboat" data-active="${lifeboat}" ${isBcast ? "" : "disabled"}>
            ${lifeboat ? "Recover From Lifeboat" : "Simulate 3:00 AM Backup (Lifeboat)"}
          </button>
          <button type="button" class="sbx-chip" data-act="simulate-cast-drop" ${isBcast ? "" : "disabled"}>
            Simulate Cast Drop
          </button>
        </div>
      </div>

      <div class="sbx-entity-box">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">2. Local LAN Speakers (${speakerIds.length})</div>
            <div class="sbx-entity-id">Click a room or use Tune In Speaker</div>
          </div>
          <span class="sbx-state-badge">${activeSubs.size} Active</span>
        </div>
        ${speakerRowsHtml}
      </div>

      <div class="sbx-entity-box" data-sandbox-entity="weather.home">
        <div class="sbx-entity-head">
          <div>
            <div class="sbx-entity-name">3. Nightly Telemetry Context</div>
            <div class="sbx-entity-id">Feeds Preview &amp; Telemetry Drift</div>
          </div>
          <span class="sbx-state-badge">${escapeSandboxHtml(cond)}</span>
        </div>
        <div class="sbx-chip-row">
          ${telemetryPresets
            .map(
              (p) =>
                `<button type="button" class="sbx-chip" data-act="telemetry-preset" data-preset="${escapeSandboxHtml(p.id)}" data-active="${cond === p.id}">${escapeSandboxHtml(p.label)}</button>`
            )
            .join("")}
        </div>
      </div>
    `;

    panel.querySelector('[data-act="toggle-lifeboat"]')?.addEventListener("click", () => {
      if (!pyBackend) return;
      pyBackend.mutate(getActiveUser(), "toggle_lifeboat", {});
      pushLog("DSP", pyBackend.state.station?.lifeboat_active ? "Lifeboat 4s loop active (4.2 s)" : "Ring buffer recovered (24.0 s)");
      renderEntitiesPanel();
      renderBackendInspector();
    });

    panel.querySelector('[data-act="simulate-cast-drop"]')?.addEventListener("click", () => {
      if (!pyBackend) return;
      pyBackend.mutate(getActiveUser(), "simulate_cast_drop", {});
      pushLog("WATCHDOG", "Silent 0.0-vol Cast reconnect completed (+1)");
      renderEntitiesPanel();
      renderBackendInspector();
    });

    for (const btn of panel.querySelectorAll('[data-act="toggle-speaker"]')) {
      btn.addEventListener("click", () => {
        if (!pyBackend) return;
        const eid = btn.dataset.eid;
        if (!eid) return;
        const isOn = activeSubs.has(eid);
        try {
          if (isOn) {
            pyBackend.mutate(getActiveUser(), "stop_speakers", { entity_ids: [eid] });
          } else {
            pyBackend.mutate(getActiveUser(), "start_speakers", {
              entity_ids: [eid],
              sleep_volume: st.default_sleep_volume ?? 0.25,
              duration_minutes: 60,
            });
          }
          syncAetherEntitiesFromBackend();
          renderEntitiesPanel();
          renderBackendInspector();
        } catch (err) {
          pushLog("ACL", err?.message || String(err));
        }
      });
    }

    for (const chip of panel.querySelectorAll('[data-act="telemetry-preset"]')) {
      chip.addEventListener("click", () => {
        const preset = telemetryPresets.find((p) => p.id === chip.dataset.preset);
        if (!preset || !pyBackend) return;
        mutateEntityState("weather.home", preset.weather);
        pyBackend.mutate(getActiveUser(), "set_telemetry_context", {
          weather_condition: preset.id,
          temp_delta_c: preset.tempDelta,
          activity_score: preset.activity,
        });
        pushLog("TELEMETRY", `Context -> ${preset.label} (Δ${preset.tempDelta}°C, act ${preset.activity})`);
        renderEntitiesPanel();
        renderBackendInspector();
      });
    }
  }

  function renderBackendInspector() {
    const panel = document.getElementById("sbx-backend-panel");
    if (!panel) return;
    const activeCfg = activeCardConfigs[activeCardTag] || {};

    if (isIntegration && pyBackend) {
      const domainSvcs = Object.keys(cfg.services?.[domain] || {});
      const wsCmds = cfg.ws_commands || [`${domain}/get_state`, `${domain}/subscribe`, `${domain}/mutate`];
      panel.innerHTML = `
        <div class="sbx-entity-box">
          <div class="sbx-entity-head">
            <div class="sbx-entity-name">Simulated Python Integration (\`${escapeSandboxHtml(domain)}\`)</div>
            <span class="sbx-state-badge">rev ${Number(pyBackend.state.revision) || 1}</span>
          </div>
          <div class="sbx-entity-id">Active WS: ${escapeSandboxHtml(wsCmds.join(", "))}</div>
          ${
            domainSvcs.length > 0
              ? `<div class="sbx-chip-row">${domainSvcs
                  .map(
                    (svc) =>
                      `<button type="button" class="sbx-chip" data-run-svc="${escapeSandboxHtml(svc)}">${escapeSandboxHtml(`${domain}.${svc}`)}</button>`
                  )
                  .join("")}</div>`
              : ""
          }
          <pre class="sbx-code" data-sandbox-role="integration-store-json">${escapeSandboxHtml(
            JSON.stringify(pyBackend.state, null, 2)
          )}</pre>
        </div>
        <div class="sbx-entity-box">
          <div class="sbx-entity-name">Active Card Config (\`custom:${escapeSandboxHtml(activeCardTag)}\`)</div>
          <pre class="sbx-code">${escapeSandboxHtml(JSON.stringify(activeCfg, null, 2))}</pre>
        </div>
      `;
      for (const btn of panel.querySelectorAll("[data-run-svc]")) {
        btn.addEventListener("click", () => {
          handleServiceCall(domain, btn.dataset.runSvc, {});
        });
      }
    } else {
      const gridOpts = typeof cardEl?.getGridOptions === "function" ? cardEl.getGridOptions() : null;
      const cardSize = typeof cardEl?.getCardSize === "function" ? cardEl.getCardSize() : null;
      panel.innerHTML = `
        <div class="sbx-entity-box">
          <div class="sbx-entity-head">
            <div class="sbx-entity-name">Card Config (\`custom:${escapeSandboxHtml(activeCardTag)}\`)</div>
            <span class="sbx-state-badge">Size: ${escapeSandboxHtml(cardSize ?? "?")}</span>
          </div>
          ${
            gridOpts
              ? `<div class="sbx-entity-id">getGridOptions(): ${escapeSandboxHtml(JSON.stringify(gridOpts))}</div>`
              : ""
          }
          <pre class="sbx-code">${escapeSandboxHtml(JSON.stringify(activeCfg, null, 2))}</pre>
        </div>
      `;
    }
  }

  // Wire topbar & tab events
  for (const tabBtn of document.querySelectorAll(".sbx-tab")) {
    tabBtn.addEventListener("click", () => {
      const target = tabBtn.dataset.tab;
      for (const b of document.querySelectorAll(".sbx-tab")) {
        b.setAttribute("aria-selected", String(b === tabBtn));
      }
      for (const p of document.querySelectorAll(".sbx-tab-panel")) {
        p.dataset.active = String(p.dataset.panel === target);
      }
    });
  }

  document.getElementById("sbx-theme-btn")?.addEventListener("click", (ev) => {
    activeTheme = activeTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.haTheme = activeTheme;
    ev.currentTarget.textContent = `Theme: ${activeTheme === "dark" ? "Dark" : "Light"}`;
    pushHassToMountedElements();
  });

  document.getElementById("sbx-sidebar-btn")?.addEventListener("click", () => {
    const ws = document.getElementById("sbx-workspace");
    if (ws) {
      ws.dataset.sidebar = ws.dataset.sidebar === "closed" ? "open" : "closed";
    }
  });

  document.getElementById("sbx-layout-select")?.addEventListener("change", (ev) => {
    activeLayout = ev.target.value;
    mountStage();
  });

  document.getElementById("sbx-grid-cols")?.addEventListener("input", (ev) => {
    const cols = Number(ev.target.value) || 12;
    const px = Math.round((cols / 12) * 620);
    stagePane?.style.setProperty("--sbx-sections-width", `${px}px`);
    const lbl = document.getElementById("sbx-grid-label");
    if (lbl) lbl.textContent = `Sections Grid: ${cols} / 12 columns (${px}px)`;
  });

  document.getElementById("sbx-user-switcher")?.addEventListener("change", (ev) => {
    activeUserRole = ev.target.value;
    pushLog("Auth Switch", `${getActiveUser().name} (is_admin=${getActiveUser().is_admin})`);
    pushHassToMountedElements();
    if (pyBackend) pyBackend._notifySubscribers();
  });

  document.getElementById("sbx-reset-btn")?.addEventListener("click", () => {
    try {
      window.sessionStorage.clear();
      for (const k of Object.keys(window.localStorage)) {
        if (k.includes(slug.replace(/-/g, "_")) || k.includes(slug)) {
          window.localStorage.removeItem(k);
        }
      }
    } catch (_) {}
    statesMap = buildDefaultFakeStates(cfg.extra_entities || {}, cfg.use_generic_entities !== false);
    activeCardConfigs = {};
    if (pyBackend) pyBackend.reset();
    pushHassToMountedElements();
    renderEntitiesPanel();
    mountStage();
    pushLog("Reset", "Restored default in-memory entities & card state");
  });

  window.__FORGE_SANDBOX__ = {
    ready: false,
    mode: cfg.target_type,
    slug,
    domain,
    cardEl: null,
    hass: currentHass,
    pyBackend,
    callLog,
    setEntityState: mutateEntityState,
    switchUser(role) {
      activeUserRole = role === "member" ? "member" : "admin";
      const sel = document.getElementById("sbx-user-switcher");
      if (sel) sel.value = activeUserRole;
      pushHassToMountedElements();
      if (pyBackend) pyBackend._notifySubscribers();
    },
    switchTheme(theme) {
      activeTheme = theme === "light" ? "light" : "dark";
      document.documentElement.dataset.haTheme = activeTheme;
      pushHassToMountedElements();
    },
    switchLayout(layout) {
      activeLayout = layout;
      mountStage();
    },
  };

  renderEntitiesPanel();
  mountStage();
  window.__FORGE_SANDBOX__.ready = true;
  document.body.dataset.sandboxReady = "true";
}

bootstrapSandbox().catch((err) => {
  console.error("[forge-ha-sandbox] Failed to initialize sandbox:", err);
  const banner = document.getElementById("sbx-error-banner");
  if (banner) {
    banner.style.display = "block";
    banner.textContent = `Sandbox initialization error: ${err?.message || err}`;
  }
  document.body.dataset.sandboxError = String(err?.message || err);
});
