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
  "mdi:waveform":
    "M22 12L20 13L19 14L18 13L17 16L16 13L15 21L14 13L13 15L12 14L11 17L10 13L9 22L8 13L7 19L6 13L5 14L4 13L2 12L4 11L5 10L6 11L7 5L8 11L9 2L10 11L11 7L12 10L13 9L14 11L15 3L16 11L17 8L18 11L19 10L20 11L22 12Z",
  "mdi:cog":
    "M12 15.5A3.5 3.5 0 0 1 8.5 12A3.5 3.5 0 0 1 12 8.5A3.5 3.5 0 0 1 15.5 12A3.5 3.5 0 0 1 12 15.5M19.43 12.97C19.47 12.65 19.5 12.33 19.5 12C19.5 11.67 19.47 11.34 19.43 11L21.54 9.37C21.73 9.22 21.78 8.95 21.66 8.73L19.66 5.27C19.54 5.05 19.27 4.96 19.05 5.05L16.56 6.05C16.04 5.66 15.5 5.32 14.87 5.07L14.5 2.42C14.46 2.18 14.25 2 14 2H10C9.75 2 9.54 2.18 9.5 2.42L9.13 5.07C8.5 5.32 7.96 5.66 7.44 6.05L4.95 5.05C4.73 4.96 4.46 5.05 4.34 5.27L2.34 8.73C2.21 8.95 2.27 9.22 2.46 9.37L4.57 11C4.53 11.34 4.5 11.67 4.5 12C4.5 12.33 4.53 12.65 4.57 12.97L2.46 14.63C2.27 14.78 2.21 15.05 2.34 15.27L4.34 18.73C4.46 18.95 4.73 19.03 4.95 18.95L7.44 17.94C7.96 18.34 8.5 18.68 9.13 18.93L9.5 21.58C9.54 21.82 9.75 22 10 22H14C14.25 22 14.46 21.82 14.5 21.58L14.87 18.93C15.5 18.67 16.04 18.34 16.56 17.94L19.05 18.95C19.27 19.03 19.54 18.95 19.66 18.73L21.66 15.27C21.78 15.05 21.73 14.78 21.54 14.63L19.43 12.97Z",
  "mdi:close":
    "M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12L19 6.41Z",
  "mdi:headphones":
    "M12 1C7 1 3 5 3 10V17A3 3 0 0 0 6 20H9V12H5V10A7 7 0 0 1 12 3A7 7 0 0 1 19 10V12H15V20H18A3 3 0 0 0 21 17V10C21 5 17 1 12 1Z",
  "mdi:stop":
    "M18 18H6V6H18V18Z",
  "mdi:stop-circle-outline":
    "M12 2A10 10 0 0 0 2 12A10 10 0 0 0 12 22A10 10 0 0 0 22 12A10 10 0 0 0 12 2M12 4A8 8 0 0 1 20 12A8 8 0 0 1 12 20A8 8 0 0 1 4 12A8 8 0 0 1 12 4M9 9V15H15V9H9Z",
  "mdi:cast-audio":
    "M1 18V21H4A3 3 0 0 0 1 18M1 14V16A5 5 0 0 1 6 21H8A7 7 0 0 0 1 14M1 10V12A9 9 0 0 1 10 21H12C12 14.92 7.07 10 1 10M21 3H3C1.89 3 1 3.89 1 5V8H3V5H21V19H14V21H21A2 2 0 0 0 23 19V5C23 3.89 22.1 3 21 3M17 7A2 2 0 0 0 15 9A2 2 0 0 0 17 11A2 2 0 0 0 19 9A2 2 0 0 0 17 7M17 12A3.5 3.5 0 0 0 13.5 15.5A3.5 3.5 0 0 0 17 19A3.5 3.5 0 0 0 20.5 15.5A3.5 3.5 0 0 0 17 12Z",
  "mdi:shuffle-variant":
    "M14.83 13.41L13.42 14.82L16.55 17.95L14.5 20H20V14.5L17.96 16.54L14.83 13.41M14.5 4L16.54 6.04L4 18.59L5.41 20L17.96 7.46L20 9.5V4M10.59 9.17L5.41 4L4 5.41L9.17 10.58L10.59 9.17Z",
  "mdi:dice-multiple-outline":
    "M19 3H9A2 2 0 0 0 7 5V15A2 2 0 0 0 9 17H19A2 2 0 0 0 21 15V5A2 2 0 0 0 19 3M19 15H9V5H19V15M11 7.5A1.5 1.5 0 1 1 12.5 9A1.5 1.5 0 0 1 11 7.5M15.5 12A1.5 1.5 0 1 1 17 13.5A1.5 1.5 0 0 1 15.5 12M5 7H3V19A2 2 0 0 0 5 21H17V19H5V7Z",
  "mdi:shield-sync-outline":
    "M12 1L3 5V11C3 16.55 6.84 21.74 12 23C17.16 21.74 21 16.55 21 11V5L12 1M19 11C19 15.52 16.02 19.69 12 20.93C7.98 19.69 5 15.52 5 11V6.3L12 3.19L19 6.3V11M12 7A5 5 0 0 0 7 12H9A3 3 0 0 1 12 9V11L15 8L12 5V7M12 17A5 5 0 0 0 17 12H15A3 3 0 0 1 12 15V13L9 16L12 19V17Z",
  "mdi:shield-lock-outline":
    "M12 1L3 5V11C3 16.55 6.84 21.74 12 23C17.16 21.74 21 16.55 21 11V5L12 1M19 11C19 15.52 16.02 19.69 12 20.93C7.98 19.69 5 15.52 5 11V6.3L12 3.19L19 6.3V11M12 7A3 3 0 0 0 9 10V11H8V16H16V11H15V10A3 3 0 0 0 12 7M12 8.5A1.5 1.5 0 0 1 13.5 10V11H10.5V10A1.5 1.5 0 0 1 12 8.5Z",
  "mdi:information-outline":
    "M11 9H13V7H11M12 20C7.59 20 4 16.41 4 12C4 7.59 7.59 4 12 4C16.41 4 20 7.59 20 12C20 16.41 16.41 20 12 20M12 2A10 10 0 0 0 2 12A10 10 0 0 0 12 22A10 10 0 0 0 22 12A10 10 0 0 0 12 2M11 17H13V11H11V17Z",
  "mdi:restore":
    "M13 3A9 9 0 0 0 4 12H1L4.89 15.89L4.96 16.03L9 12H6A7 7 0 0 1 13 5A7 7 0 0 1 20 12A7 7 0 0 1 13 19C11.07 19 9.32 18.21 8.06 16.94L6.64 18.36C8.27 20 10.5 21 13 21A9 9 0 0 0 22 12A9 9 0 0 0 13 3Z",
  "mdi:grain":
    "M10 12A2 2 0 1 0 12 10A2 2 0 0 0 10 12M6 8A2 2 0 1 0 8 6A2 2 0 0 0 6 8M6 16A2 2 0 1 0 8 14A2 2 0 0 0 6 16M18 8A2 2 0 1 0 16 6A2 2 0 0 0 18 8M14 20A2 2 0 1 0 12 18A2 2 0 0 0 14 20M14 4A2 2 0 1 0 12 2A2 2 0 0 0 14 4M18 16A2 2 0 1 0 16 14A2 2 0 0 0 18 16Z",
  "mdi:fan":
    "M12 11A1 1 0 0 0 11 12A1 1 0 0 0 12 13A1 1 0 0 0 13 12A1 1 0 0 0 12 11M12.5 2C17 2 17.11 5.57 14.75 6.75C13.76 7.24 13.32 8.29 13.13 9.22C13.61 9.42 14.03 9.73 14.35 10.13C18.05 8.13 22.03 8.92 22.03 12.5C22.03 17 18.46 17.1 17.28 14.73C16.78 13.74 15.72 13.3 14.79 13.11C14.59 13.59 14.28 14 13.88 14.34C15.87 18.03 15.08 22 11.5 22C7 22 6.91 18.42 9.27 17.24C10.25 16.75 10.69 15.71 10.89 14.79C10.4 14.59 9.97 14.27 9.65 13.87C5.96 15.85 2 15.07 2 11.5C2 7 5.56 6.89 6.74 9.26C7.24 10.25 8.29 10.68 9.22 10.87C9.41 10.39 9.73 9.97 10.14 9.65C8.15 5.96 8.94 2 12.5 2Z",
  "mdi:air-filter":
    "M4 3H20A2 2 0 0 1 22 5V19A2 2 0 0 1 20 21H4A2 2 0 0 1 2 19V5A2 2 0 0 1 4 3M4 5V19H20V5H4M6 7H18V9H6V7M6 11H18V13H6V11M6 15H18V17H6V15Z",
  "mdi:volume-off":
    "M12 4L9.91 6.09L12 8.18M4.27 3L3 4.27L7.73 9H3V15H7L12 20V13.27L16.25 17.53C15.58 18.04 14.83 18.46 14 18.7V20.77C15.38 20.45 16.63 19.82 17.68 18.96L19.73 21L21 19.73L12 10.73M19 12C19 12.94 18.8 13.82 18.46 14.64L19.97 16.15C20.62 14.91 21 13.5 21 12C21 7.72 18 4.14 14 3.23V5.29C16.89 6.15 19 8.83 19 12M16.5 12C16.5 10.23 15.5 8.71 14 7.97V10.18L16.45 12.63C16.5 12.43 16.5 12.21 16.5 12Z",
  "mdi:waves":
    "M2 15C3.67 15 4.5 14.17 5.33 13.33C6.17 12.5 7 11.67 8.67 11.67C10.33 11.67 11.17 12.5 12 13.33C12.83 14.17 13.67 15 15.33 15C17 15 17.83 14.17 18.67 13.33C19.5 12.5 20.33 11.67 22 11.67V13.67C21 13.67 20.5 14.17 19.67 15C18.83 15.83 17.67 17 15.33 17C13 17 11.83 15.83 11 15C10.17 14.17 9.67 13.67 8.67 13.67C7.67 13.67 7.17 14.17 6.33 15C5.5 15.83 4.33 17 2 17V15M2 9C3.67 9 4.5 8.17 5.33 7.33C6.17 6.5 7 5.67 8.67 5.67C10.33 5.67 11.17 6.5 12 7.33C12.83 8.17 13.67 9 15.33 9C17 9 17.83 8.17 18.67 7.33C19.5 6.5 20.33 5.67 22 5.67V7.67C21 7.67 20.5 8.17 19.67 9C18.83 9.83 17.67 11 15.33 11C13 11 11.83 9.83 11 9C10.17 8.17 9.67 7.67 8.67 7.67C7.67 7.67 7.17 8.17 6.33 9C5.5 9.83 4.33 11 2 11V9Z",
  "mdi:weather-rainy":
    "M9 20A1 1 0 0 1 8 21A1 1 0 0 1 7 20V18A1 1 0 0 1 8 17A1 1 0 0 1 9 18V20M13 21A1 1 0 0 1 12 22A1 1 0 0 1 11 21V18A1 1 0 0 1 12 17A1 1 0 0 1 13 18V21M17 20A1 1 0 0 1 16 21A1 1 0 0 1 15 20V18A1 1 0 0 1 16 17A1 1 0 0 1 17 18V20M6 16A5 5 0 0 1 1 11A5 5 0 0 1 6 6C7 3.65 9.3 2 12 2C15.43 2 18.24 4.66 18.5 8.03L19 8A4 4 0 0 1 23 12A4 4 0 0 1 19 16H6Z",
  "mdi:weather-lightning-rainy":
    "M6 16A5 5 0 0 1 1 11A5 5 0 0 1 6 6C7 3.65 9.3 2 12 2C15.43 2 18.24 4.66 18.5 8.03L19 8A4 4 0 0 1 23 12A4 4 0 0 1 19 16H17L15 22L16 18H13L15 12H10L8 16H6M6 18H8V21H6V18Z",
  "mdi:weather-windy":
    "M4 10A1 1 0 0 1 3 9A1 1 0 0 1 4 8H12A2 2 0 0 0 14 6A2 2 0 0 0 12 4C11.45 4 10.95 4.22 10.59 4.59C10.2 5 9.56 5 9.17 4.59C8.78 4.2 8.78 3.56 9.17 3.17C9.9 2.45 10.9 2 12 2A4 4 0 0 1 16 6A4 4 0 0 1 12 10H4M19 12A1 1 0 0 0 20 11A1 1 0 0 0 19 10H4A1 1 0 0 0 3 11A1 1 0 0 0 4 12H19M14 14H4A1 1 0 0 0 3 15A1 1 0 0 0 4 16H14A2 2 0 0 1 16 18A2 2 0 0 1 14 20C13.45 20 12.95 19.78 12.59 19.41C12.2 19 11.56 19 11.17 19.41C10.78 19.8 10.78 20.44 11.17 20.83C11.9 21.55 12.9 22 14 22A4 4 0 0 0 18 18A4 4 0 0 0 14 14Z",
  "mdi:cloud-off-outline":
    "M19.35 10.04C18.67 6.59 15.64 4 12 4C10.52 4 9.15 4.43 7.98 5.17L9.45 6.64C10.22 6.23 11.08 6 12 6C15.04 6 17.5 8.46 17.5 11.5V12H19C20.66 12 22 13.34 22 15C22 16.13 21.37 17.11 20.44 17.62L21.88 19.06C23.16 18.17 24 16.68 24 15C24 12.36 21.95 10.22 19.35 10.04M3 5.27L5.75 8.01C2.56 8.15 0 10.77 0 14C0 17.31 2.69 20 6 20H17.73L19.73 22L21 20.73L4.27 4L3 5.27M7.73 10L15.73 18H6C3.79 18 2 16.21 2 14C2 11.79 3.79 10 6 10H7.73Z",
  "mdi:progress-clock":
    "M13 7H11V13L16.2 16.1L17 14.9L12.5 12.2V7H13M12 2A10 10 0 0 0 2 12A10 10 0 0 0 12 22A10 10 0 0 0 22 12A10 10 0 0 0 12 2M12 20A8 8 0 0 1 4 12A8 8 0 0 1 12 4A8 8 0 0 1 20 12A8 8 0 0 1 12 20Z",
  "mdi:check-circle-outline":
    "M12 2A10 10 0 1 0 22 12A10 10 0 0 0 12 2M12 20A8 8 0 1 1 20 12A8 8 0 0 1 12 20M16.59 7.58L10 14.17L7.41 11.59L6 13L10 17L18 9L16.59 7.58Z",
  "mdi:alert-circle-outline":
    "M11 15H13V17H11V15M11 7H13V13H11V7M12 2A10 10 0 1 0 22 12A10 10 0 0 0 12 2M12 20A8 8 0 1 1 20 12A8 8 0 0 1 12 20Z",
  "mdi:file-music-outline":
    "M14 2H6A2 2 0 0 0 4 4V20A2 2 0 0 0 6 22H18A2 2 0 0 0 20 20V8L14 2M18 20H6V4H13V9H18V20M13 13V17.5A2.5 2.5 0 1 1 11.5 15.22V11H16V13H13Z",
  "mdi:autorenew":
    "M12 6V9L16 5L12 1V4A8 8 0 0 0 5.24 16.26L6.7 14.8A5.87 5.87 0 0 1 6 12A6 6 0 0 1 12 6M18.76 7.74L17.3 9.2A5.87 5.87 0 0 1 18 12A6 6 0 0 1 12 18V15L8 19L12 23V20A8 8 0 0 0 18.76 7.74Z",
  "mdi:download":
    "M5 20H19V18H5M19 9H15V3H9V9H5L12 16L19 9Z",
  "mdi:trash-can-outline":
    "M9 3V4H4V6H5V19A2 2 0 0 0 7 21H17A2 2 0 0 0 19 19V6H20V4H15V3H9M7 6H17V19H7V6M9 8V17H11V8H9M13 8V17H15V8H13Z",
  "mdi:check":
    "M21 7L9 19L3.5 13.5L4.91 12.09L9 16.17L19.59 5.59L21 7Z",
  "mdi:content-save-outline":
    "M17 3H5A2 2 0 0 0 3 5V19A2 2 0 0 0 5 21H19A2 2 0 0 0 21 19V7L17 3M19 19H5V5H16.17L19 7.83V19M12 12A3 3 0 1 0 15 15A3 3 0 0 0 12 12M6 6H15V10H6V6Z",
  "mdi:bookmark-music-outline":
    "M17 3H7A2 2 0 0 0 5 5V21L12 18L19 21V5A2 2 0 0 0 17 3M17 18L12 15.82L7 18V5H17V18M12.5 7V11.27A2 2 0 1 0 14 13.2V8.5H16V7H12.5Z",
  "mdi:bookmark-plus-outline":
    "M17 18V5H7V18L12 15.82L17 18M17 3A2 2 0 0 1 19 5V21L12 18L5 21V5C5 3.89 5.9 3 7 3H17M11 7H13V9H15V11H13V13H11V11H9V9H11V7Z",
  "mdi:pencil-outline":
    "M14.06 9L15 9.94L5.92 19H5V18.08L14.06 9M17.66 3C17.41 3 17.15 3.1 16.96 3.29L15.13 5.12L18.88 8.87L20.71 7.04C21.1 6.65 21.1 6 20.71 5.63L18.37 3.29C18.17 3.09 17.92 3 17.66 3M14.06 6.19L3 17.25V21H6.75L17.81 9.94L14.06 6.19Z",
  "mdi:delete-outline":
    "M6 19A2 2 0 0 0 8 21H16A2 2 0 0 0 18 19V7H6V19M8 9H16V19H8V9M15.5 4L14.5 3H9.5L8.5 4H5V6H19V4H15.5Z",
});

function resolveSandboxMdiPath(iconName) {
  const key = String(iconName || "").trim();
  return SANDBOX_MDI_PATHS[key] || SANDBOX_MDI_PATHS["mdi:gauge"];
}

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
  const path = resolveSandboxMdiPath(iconName);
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

if (!customElements.get("ha-icon")) {
  class ForgeSandboxHaIcon extends HTMLElement {
    static get isForgeSandboxShim() {
      return true;
    }

    static get observedAttributes() {
      return ["icon"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._icon = "";
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: var(--mdc-icon-size, 24px);
            height: var(--mdc-icon-size, 24px);
            line-height: 0;
            vertical-align: middle;
          }
          svg {
            width: 100%;
            height: 100%;
            display: block;
            fill: currentColor;
          }
        </style>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path /></svg>
      `;
      this._pathEl = this.shadowRoot.querySelector("path");
    }

    connectedCallback() {
      this._syncIcon();
    }

    attributeChangedCallback() {
      this._syncIcon();
    }

    set icon(val) {
      const next = val ? String(val) : "";
      this._icon = next;
      if (this.getAttribute("icon") !== next) {
        if (next) {
          this.setAttribute("icon", next);
        } else {
          this.removeAttribute("icon");
        }
      } else {
        this._syncIcon();
      }
    }

    get icon() {
      return this._icon || this.getAttribute("icon") || "";
    }

    _syncIcon() {
      if (!this._pathEl) return;
      const name = this._icon || this.getAttribute("icon") || "";
      this._pathEl.setAttribute("d", resolveSandboxMdiPath(name));
    }
  }
  customElements.define("ha-icon", ForgeSandboxHaIcon);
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
      cond === "rainy" ? 6 : cond === "windy" ? 4 : cond === "busy-day" ? 9 : 1.6;
    const weatherNatureNudge =
      cond === "rainy" ? 12 : cond === "windy" ? 8 : cond === "busy-day" ? 5 : 0.8;
    const scale = drift / 100;
    const warmthNudgeApplied = Number((weatherWarmthNudge * scale).toFixed(1));
    const natureNudgeApplied = Number((weatherNatureNudge * scale).toFixed(1));
    const fanHzNudgeApplied = Number((((cond === "windy" ? 1.8 : 0.9) * scale)).toFixed(2));
    const oceanCycleNudgeApplied = Number((((cond === "rainy" ? 1.1 : 0.35) * scale)).toFixed(2));
    const carrierHzNudgeApplied = Number((((cond === "busy-day" ? -2.4 : 0.8) * scale)).toFixed(2));

    summary.telemetry_drift = drift;
    summary.warmth_nudge_applied = warmthNudgeApplied;
    summary.nature_mix_nudge_applied = natureNudgeApplied;
    summary.fan_hz_nudge_applied = fanHzNudgeApplied;
    summary.ocean_cycle_nudge_applied = oceanCycleNudgeApplied;
    summary.carrier_hz_nudge_applied = carrierHzNudgeApplied;
    st.telemetry_summary = summary;

    const validNatureKeys = ["ocean", "rain", "thunder", "wind"];
    const defaultNatureLevels = { ocean: 35, rain: 50, thunder: 35, wind: 35 };
    const rawLevels = st.nature_levels && typeof st.nature_levels === "object" ? st.nature_levels : null;
    const levels = { ...defaultNatureLevels };
    if (rawLevels) {
      for (const k of validNatureKeys) {
        if (rawLevels[k] !== undefined && Number.isFinite(Number(rawLevels[k]))) {
          levels[k] = Math.max(0, Math.min(100, Number(rawLevels[k])));
        }
      }
      if (rawLevels.rain_thunder !== undefined && rawLevels.thunder === undefined) {
        levels.thunder = Math.max(0, Math.min(100, Number(rawLevels.rain_thunder)));
      }
    }
    let activeLayers = [];
    if (Array.isArray(st.nature_layers)) {
      for (const rawK of st.nature_layers) {
        const k = rawK === "rain_thunder" ? "thunder" : String(rawK || "").trim();
        if (validNatureKeys.includes(k) && !activeLayers.includes(k)) {
          activeLayers.push(k);
        }
      }
    } else if (st.nature_layer && st.nature_layer !== "none") {
      const k = st.nature_layer === "rain_thunder" ? "thunder" : String(st.nature_layer || "").trim();
      if (validNatureKeys.includes(k)) activeLayers = [k];
    }
    st.nature_layers = activeLayers;
    st.nature_layer = activeLayers.length > 0 ? activeLayers[0] : "none";
    if (activeLayers.length === 1 && Number.isFinite(Number(st.nature_mix))) {
      const activeKey = activeLayers[0];
      if (!rawLevels || rawLevels[activeKey] === undefined) {
        levels[activeKey] = Math.max(0, Math.min(100, Number(st.nature_mix)));
      }
    }
    st.nature_levels = levels;
    st.nature_mix =
      activeLayers.length > 0
        ? Math.max(0, Math.min(100, Number(levels[activeLayers[0]] ?? st.nature_mix ?? 35)))
        : 0;

    const activeSet = new Set(activeLayers);
    const effLevels = {};
    for (const k of validNatureKeys) {
      effLevels[k] =
        activeSet.has(k) && levels[k] > 0
          ? Number(Math.max(0, Math.min(100, levels[k] + natureNudgeApplied)).toFixed(1))
          : 0;
    }

    const effWarmth = Math.max(0, Math.min(100, Number(st.warmth ?? 65) + warmthNudgeApplied));
    const effNatureMix =
      activeLayers.length > 0
        ? Math.max(0, Math.min(100, Number(st.nature_mix ?? 35) + natureNudgeApplied))
        : 0;
    const effAlpha = Number((0.6 + (effWarmth / 100) * 1.25).toFixed(4));
    const baseSeed = Number(st.daily_seed || 20261214);
    st.noise_alpha = effAlpha;
    st.fan_mix = Math.max(0, Math.min(100, Number(st.fan_mix ?? 50)));
    st.effective_params = {
      seed: baseSeed,
      base_type: st.base_type || "colored_noise",
      warmth: Number(effWarmth.toFixed(1)),
      fan_mix: st.fan_mix,
      noise_alpha: effAlpha,
      nature_layer: st.nature_layer,
      nature_layers: [...activeLayers],
      nature_mix: Number(effNatureMix.toFixed(1)),
      nature_levels: effLevels,
      sleep_frequency: st.sleep_frequency || "off",
      frequency_level: Math.max(0, Math.min(25, Number(st.frequency_level ?? 15))),
      fan_fundamental_hz: Number((60.0 + fanHzNudgeApplied).toFixed(2)),
      ocean_cycle_seconds: Number((12.0 + oceanCycleNudgeApplied).toFixed(2)),
      carrier_hz: Number((124.0 + carrierHzNudgeApplied).toFixed(2)),
      thunder_rate_per_min: Number((1.1 + (effLevels.thunder / 100) * 2.2).toFixed(2)),
    };
    this._syncAetherPresetStatus(st);
    this._syncOfflineExportStatus(st);
    return {
      seed: baseSeed,
      telemetry_inputs: deepClone(summary),
      effective_params: deepClone(st.effective_params),
    };
  }

  _extractAetherPresetSnapshot(st) {
    const validNatureKeys = ["ocean", "rain", "thunder", "wind"];
    const baseType = String(st?.base_type || "colored_noise");
    const warmth = Math.max(0, Math.min(100, Number(st?.warmth ?? 65)));
    const fanMix = Math.max(0, Math.min(100, Number(st?.fan_mix ?? 50)));
    const rawLayers = Array.isArray(st?.nature_layers)
      ? st.nature_layers
      : st?.nature_layer && st.nature_layer !== "none"
        ? [st.nature_layer]
        : [];
    const natureLayers = [];
    for (const rawK of rawLayers) {
      const k = rawK === "rain_thunder" ? "thunder" : String(rawK || "").trim();
      if (validNatureKeys.includes(k) && !natureLayers.includes(k)) natureLayers.push(k);
    }
    const natureLevels = { ocean: 35, rain: 50, thunder: 35, wind: 35 };
    if (st?.nature_levels && typeof st.nature_levels === "object") {
      for (const k of validNatureKeys) {
        if (st.nature_levels[k] !== undefined && Number.isFinite(Number(st.nature_levels[k]))) {
          natureLevels[k] = Math.max(0, Math.min(100, Number(st.nature_levels[k])));
        }
      }
    }
    const natureLayer = natureLayers.length > 0 ? natureLayers[0] : "none";
    const natureMix = natureLayers.length > 0 ? natureLevels[natureLayers[0]] : 0;
    const sleepFrequency = String(st?.sleep_frequency || "off");
    const frequencyLevel = Math.max(0, Math.min(25, Number(st?.frequency_level ?? 15)));
    const telemetryDrift = Math.max(0, Math.min(100, Number(st?.telemetry_drift ?? 40)));
    return {
      base_type: baseType,
      warmth,
      fan_mix: fanMix,
      nature_layer: natureLayer,
      nature_layers: natureLayers,
      nature_levels: natureLevels,
      nature_mix: natureMix,
      sleep_frequency: sleepFrequency,
      frequency_level: frequencyLevel,
      telemetry_drift: telemetryDrift,
    };
  }

  _ensureAetherPresets(st) {
    if (!st || typeof st !== "object") return [];
    const defaultPreset = {
      id: "default",
      name: "Default",
      builtin: true,
      updated_at: 0,
      settings: {
        base_type: "colored_noise",
        warmth: 65,
        fan_mix: 50,
        nature_layer: "ocean",
        nature_layers: ["ocean"],
        nature_levels: { ocean: 35, rain: 50, thunder: 35, wind: 35 },
        nature_mix: 35,
        sleep_frequency: "off",
        frequency_level: 15,
        telemetry_drift: 40,
      },
    };
    const existing = Array.isArray(st.presets) ? st.presets : [];
    const custom = [];
    const seenIds = new Set(["default"]);
    for (const item of existing) {
      if (!item || typeof item !== "object") continue;
      const pid = String(item.id || "").trim();
      if (!pid || pid.toLowerCase() === "default" || seenIds.has(pid)) continue;
      seenIds.add(pid);
      custom.push({
        id: pid,
        name: String(item.name || "Custom Preset").trim() || "Custom Preset",
        builtin: false,
        updated_at: Number(item.updated_at || Date.now()),
        settings: this._extractAetherPresetSnapshot(item.settings || defaultPreset.settings),
      });
    }
    st.presets = [defaultPreset, ...custom];
    return st.presets;
  }

  _presetSnapshotsEqual(a, b) {
    const sa = this._extractAetherPresetSnapshot(a);
    const sb = this._extractAetherPresetSnapshot(b);
    if (
      sa.base_type !== sb.base_type ||
      Math.round(sa.warmth) !== Math.round(sb.warmth) ||
      Math.round(sa.fan_mix) !== Math.round(sb.fan_mix) ||
      sa.sleep_frequency !== sb.sleep_frequency ||
      Math.round(sa.frequency_level * 10) !== Math.round(sb.frequency_level * 10) ||
      Math.round(sa.telemetry_drift) !== Math.round(sb.telemetry_drift)
    ) {
      return false;
    }
    if (sa.nature_layers.length !== sb.nature_layers.length) return false;
    for (let i = 0; i < sa.nature_layers.length; i++) {
      const k = sa.nature_layers[i];
      if (k !== sb.nature_layers[i]) return false;
      if (Math.round(sa.nature_levels[k]) !== Math.round(sb.nature_levels[k])) return false;
    }
    return true;
  }

  _syncAetherPresetStatus(st) {
    if (!st || typeof st !== "object") return;
    const presets = this._ensureAetherPresets(st);
    const activeId = String(st.active_preset_id || "default").trim();
    const active = presets.find((p) => p.id === activeId) || presets[0];
    st.active_preset_id = active.id;
    st.active_preset_name = active.name;
    st.active_preset_modified = !this._presetSnapshotsEqual(st, active.settings);
  }

  _applyAetherPresetToStation(st, preset) {
    const snap = this._extractAetherPresetSnapshot(preset?.settings || {});
    st.base_type = snap.base_type;
    st.warmth = snap.warmth;
    st.fan_mix = snap.fan_mix;
    st.nature_layer = snap.nature_layer;
    st.nature_layers = [...snap.nature_layers];
    st.nature_levels = { ...snap.nature_levels };
    st.nature_mix = snap.nature_mix;
    st.sleep_frequency = snap.sleep_frequency;
    st.frequency_level = snap.frequency_level;
    st.telemetry_drift = snap.telemetry_drift;
    st.active_preset_id = preset.id;
    st.active_preset_name = preset.name;
    st.active_preset_modified = false;
  }

  _computeOfflineExportSignature(st) {
    const baseLabels = {
      none: "No Masking",
      colored_noise: "Colored Noise",
      box_fan: "Box Fan",
      noise_fan_blend: "Noise + Fan",
    };
    const natureLabels = {
      ocean: "Ocean",
      rain: "Rain",
      thunder: "Thunder",
      wind: "Wind",
    };
    const freqLabels = {
      off: "Off",
      theta: "Theta 5.5 Hz",
      delta: "Delta 2.5 Hz",
      warm_drone: "Warm Drone",
      auto_fade_ramp: "45m Auto-Ramp",
    };
    const baseType = String(st.base_type || "colored_noise");
    const warmth = baseType === "none" ? 0 : Math.round(Number(st.warmth ?? 65));
    const fanMix = baseType === "noise_fan_blend" ? Math.round(Number(st.fan_mix ?? 50)) : 50;
    const levels = st.nature_levels || {};
    const activeNatures = Array.isArray(st.nature_layers)
      ? st.nature_layers.filter((k) => ["ocean", "rain", "thunder", "wind"].includes(k))
      : ["ocean", "rain", "thunder", "wind"].filter((k) => Number(levels[k] || 0) > 0);
    const freq = String(st.sleep_frequency || "off");
    const freqLevel = freq === "off" ? 0 : Number(Number(st.frequency_level ?? 15).toFixed(1));
    const drift = Math.round(Number(st.telemetry_drift ?? 40));

    const canonicalLevels = {};
    for (const k of activeNatures) {
      canonicalLevels[k] = Number(Number(levels[k] ?? st.nature_mix ?? 35).toFixed(1));
    }

    const canonical = JSON.stringify({
      baseType,
      warmth,
      fanMix,
      natures: activeNatures.map((k) => [k, canonicalLevels[k]]),
      freq,
      freqLevel,
      drift,
    });
    let hash = 2166136261;
    for (let i = 0; i < canonical.length; i++) {
      hash ^= canonical.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    const hex = hash.toString(16).padStart(8, "0");
    const parts = [];
    if (baseType === "none") {
      parts.push("No Masking");
    } else if (baseType === "noise_fan_blend") {
      parts.push(`Noise + Fan (${warmth}% warmth · ${fanMix}% fan)`);
    } else {
      parts.push(`${baseLabels[baseType] || baseType} (${warmth}%)`);
    }
    if (activeNatures.length > 0) {
      parts.push(
        activeNatures
          .map((k) => `${natureLabels[k] || k} ${Math.round(canonicalLevels[k])}%`)
          .join(" + ")
      );
    }
    if (freq !== "off" && freqLevel > 0) {
      parts.push(`${freqLabels[freq] || freq} ${freqLevel}%`);
    }
    if (drift > 0) {
      parts.push(`Drift ${drift}%`);
    }
    const label = parts.join(" · ");
    return {
      hash: `sbx_${hex}`,
      label,
      summary: {
        base_type: baseType,
        warmth,
        fan_mix: fanMix,
        nature_layers: activeNatures,
        nature_levels: canonicalLevels,
        sleep_frequency: freq,
        frequency_level: freqLevel,
        telemetry_drift: drift,
        label,
      },
    };
  }

  _syncOfflineExportStatus(st) {
    if (!st || typeof st !== "object") return;
    const sig = this._computeOfflineExportSignature(st);
    const prev = st.offline_export && typeof st.offline_export === "object" ? st.offline_export : {};
    const exists = Boolean(prev.exists);
    const isGenerating = Boolean(prev.is_generating);
    const savedHash = exists && prev.settings_hash ? String(prev.settings_hash) : null;
    const matchesCurrent = Boolean(exists && savedHash && savedHash === sig.hash);
    st.offline_export = {
      status: isGenerating ? "generating" : exists ? "ready" : prev.last_error ? "error" : "none",
      exists,
      is_generating: isGenerating,
      progress_pct: isGenerating ? Number(prev.progress_pct || 0) : exists ? 100.0 : 0.0,
      rendered_seconds: isGenerating ? Number(prev.rendered_seconds || 0) : exists ? Number(prev.duration_seconds || 3600) : 0.0,
      target_duration_seconds: Number(prev.target_duration_seconds || 3600),
      target_bitrate_kbps: Number(prev.target_bitrate_kbps || 128),
      generated_at: exists ? prev.generated_at || null : null,
      generated_at_ms: exists ? prev.generated_at_ms || null : null,
      duration_seconds: exists ? Number(prev.duration_seconds || 3600) : null,
      bitrate_kbps: exists ? Number(prev.bitrate_kbps || 128) : null,
      sample_rate: 22050,
      size_bytes: exists ? Number(prev.size_bytes || 0) : 0,
      settings_hash: savedHash,
      current_settings_hash: sig.hash,
      current_settings_label: sig.label,
      matches_current: matchesCurrent,
      settings_summary: exists ? prev.settings_summary || null : null,
      cache_version: exists ? prev.cache_version || null : null,
      filename: "aether-noise-offline.mp3",
      last_error: prev.last_error || null,
    };
  }

  _buildOfflinePreviewWavUrl(st, opts = {}) {
    if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return "";
    }
    try {
      const forExport = Boolean(opts && opts.forExport);
      const sampleRate = 44100;
      const numChannels = 2; // Dual-mono (L = R identical mono-safe signal) for universal browser/OS sink routing
      const loopSec = 8.0;
      const xfadeSec = 0.6;
      const loopSamples = Math.round(sampleRate * loopSec);
      const xfadeSamples = Math.round(sampleRate * xfadeSec);
      const totalSamples = loopSamples + xfadeSamples;
      const twoPi = 2 * Math.PI;
      const halfPi = 0.5 * Math.PI;

      const eff = st?.effective_params || st || {};
      const warmth = Math.max(0, Math.min(100, Number(eff.warmth ?? st?.warmth ?? 65))) / 100;
      const fanMix = Math.max(0, Math.min(100, Number(eff.fan_mix ?? st?.fan_mix ?? 50))) / 100;
      const rawBase = String(eff.base_type || st?.base_type || "colored_noise");
      const baseType = rawBase === "noise_fan" ? "noise_fan_blend" : rawBase;

      const activeLayerList = Array.isArray(eff.nature_layers)
        ? eff.nature_layers
        : Array.isArray(st?.nature_layers)
          ? st.nature_layers
          : eff.nature_layer && eff.nature_layer !== "none"
            ? [eff.nature_layer]
            : [];
      const activeSet = new Set(activeLayerList);
      const rawLevels = eff.nature_levels || st?.nature_levels || {};
      const getNaturePct = (key) => {
        if (activeLayerList.length > 0 && !activeSet.has(key)) return 0;
        if (activeLayerList.length === 0 && (eff.nature_layer === "none" || st?.nature_layer === "none")) return 0;
        return Math.max(0, Math.min(100, Number(rawLevels[key] ?? 0)));
      };
      const naturePcts = {
        ocean: getNaturePct("ocean"),
        rain: getNaturePct("rain"),
        thunder: getNaturePct("thunder"),
        wind: getNaturePct("wind"),
      };

      const sleepFreq = String(eff.sleep_frequency || st?.sleep_frequency || "off");
      const freqPct = Math.max(0, Math.min(25, Number(eff.frequency_level ?? st?.frequency_level ?? 15)));

      // Deterministic PRNG seeded from daily_seed
      let rngState = ((Number(eff.seed || st?.daily_seed || 1663294877) >>> 0) ^ 0x9e3779b9) >>> 0 || 1337;
      const randUniform = () => {
        rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
        return rngState / 4294967296;
      };
      const randSigned = () => randUniform() * 2 - 1;

      const normalizeRms = (buf, targetRms) => {
        let sq = 0;
        for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
        const rms = Math.sqrt(sq / Math.max(1, buf.length));
        if (rms > 1e-6) {
          const scale = targetRms / rms;
          for (let i = 0; i < buf.length; i++) buf[i] *= scale;
        }
        return buf;
      };

      // Paul Kellet 6-pole 44.1 kHz pink filter blended continuously across White -> Pink -> Brown
      const makeColoredStream = (warmth01, targetRms = 0.20, lowCutHz = 32, highCutHz = 10500) => {
        const out = new Float32Array(totalSamples);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        let brown = 0;
        let hpState = 0;
        let lpState = 0;
        const hpAlpha = 1 - Math.exp((-twoPi * lowCutHz) / sampleRate);
        const lpAlpha = 1 - Math.exp((-twoPi * highCutHz) / sampleRate);
        const usePinkToBrown = warmth01 > 0.5;
        const blendK = usePinkToBrown ? (warmth01 - 0.5) * 2 : warmth01 * 2;
        const gA = Math.cos(blendK * halfPi);
        const gB = Math.sin(blendK * halfPi);

        for (let i = -1024; i < totalSamples; i++) {
          const w = randSigned();
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520;
          b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.0168980;
          const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;

          brown = 0.988 * brown + (w * 0.25 + pink * 0.75) * 0.14;
          const warmBrown = brown + pink * 0.16;

          const raw = usePinkToBrown ? pink * gA + warmBrown * gB : w * 0.35 * gA + pink * gB;
          hpState += hpAlpha * (raw - hpState);
          const hp = raw - hpState;
          lpState += lpAlpha * (hp - lpState);
          if (i >= 0) out[i] = lpState;
        }
        return normalizeRms(out, targetRms);
      };

      const renderBoxFan = () => {
        const fanCutHz = 4600 - 2100 * warmth;
        const airflow = makeColoredStream(Math.min(1, 0.32 + warmth * 0.58), 0.195, 38, fanCutHz);
        const rawFanHz = Number(eff.fan_fundamental_hz ?? 62) - 2.5 * (warmth - 0.5);
        const fanHz = Math.max(48, Math.round(rawFanHz * loopSec) / loopSec);
        const bladeHz = Math.round(16.5 * loopSec) / loopSec;
        const flutterHz = 1 / loopSec;
        const overtone = 1.15 - 0.45 * warmth;
        const c1 = 0.60 + 0.14 * warmth;
        const c2 = 0.26 * overtone;
        const c3 = 0.12 * overtone;
        const wFan = (twoPi * fanHz) / sampleRate;
        const wBlade = (twoPi * bladeHz) / sampleRate;
        const wFlut = (twoPi * flutterHz) / sampleRate;
        for (let i = 0; i < totalSamples; i++) {
          const flutter = Math.sin(wFlut * i);
          const bladeMod = 0.91 + 0.09 * Math.sin(wBlade * i + 0.25 * flutter);
          const p = wFan * i + 0.18 * flutter;
          const tonal =
            (c1 * Math.sin(p) + c2 * Math.sin(2 * p + 0.4) + c3 * Math.sin(3 * p + 1.1)) *
            (0.96 + 0.04 * flutter);
          airflow[i] = airflow[i] * 0.88 * bladeMod + tonal * 0.068;
        }
        return normalizeRms(airflow, 0.20);
      };

      const hasBase = baseType !== "none";
      let baseBuf = null;
      if (hasBase) {
        if (baseType === "colored_noise") {
          baseBuf = makeColoredStream(warmth, 0.20, 30, 9800);
        } else if (baseType === "box_fan") {
          baseBuf = renderBoxFan();
        } else {
          const cNoise = makeColoredStream(warmth, 0.20, 30, 9800);
          const bFan = renderBoxFan();
          const gN = Math.cos(fanMix * halfPi);
          const gF = Math.sin(fanMix * halfPi);
          baseBuf = new Float32Array(totalSamples);
          for (let i = 0; i < totalSamples; i++) baseBuf[i] = cNoise[i] * gN + bFan[i] * gF;
        }
      }

      const renderSingleNature = (source, pct) => {
        const normI = Math.max(0, Math.min(1, pct / 100));
        if (source === "ocean") {
          const srcNoise = makeColoredStream(0.38, 0.28, 38, 7200);
          const out = new Float32Array(totalSamples);
          let lp1 = 0;
          let lp2 = 0;
          let lowBodyLp = 0;
          const lowAlpha = 1 - Math.exp((-twoPi * 165) / sampleRate);
          let a = 0.1;
          let foamGain = 0.3;
          let swellGain = 0.2;
          for (let i = 0; i < totalSamples; i++) {
            if ((i & 63) === 0) {
              const t = i / sampleRate;
              const p1 = twoPi * (t / loopSec);
              const setAmp = 0.80 + 0.20 * (0.5 + 0.5 * Math.sin(p1 + 0.7));
              const skewed = p1 + (0.42 + 0.24 * normI) * Math.sin(p1) + 0.18 * Math.sin(2 * p1);
              const wave = 0.5 + 0.5 * Math.sin(skewed);
              const rising = 0.5 + 0.5 * Math.cos(p1);
              const crestSurge = Math.pow(wave, 2.0 + 0.65 * normI) * (0.55 + 0.45 * rising) * setAmp;
              const washTail = Math.pow(wave, 1.35) * setAmp;
              const deepSwell = (0.10 + 0.90 * Math.pow(wave, 1.7)) * setAmp;
              const cutoff = Math.min(
                6800,
                320 + (1500 + 2900 * normI) * crestSurge + (700 + 1100 * normI) * washTail
              );
              a = 1 - Math.exp((-twoPi * cutoff) / sampleRate);
              foamGain = 0.14 + (0.72 + 0.58 * normI) * crestSurge + (0.34 + 0.28 * normI) * washTail;
              swellGain = deepSwell * (0.45 + 0.35 * normI);
            }
            const x = srcNoise[i];
            lp1 += a * (x - lp1);
            lp2 += a * (lp1 - lp2);
            lowBodyLp += lowAlpha * (x - lowBodyLp);
            out[i] = lp2 * foamGain + lowBodyLp * swellGain;
          }
          return normalizeRms(out, 0.20 * (0.72 + 0.28 * normI));
        }

        if (source === "rain") {
          const canopy = makeColoredStream(0.42, 0.15 * (0.55 + 0.45 * normI), 320, 5400);
          const out = new Float32Array(totalSamples);
          let showerEnv = 1.0;
          for (let i = 0; i < totalSamples; i++) {
            if ((i & 127) === 0) {
              const t = i / sampleRate;
              showerEnv =
                0.92 +
                0.14 * Math.sin(twoPi * (t / loopSec)) +
                0.08 * Math.sin(twoPi * ((2 * t) / loopSec) + 1.1);
            }
            out[i] = canopy[i] * showerEnv;
          }
          const rateScale = 0.35 + 1.50 * Math.pow(normI, 1.08);
          const nDrops = Math.round(90 * rateScale * (totalSamples / sampleRate));
          for (let d = 0; d < nDrops; d++) {
            const cls = randUniform();
            const start = Math.floor(randUniform() * (totalSamples - 2000));
            let f0;
            let tau;
            let durMs;
            let amp;
            if (cls < 0.34) {
              f0 = 520 + randUniform() * 1020;
              tau = 0.011 + randUniform() * 0.014;
              durMs = 0.036;
              amp = Math.pow(0.2 + 0.8 * randUniform(), 1.85) * (0.12 + 0.05 * normI);
            } else if (cls < 0.70) {
              f0 = 1350 + randUniform() * 2300;
              tau = 0.0055 + randUniform() * 0.009;
              durMs = 0.022;
              amp = Math.pow(0.2 + 0.8 * randUniform(), 2.0) * (0.10 + 0.04 * normI);
            } else {
              f0 = 2600 + randUniform() * 3100;
              tau = 0.003 + randUniform() * 0.004;
              durMs = 0.011;
              amp = Math.pow(0.22 + 0.78 * randUniform(), 2.05) * (0.075 + 0.03 * normI);
            }
            const dLen = Math.min(1900, Math.floor(durMs * sampleRate));
            const attN = Math.max(12, Math.floor(0.0014 * sampleRate));
            const decayMul = Math.exp(-1 / (tau * sampleRate));
            const stepRad = (twoPi * f0) / sampleRate;
            const cosStep = Math.cos(stepRad);
            const sinStep = Math.sin(stepRad);
            let cosP = 1.0;
            let sinP = 0.0;
            let env = 1.0;
            let prevN = 0;
            for (let k = 0; k < dLen; k++) {
              const att = k < attN ? 0.5 - 0.5 * Math.cos((Math.PI * k) / attN) : 1.0;
              const wn = randSigned();
              const hiN = wn - 0.75 * prevN;
              prevN = wn;
              out[start + k] += (0.66 * sinP + 0.34 * hiN) * (att * env) * amp;
              const nextCos = cosStep * cosP - sinStep * sinP;
              sinP = sinStep * cosP + cosStep * sinP;
              cosP = nextCos;
              env *= decayMul;
            }
          }
          return normalizeRms(out, 0.20 * (0.72 + 0.28 * normI));
        }

        if (source === "thunder") {
          const stormRaw = makeColoredStream(0.88, 0.24, 34, 620);
          const airBed = makeColoredStream(0.75, 0.085 + 0.045 * normI, 42, 950);
          const out = new Float32Array(totalSamples);
          let rLp1 = 0;
          let rLp2 = 0;
          let a = 0.02;
          let env = 0;
          const events =
            normI > 0.42
              ? [
                  { start: 1.0, dur: 4.8, peak: 0.92 },
                  { start: 5.2, dur: 3.1, peak: 0.58 },
                ]
              : [{ start: 1.3, dur: 5.2, peak: 0.86 }];
          for (let i = 0; i < totalSamples; i++) {
            if ((i & 63) === 0) {
              const t = i / sampleRate;
              env = 0;
              let cutoff = 120;
              for (let e = 0; e < events.length; e++) {
                const ev = events[e];
                if (t >= ev.start && t <= ev.start + ev.dur) {
                  const pos = (t - ev.start) / ev.dur;
                  const attFrac = 0.24 - 0.06 * normI;
                  const att = pos < attFrac ? 0.5 - 0.5 * Math.cos((Math.PI * pos) / attFrac) : 1.0;
                  const tail = pos > 0.74 ? 0.5 * (1 + Math.cos((Math.PI * (pos - 0.74)) / 0.26)) : 1.0;
                  const decay = Math.exp(-1.95 * Math.max(0, pos - attFrac));
                  const echo = 0.64 + 0.36 * Math.sin(twoPi * 2.15 * pos + 0.35);
                  const eVal = att * decay * echo * tail * ev.peak;
                  if (eVal > env) {
                    env = eVal;
                    const maxHz = 185 + 165 * normI;
                    cutoff = maxHz - (maxHz - 88) * pos;
                  }
                }
              }
              a = 1 - Math.exp((-twoPi * cutoff) / sampleRate);
            }
            rLp1 += a * (stormRaw[i] - rLp1);
            rLp2 += a * (rLp1 - rLp2);
            out[i] = rLp2 * env * 2.1 + airBed[i];
          }
          return normalizeRms(out, 0.195 * (0.70 + 0.30 * normI));
        }

        if (source === "wind") {
          const windRaw = makeColoredStream(0.48, 0.24, 45, 3200);
          const out = new Float32Array(totalSamples);
          let bp1 = 0;
          let lp1 = 0;
          let bp2 = 0;
          let lp2 = 0;
          let rushLp = 0;
          const rushA = 1 - Math.exp((-twoPi * 180) / sampleRate);
          const q1 = 0.42;
          const q2 = 0.34;
          let f1 = 0.03;
          let f2 = 0.08;
          let howlG = 0.4;
          let whistleG = 0.1;
          let rushG = 0.25;
          for (let i = 0; i < totalSamples; i++) {
            if ((i & 63) === 0) {
              const t = i / sampleRate;
              const p = twoPi * (t / loopSec);
              const rawVel =
                0.48 * (0.5 + 0.5 * Math.sin(p)) +
                0.32 * (0.5 + 0.5 * Math.sin(2 * p + 0.8)) +
                0.20 * (0.5 + 0.5 * Math.sin(3 * p + 1.9));
              const vel = Math.pow(Math.max(0, Math.min(1, rawVel)), 1.4 + 0.25 * normI);
              const fHowl = (160 + 35 * normI) + (225 + 520 * normI) * Math.pow(vel, 1.1);
              const fWhistle = Math.min(1440, (420 + 95 * normI) + (260 + 640 * normI) * Math.pow(vel, 1.22));
              f1 = Math.min(0.45, 2 * Math.sin((Math.PI * fHowl) / sampleRate));
              f2 = Math.min(0.45, 2 * Math.sin((Math.PI * fWhistle) / sampleRate));
              howlG = 0.22 + (0.78 + 0.55 * normI) * vel;
              whistleG = 0.04 + (0.22 + 0.48 * normI) * Math.pow(vel, 1.5);
              rushG = 0.18 + (0.45 + 0.38 * normI) * vel;
            }
            const x = windRaw[i];
            lp1 += f1 * bp1;
            const hp1 = x - lp1 - q1 * bp1;
            bp1 += f1 * hp1;
            lp2 += f2 * bp2;
            const hp2 = x - lp2 - q2 * bp2;
            bp2 += f2 * hp2;
            rushLp += rushA * (x - rushLp);
            out[i] = bp1 * howlG + bp2 * whistleG + rushLp * rushG;
          }
          return normalizeRms(out, 0.195 * (0.72 + 0.28 * normI));
        }

        return new Float32Array(totalSamples);
      };

      const weightedNatures = ["ocean", "rain", "thunder", "wind"]
        .filter((k) => naturePcts[k] > 0.05)
        .map((k) => [k, naturePcts[k]]);

      let natureBus = null;
      let effNmix = 0;
      if (weightedNatures.length === 1) {
        const [src, pct] = weightedNatures[0];
        natureBus = renderSingleNature(src, pct);
        effNmix = pct / 100;
      } else if (weightedNatures.length > 1) {
        natureBus = new Float32Array(totalSamples);
        let sumSq = 0;
        let maxW = 0;
        for (const [src, pct] of weightedNatures) {
          const w = pct / 100;
          const sig = renderSingleNature(src, pct);
          for (let i = 0; i < totalSamples; i++) natureBus[i] += sig[i] * w;
          sumSq += w * w;
          if (w > maxW) maxW = w;
        }
        const rmsNorm = Math.sqrt(Math.max(1e-9, sumSq));
        for (let i = 0; i < totalSamples; i++) natureBus[i] /= rmsNorm;
        effNmix = Math.min(1.0, maxW * (1 + 0.07 * Math.min(2, weightedNatures.length - 1)));
      }

      const combined = new Float32Array(totalSamples);
      const hasNature = Boolean(natureBus && effNmix > 1e-4);
      if (hasBase && hasNature) {
        const bGain = Math.cos(effNmix * halfPi);
        const nGain = Math.sin(effNmix * halfPi);
        for (let i = 0; i < totalSamples; i++) combined[i] = baseBuf[i] * bGain + natureBus[i] * nGain;
      } else if (hasBase) {
        combined.set(baseBuf);
      } else if (hasNature) {
        const nGain = Math.sqrt(effNmix);
        for (let i = 0; i < totalSamples; i++) combined[i] = natureBus[i] * nGain;
      }

      if (sleepFreq !== "off" && freqPct > 0.05) {
        const rawCarrier = Math.max(95, Math.min(165, Number(eff.carrier_hz ?? 124)));
        const carrierHz = Math.round(rawCarrier * loopSec) / loopSec;
        const fifthHz = Math.round(rawCarrier * 1.498 * loopSec) / loopSec;
        const rawBeat =
          sleepFreq === "delta" ? 2.5 : sleepFreq === "theta" ? 5.5 : sleepFreq === "auto_fade_ramp" ? 4.5 : 0;
        const beatHz = rawBeat > 0 ? Math.round(rawBeat * loopSec) / loopSec : 0;
        const gain = (freqPct / 100) * (sleepFreq === "warm_drone" ? 0.55 : 0.85);
        const wCar = (twoPi * carrierHz) / sampleRate;
        const wFif = (twoPi * fifthHz) / sampleRate;
        const wBeat = (twoPi * beatHz) / sampleRate;
        for (let i = 0; i < totalSamples; i++) {
          const carrier = 0.84 * Math.sin(wCar * i) + 0.16 * Math.sin(wFif * i);
          const pulse = sleepFreq === "warm_drone" ? 1.0 : 0.55 + 0.45 * Math.sin(wBeat * i);
          combined[i] += carrier * pulse * gain;
        }
      }

      // 0.6s equal-power cosine/sine loop-seam crossfade (tail -> head) for click-free looping
      const body = combined.subarray(0, loopSamples);
      const tail = combined.subarray(loopSamples, totalSamples);
      for (let i = 0; i < xfadeSamples; i++) {
        const theta = (i / xfadeSamples) * halfPi;
        body[i] = body[i] * Math.sin(theta) + tail[i] * Math.cos(theta);
      }

      const drive = 1.15;
      const limScale = 0.88 / Math.tanh(drive);
      const bytesPerFrame = numChannels * 2;
      const dataBytes = loopSamples * bytesPerFrame;
      const buffer = new ArrayBuffer(44 + dataBytes);
      const view = new DataView(buffer);
      const writeStr = (off, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
      };
      writeStr(0, "RIFF");
      view.setUint32(4, 36 + dataBytes, true);
      writeStr(8, "WAVE");
      writeStr(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * bytesPerFrame, true);
      view.setUint16(32, bytesPerFrame, true);
      view.setUint16(34, 16, true);
      writeStr(36, "data");
      view.setUint32(40, dataBytes, true);

      let off = 44;
      for (let i = 0; i < loopSamples; i++, off += 4) {
        const rawSample = Number.isFinite(body[i]) ? body[i] : 0;
        const clamped = Math.max(-0.98, Math.min(0.98, Math.tanh(rawSample * drive) * limScale));
        const s16 = clamped < 0 ? (clamped * 0x8000) | 0 : (clamped * 0x7fff) | 0;
        view.setInt16(off, s16, true);
        view.setInt16(off + 2, s16, true);
      }

      const blob = new Blob([buffer], { type: "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);
      if (forExport) {
        if (this._exportBlobUrl && typeof URL.revokeObjectURL === "function") {
          try {
            URL.revokeObjectURL(this._exportBlobUrl);
          } catch (_) {}
        }
        this._exportBlobUrl = blobUrl;
      } else {
        if (!Array.isArray(this._previewBlobUrls)) {
          this._previewBlobUrls = [];
        }
        this._previewBlobUrls.push(blobUrl);
        while (this._previewBlobUrls.length > 8) {
          const staleUrl = this._previewBlobUrls.shift();
          if (staleUrl && typeof URL.revokeObjectURL === "function") {
            try {
              URL.revokeObjectURL(staleUrl);
            } catch (_) {}
          }
        }
        this._lastPreviewBlobUrl = blobUrl;
      }
      return blobUrl;
    } catch (_) {
      return "";
    }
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
    const isAdmin = Boolean(user?.is_admin);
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
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const validNatureKeys = ["ocean", "rain", "thunder", "wind"];
      const allowed = [
        "base_type",
        "warmth",
        "fan_mix",
        "nature_layer",
        "nature_mix",
        "sleep_frequency",
        "frequency_level",
        "telemetry_drift",
        "default_fade_out_minutes",
        "watchdog_mode",
      ];
      for (const k of allowed) {
        if (payload[k] !== undefined) {
          if (k === "frequency_level") {
            st[k] = Math.max(0, Math.min(25, Number(payload[k])));
          } else if (k === "warmth" || k === "fan_mix" || k === "nature_mix" || k === "telemetry_drift") {
            st[k] = Math.max(0, Math.min(100, Number(payload[k])));
          } else {
            st[k] = payload[k];
          }
        }
      }
      const prevLevels = {
        ocean: 35,
        rain: 50,
        thunder: 35,
        wind: 35,
        ...(st.nature_levels && typeof st.nature_levels === "object" ? st.nature_levels : {}),
      };
      if (payload.nature_levels && typeof payload.nature_levels === "object") {
        for (const k of validNatureKeys) {
          if (payload.nature_levels[k] !== undefined && Number.isFinite(Number(payload.nature_levels[k]))) {
            prevLevels[k] = Math.max(0, Math.min(100, Number(payload.nature_levels[k])));
          }
        }
        st.nature_levels = prevLevels;
      }
      if (Array.isArray(payload.nature_layers)) {
        const nextLayers = [];
        for (const rawK of payload.nature_layers) {
          const k = rawK === "rain_thunder" ? "thunder" : String(rawK || "").trim();
          if (validNatureKeys.includes(k) && !nextLayers.includes(k)) {
            nextLayers.push(k);
          }
        }
        st.nature_layers = nextLayers;
        st.nature_levels = prevLevels;
        if (nextLayers.length === 0) {
          st.nature_layer = "none";
          st.nature_mix = 0;
        } else {
          st.nature_layer = nextLayers[0];
          if (payload.nature_mix !== undefined && nextLayers.length === 1 && !payload.nature_levels) {
            prevLevels[nextLayers[0]] = Math.max(0, Math.min(100, Number(payload.nature_mix)));
          }
          st.nature_mix = prevLevels[nextLayers[0]];
        }
      } else if (payload.nature_layer !== undefined) {
        const layer = payload.nature_layer === "rain_thunder" ? "thunder" : String(payload.nature_layer || "none");
        st.nature_layer = validNatureKeys.includes(layer) ? layer : "none";
        st.nature_layers = st.nature_layer === "none" ? [] : [st.nature_layer];
        if (st.nature_layer !== "none") {
          if (payload.nature_mix !== undefined) {
            prevLevels[st.nature_layer] = Math.max(0, Math.min(100, Number(payload.nature_mix)));
          }
          st.nature_mix = prevLevels[st.nature_layer];
        } else {
          st.nature_mix = 0;
        }
        st.nature_levels = prevLevels;
      } else if (payload.nature_mix !== undefined) {
        const curLayers = Array.isArray(st.nature_layers) ? st.nature_layers : [];
        if (curLayers.length > 0) {
          prevLevels[curLayers[0]] = Math.max(0, Math.min(100, Number(payload.nature_mix)));
          st.nature_levels = prevLevels;
        }
      }
      this._recomputeAetherStation();
    } else if (lowerAct === "select_preset" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const presets = this._ensureAetherPresets(st);
      const needle = String(payload.preset_id || payload.preset || "").trim().toLowerCase();
      if (!needle) throw new Error("preset_id or preset name is required.");
      const matched = presets.find(
        (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle
      );
      if (!matched) throw new Error(`Preset '${payload.preset_id || payload.preset}' was not found.`);
      this._applyAetherPresetToStation(st, matched);
      this._recomputeAetherStation();
      extraMeta = { preset: deepClone(matched) };
    } else if (lowerAct === "save_preset" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const presets = this._ensureAetherPresets(st);
      const targetId = String(payload.preset_id || "").trim();
      const snapshot = this._extractAetherPresetSnapshot(payload.settings || st);
      let saved = null;
      if (targetId) {
        if (targetId.toLowerCase() === "default") {
          throw new Error("The Default preset is read-only and cannot be overwritten.");
        }
        const existing = presets.find((p) => p.id === targetId);
        if (!existing) throw new Error(`Preset '${targetId}' was not found.`);
        existing.settings = snapshot;
        existing.updated_at = Date.now();
        if (payload.name && String(payload.name).trim()) {
          const cleanName = String(payload.name).trim();
          if (cleanName.toLowerCase() === "default") {
            throw new Error("'Default' is reserved for the built-in preset.");
          }
          existing.name = cleanName;
        }
        saved = existing;
      } else {
        const cleanName = String(payload.name || "").trim();
        if (!cleanName) throw new Error("Preset name is required.");
        if (cleanName.toLowerCase() === "default") {
          throw new Error("'Default' is reserved for the built-in preset.");
        }
        if (presets.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
          throw new Error(`A preset named '${cleanName}' already exists.`);
        }
        const newId = `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        saved = {
          id: newId,
          name: cleanName,
          builtin: false,
          updated_at: Date.now(),
          settings: snapshot,
        };
        st.presets.push(saved);
      }
      this._applyAetherPresetToStation(st, saved);
      this._recomputeAetherStation();
      extraMeta = { preset: deepClone(saved) };
    } else if (lowerAct === "rename_preset" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const presets = this._ensureAetherPresets(st);
      const targetId = String(payload.preset_id || "").trim();
      if (!targetId || targetId.toLowerCase() === "default") {
        throw new Error("The Default preset cannot be renamed.");
      }
      const cleanName = String(payload.name || "").trim();
      if (!cleanName) throw new Error("Preset name is required.");
      if (cleanName.toLowerCase() === "default") {
        throw new Error("'Default' is reserved for the built-in preset.");
      }
      const target = presets.find((p) => p.id === targetId);
      if (!target) throw new Error(`Preset '${targetId}' was not found.`);
      if (presets.some((p) => p.id !== targetId && p.name.toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`A preset named '${cleanName}' already exists.`);
      }
      target.name = cleanName;
      target.updated_at = Date.now();
      this._recomputeAetherStation();
      extraMeta = { preset: deepClone(target) };
    } else if (lowerAct === "delete_preset" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const presets = this._ensureAetherPresets(st);
      const targetId = String(payload.preset_id || "").trim();
      if (!targetId || targetId.toLowerCase() === "default") {
        throw new Error("The Default preset cannot be deleted.");
      }
      const beforeLen = presets.length;
      st.presets = presets.filter((p) => p.id !== targetId);
      if (st.presets.length === beforeLen) {
        throw new Error(`Preset '${targetId}' was not found.`);
      }
      if (st.active_preset_id === targetId) {
        this._applyAetherPresetToStation(st, st.presets[0]);
      }
      this._recomputeAetherStation();
      extraMeta = { deleted_preset_id: targetId };
    } else if (lowerAct === "reroll_seed" && this.state.station) {
      const st = this.state.station;
      st.reroll_offset = Number(st.reroll_offset || 0) + 1;
      st.daily_seed = ((Number(st.daily_seed || 20261214) * 1664525 + 1013904223) >>> 0) % 999999999;
      this._recomputeAetherStation();
      extraMeta = { seed: st.daily_seed };
    } else if (lowerAct === "preview_soundscape" && this.state.station) {
      const preview = this._recomputeAetherStation(payload.telemetry_drift ?? null);
      if (payload.include_audio) {
        const wavUrl = this._buildOfflinePreviewWavUrl(this.state.station);
        if (wavUrl) {
          preview.preview_url = wavUrl;
          extraMeta = { preview, preview_url: wavUrl };
        } else {
          extraMeta = { preview };
        }
      } else {
        extraMeta = { preview };
      }
    } else if (
      (lowerAct === "start_speakers" ||
        lowerAct === "start" ||
        lowerAct === "random_speakers" ||
        lowerAct === "random") &&
      this.state.station
    ) {
      const isWsSpeakerCall = lowerAct === "start_speakers" || lowerAct === "random_speakers";
      if (isWsSpeakerCall && this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const isRandom = lowerAct === "random_speakers" || lowerAct === "random";
      const hasExplicitTarget = Boolean(
        payload.__has_explicit_target ||
          payload.entity_ids !== undefined ||
          payload.entity_id !== undefined ||
          payload.area_id !== undefined ||
          payload.device_id !== undefined ||
          payload.floor_id !== undefined ||
          payload.label_id !== undefined
      );
      const rawTargets = payload.entity_ids ?? payload.entity_id ?? [];
      const targets = [];
      for (const item of Array.isArray(rawTargets) ? rawTargets : [rawTargets]) {
        const cleaned = String(item || "").trim();
        if (cleaned.startsWith("media_player.") && !targets.includes(cleaned)) {
          targets.push(cleaned);
        }
      }
      if (targets.length === 0) {
        if (hasExplicitTarget && (lowerAct === "start" || lowerAct === "random")) {
          throw new Error("No media_player entities matched the specified target.");
        }
        throw new Error("At least one media_player target is required.");
      }
      if (typeof this.hasEntity === "function") {
        const missing = targets.filter((eid) => !this.hasEntity(eid));
        if (missing.length > 0) {
          throw new Error(`Unknown or unloaded media_player target: ${missing.join(", ")}.`);
        }
      }
      const maxSubs = Math.max(1, Math.min(16, Math.trunc(Number(st.max_subscribers ?? 6))));
      const activeSet = new Set((st.subscribers || []).map((s) => s.entity_id));
      const newTargets = targets.filter((eid) => !activeSet.has(eid));
      if (activeSet.size + newTargets.length > maxSubs) {
        throw new Error(`Cannot exceed max_subscribers limit (${maxSubs} concurrent speakers).`);
      }

      let resolvedPreset = null;
      if (!isRandom && payload.preset !== undefined && String(payload.preset).trim() !== "") {
        const presets = this._ensureAetherPresets(st);
        const query = String(payload.preset).trim();
        const needle = query.toLowerCase();
        resolvedPreset =
          presets.find((p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle) ||
          null;
        if (!resolvedPreset) {
          throw new Error(`Unknown Aether Noise preset '${query}'.`);
        }
      }

      if (!isRandom) {
        if (st.random_override_active && this._savedRandomMixer) {
          Object.assign(st, this._savedRandomMixer);
          this._savedRandomMixer = null;
        }
        st.random_override_active = false;
        if (resolvedPreset) {
          this._applyAetherPresetToStation(st, resolvedPreset);
        }
      } else {
        if (!this._savedRandomMixer) {
          this._savedRandomMixer = {
            base_type: st.base_type,
            warmth: st.warmth,
            fan_mix: st.fan_mix,
            nature_layer: st.nature_layer,
            nature_layers: deepClone(st.nature_layers || ["ocean"]),
            nature_mix: st.nature_mix,
            nature_levels: deepClone(st.nature_levels || { ocean: 35, rain: 50, thunder: 35, wind: 35 }),
            sleep_frequency: st.sleep_frequency,
            frequency_level: st.frequency_level,
            telemetry_drift: st.telemetry_drift,
          };
        }
        const bases = ["colored_noise", "box_fan", "noise_fan_blend"];
        const natures = ["none", "ocean", "rain", "thunder", "wind"];
        const freqs = ["off", "theta", "delta", "warm_drone", "auto_fade_ramp"];
        st.base_type = bases[Math.floor(Math.random() * bases.length)];
        st.warmth = Math.round(25 + Math.random() * 65);
        st.fan_mix = Math.round(25 + Math.random() * 50);
        st.nature_layer = natures[Math.floor(Math.random() * natures.length)];
        st.nature_layers = st.nature_layer === "none" ? [] : [st.nature_layer];
        st.nature_mix = st.nature_layer === "none" ? 0 : Math.round(20 + Math.random() * 55);
        st.nature_levels = { ocean: 35, rain: 50, thunder: 35, wind: 35 };
        if (st.nature_layer !== "none") st.nature_levels[st.nature_layer] = st.nature_mix;
        st.sleep_frequency = freqs[Math.floor(Math.random() * freqs.length)];
        st.frequency_level = st.sleep_frequency === "off" ? 0 : Math.round((8 + Math.random() * 14) * 2) / 2;
        st.random_override_active = true;
      }
      const dur = Math.max(0, Number(payload.duration_minutes ?? 0));
      const mode = String(payload.watchdog_mode || st.watchdog_mode || "strict");
      const existing = new Map((st.subscribers || []).map((s) => [s.entity_id, s]));
      for (const eid of targets) {
        existing.set(eid, {
          entity_id: eid,
          subscriber_id: eid.slice(-8),
          state: "playing",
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
      extraMeta = { started: targets, random_override_active: Boolean(st.random_override_active) };
    } else if ((lowerAct === "stop_speakers" || lowerAct === "stop") && this.state.station) {
      if (lowerAct === "stop_speakers" && this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const hasExplicitStopTarget = Boolean(
        payload.__has_explicit_target ||
          (payload.entity_ids !== undefined && payload.entity_ids !== null) ||
          (payload.entity_id !== undefined && payload.entity_id !== null)
      );
      const rawTargets = payload.entity_ids ?? payload.entity_id ?? null;
      const targets = hasExplicitStopTarget
        ? (Array.isArray(rawTargets) ? rawTargets : rawTargets ? [rawTargets] : [])
            .map((x) => String(x || "").trim())
            .filter((x) => x.startsWith("media_player."))
        : null;
      const prev = st.active_speakers || [];
      let stoppedList = [];
      if (targets === null) {
        stoppedList = [...prev];
        st.subscribers = [];
      } else if (targets.length > 0) {
        const dropSet = new Set(targets);
        stoppedList = prev.filter((eid) => dropSet.has(eid));
        st.subscribers = (st.subscribers || []).filter((s) => !dropSet.has(s.entity_id));
      }
      st.active_speakers = (st.subscribers || []).map((s) => s.entity_id);
      st.subscriber_count = st.active_speakers.length;
      st.is_broadcasting = st.subscriber_count > 0;
      st.status = st.is_broadcasting ? "broadcasting" : "dormant";
      if (!st.is_broadcasting) {
        st.buffer_seconds = 0.0;
        st.lifeboat_active = false;
        if (st.random_override_active && this._savedRandomMixer) {
          Object.assign(st, this._savedRandomMixer);
          this._savedRandomMixer = null;
        }
        st.random_override_active = false;
        this._recomputeAetherStation();
      }
      extraMeta = { stopped: stoppedList };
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
        ...(st.telemetry_summary || {}),
        weather_condition: String(payload.weather_condition || "clear-night"),
        temp_delta_c: Number(payload.temp_delta_c ?? 2.4),
        activity_score: Number(payload.activity_score ?? 0.42),
      };
      this._recomputeAetherStation();
    } else if (lowerAct === "generate_export" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      const st = this.state.station;
      const rawBitrate = Number(payload.bitrate_kbps ?? 128);
      const bitrateKbps = [96, 128, 192].includes(rawBitrate) ? rawBitrate : 128;
      const durMin = Math.max(1, Math.min(120, Number(payload.duration_minutes ?? 60)));
      const durSec = payload.duration_seconds !== undefined ? Math.max(5, Math.min(7200, Number(payload.duration_seconds))) : durMin * 60;
      const sig = this._computeOfflineExportSignature(st);
      if (this._exportSimTimer) {
        clearInterval(this._exportSimTimer);
        this._exportSimTimer = null;
      }
      const prevExp = st.offline_export || {};
      st.offline_export = {
        ...prevExp,
        status: "generating",
        is_generating: true,
        progress_pct: 12.0,
        rendered_seconds: Number((durSec * 0.12).toFixed(1)),
        target_duration_seconds: durSec,
        target_bitrate_kbps: bitrateKbps,
        last_error: null,
      };
      this._syncOfflineExportStatus(st);
      const steps = [38, 66, 91, 100];
      let stepIdx = 0;
      this._exportSimTimer = setInterval(() => {
        const pct = steps[stepIdx++];
        if (!this.state.station) {
          clearInterval(this._exportSimTimer);
          this._exportSimTimer = null;
          return;
        }
        if (pct < 100) {
          this.state.station.offline_export = {
            ...(this.state.station.offline_export || {}),
            status: "generating",
            is_generating: true,
            progress_pct: pct,
            rendered_seconds: Number(((durSec * pct) / 100).toFixed(1)),
            target_duration_seconds: durSec,
            target_bitrate_kbps: bitrateKbps,
          };
          this._syncOfflineExportStatus(this.state.station);
        } else {
          clearInterval(this._exportSimTimer);
          this._exportSimTimer = null;
          const nowMs = Date.now();
          const sizeBytes = Math.round(((bitrateKbps * 1000) / 8) * durSec);
          const cacheVer = `${nowMs}_${sig.hash.slice(0, 8)}`;
          this.state.station.offline_export = {
            status: "ready",
            exists: true,
            is_generating: false,
            progress_pct: 100.0,
            rendered_seconds: durSec,
            target_duration_seconds: durSec,
            target_bitrate_kbps: bitrateKbps,
            generated_at: new Date(nowMs).toISOString(),
            generated_at_ms: nowMs,
            duration_seconds: durSec,
            bitrate_kbps: bitrateKbps,
            sample_rate: 22050,
            size_bytes: sizeBytes,
            settings_hash: sig.hash,
            settings_summary: sig.summary,
            cache_version: cacheVer,
            filename: "aether-noise-offline.mp3",
            last_error: null,
          };
          this._syncOfflineExportStatus(this.state.station);
        }
        this.state.revision = Number(this.state.revision || 1) + 1;
        this._persist();
        this._notifySubscribers();
      }, 220);
      extraMeta = { export: { status: "generating", bitrate_kbps: bitrateKbps, duration_seconds: durSec } };
    } else if (lowerAct === "get_export_download_url" && this.state.station) {
      const exp = this.state.station.offline_export;
      if (!exp?.exists) {
        throw new Error("No saved offline MP3 export exists.");
      }
      const blobUrl = this._buildOfflinePreviewWavUrl(this.state.station, { forExport: true });
      if (!blobUrl) {
        throw new Error("Offline sandbox download Blob unavailable.");
      }
      extraMeta = {
        download_url: blobUrl,
        cache_version: exp.cache_version || String(Date.now()),
        filename: exp.filename || "aether-noise-offline.mp3",
        size_bytes: Number(exp.size_bytes || 0),
      };
    } else if (lowerAct === "delete_export" && this.state.station) {
      if (this.state.global_settings?.admin_control_only && !isAdmin) {
        throw new Error("Station controls are locked to Home Assistant Administrators.");
      }
      if (this._exportSimTimer) {
        clearInterval(this._exportSimTimer);
        this._exportSimTimer = null;
      }
      this.state.station.offline_export = {
        status: "none",
        exists: false,
        is_generating: false,
        progress_pct: 0.0,
        rendered_seconds: 0.0,
        last_error: null,
      };
      this._syncOfflineExportStatus(this.state.station);
      extraMeta = { deleted: true };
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
  if (pyBackend) {
    pyBackend.hasEntity = (eid) => Boolean(statesMap[eid]);
  }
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
        const nextVol = sub?.target_volume ?? cur.attributes?.volume_level ?? 0.25;
        const nextTitle = sub ? "Aether Noise (LIVE WAV)" : undefined;
        if (
          cur.state !== nextState ||
          cur.attributes?.volume_level !== nextVol ||
          cur.attributes?.media_title !== nextTitle
        ) {
          statesMap = {
            ...statesMap,
            [eid]: {
              ...cur,
              state: nextState,
              attributes: {
                ...cur.attributes,
                volume_level: nextVol,
                media_title: nextTitle,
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
    if (statesMap["select.aether_noise_preset"]) {
      const nextPresetName = String(st.active_preset_name || "Default");
      const nextOptions = Array.isArray(st.presets) && st.presets.length > 0
        ? st.presets.map((p) => String(p.name || "Default"))
        : ["Default"];
      const prevPresetObj = statesMap["select.aether_noise_preset"];
      const prevOptions = Array.isArray(prevPresetObj.attributes?.options)
        ? prevPresetObj.attributes.options
        : [];
      if (
        prevPresetObj.state !== nextPresetName ||
        prevOptions.length !== nextOptions.length ||
        prevOptions.some((v, idx) => v !== nextOptions[idx])
      ) {
        statesMap = {
          ...statesMap,
          "select.aether_noise_preset": {
            ...prevPresetObj,
            state: nextPresetName,
            attributes: {
              ...prevPresetObj.attributes,
              options: nextOptions,
            },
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
      const merged = { ...(serviceData || {}) };
      const targetSrc = target && typeof target === "object" ? target : {};
      const targetKeys = ["entity_id", "device_id", "area_id", "floor_id", "label_id"];
      let hasExplicitTarget = false;
      for (const tk of targetKeys) {
        const val = merged[tk] !== undefined ? merged[tk] : targetSrc[tk];
        if (val === undefined || val === null) continue;
        if (typeof val === "string") {
          if (val.trim() && val.trim().toLowerCase() !== "none") {
            hasExplicitTarget = true;
            if (merged[tk] === undefined) merged[tk] = val;
          }
        } else if (Array.isArray(val)) {
          if (val.some((item) => item !== null && item !== undefined && String(item).trim() && String(item).trim().toLowerCase() !== "none")) {
            hasExplicitTarget = true;
            if (merged[tk] === undefined) merged[tk] = val;
          }
        }
      }
      if (hasExplicitTarget) {
        merged.__has_explicit_target = true;
        const resolvedIds = [];
        const addResolved = (eid) => {
          const clean = String(eid || "").trim();
          if (clean && !resolvedIds.includes(clean)) resolvedIds.push(clean);
        };
        const rawEnt = merged.entity_id;
        for (const item of Array.isArray(rawEnt) ? rawEnt : rawEnt ? [rawEnt] : []) {
          addResolved(item);
        }
        const entReg = buildEntityRegistry(statesMap);
        const areaSet = new Set(
          (Array.isArray(merged.area_id) ? merged.area_id : merged.area_id ? [merged.area_id] : [])
            .map((x) => String(x || "").trim())
            .filter(Boolean)
        );
        const devSet = new Set(
          (Array.isArray(merged.device_id) ? merged.device_id : merged.device_id ? [merged.device_id] : [])
            .map((x) => String(x || "").trim())
            .filter(Boolean)
        );
        const floorSet = new Set(
          (Array.isArray(merged.floor_id) ? merged.floor_id : merged.floor_id ? [merged.floor_id] : [])
            .map((x) => String(x || "").trim())
            .filter(Boolean)
        );
        if (areaSet.size > 0 || devSet.size > 0 || floorSet.size > 0) {
          for (const [eid, regEntry] of Object.entries(entReg)) {
            if (!eid.startsWith("media_player.")) continue;
            const areaFloor = areasRegistry[regEntry.area_id]?.floor_id || "";
            if (
              areaSet.has(regEntry.area_id) ||
              devSet.has(regEntry.device_id) ||
              (areaFloor && floorSet.has(areaFloor))
            ) {
              addResolved(eid);
            }
          }
        }
        merged.entity_ids = resolvedIds;
      }
      try {
        const res = pyBackend.mutate(USERS.admin, service, merged);
        syncAetherEntitiesFromBackend();
        renderEntitiesPanel();
        renderBackendInspector();
        if (String(service || "").toLowerCase() === "preview_soundscape") {
          return { response: res?.meta?.preview || {} };
        }
        return {};
      } catch (err) {
        pushLog("Service ERROR", `${svcDomain}.${service}: ${err?.message || err}`);
        throw err;
      }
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
      const svcMap =
        cfg.services?.[domain] && typeof cfg.services[domain] === "object"
          ? cfg.services[domain]
          : cfg.services && typeof cfg.services === "object"
            ? cfg.services
            : {};
      const domainSvcs = Object.keys(svcMap);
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
          const svcName = btn.dataset.runSvc;
          const defaultSpeaker =
            Object.keys(statesMap)
              .filter((k) => k.startsWith("media_player."))
              .sort()[0] || "media_player.master_bedroom_speaker";
          const svcData =
            svcName === "start" || svcName === "random"
              ? { entity_id: defaultSpeaker }
              : svcName === "generate_export"
                ? { bitrate_kbps: 128, duration_minutes: 60 }
                : {};
          Promise.resolve(handleServiceCall(domain, svcName, svcData)).catch(() => {});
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
