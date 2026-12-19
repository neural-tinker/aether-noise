# Aether Noise

[![HACS Custom](https://img.shields.io/badge/HACS-Pending%20Approval%20(Custom%20Repo)-f59e0b.svg?style=flat-square)](https://www.hacs.xyz/)
[![Live Sandbox](https://img.shields.io/badge/Live%20Sandbox-GitHub%20Pages-0ea5e9.svg?style=flat-square)](https://neural-tinker.github.io/aether-noise/)
[![Zero Helpers](https://img.shields.io/badge/Home%20Assistant-Zero%20Helpers-18BCF2.svg?style=flat-square)](https://www.home-assistant.io/)
[![Version](https://img.shields.io/badge/version-v1.0.5-10b981.svg?style=flat-square)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](./LICENSE)

Procedural sleep soundscape station with 4-trace visualizer, dynamic multi-sound mixer, browser preview, offline 1h MP3 export, and multi-room LIVE WAV fan-out.

![Aether Noise Preview](https://raw.githubusercontent.com/neural-tinker/aether-noise/main/dist/aether-noise-story.gif)

> **Try It Live in Your Browser (No Install Required):** Open the [**Interactive GitHub Pages Sandbox**](https://neural-tinker.github.io/aether-noise/) to test **Aether Noise**, Admin vs. Non-Admin household user roles, simulated backend interactions, and Light/Dark themes right in your browser.

---

## Installation

### Option 1: Manual Installation

1. Copy `custom_components/aether_noise/` from the [latest release](https://github.com/neural-tinker/aether-noise/releases/latest) into `<config>/custom_components/aether_noise/`.
2. **Restart Home Assistant**.
3. Complete the **Important — Add the Integration** step below.

### Option 2: HACS / Home Assistant Marketplace — Custom Repository *(Pending Default Catalog Approval)*

> **Note:** Built-in catalog search in HACS / Home Assistant Marketplace is currently **pending [`hacs/default`](https://github.com/hacs/default) review**. Until merged into the default catalog, add this repository as a Custom Repository:

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=neural-tinker&repository=aether-noise&category=integration)

1. Open **HACS** (or **Settings → Marketplace** on Home Assistant `2026.11+`).
2. Open **⋮ (top right) → Custom repositories**, paste `https://github.com/neural-tinker/aether-noise`, select category **Integration**, and click **Add**.
3. Select **Aether Noise**, click **Download**, and **restart Home Assistant**.
4. Complete the **Important — Add the Integration** step below.

#### <span style="color: #dc2626;">🔴 Important — Required Final Step: Add the Integration!</span>

![Important](https://img.shields.io/badge/IMPORTANT-You%20MUST%20Add%20the%20Integration%20After%20Restarting-dc2626?style=flat-square)

> [!CAUTION]
> **Downloading via HACS or copying files into `custom_components/` only places the files on disk—the custom card will NOT appear until you add the integration!**
> After restarting Home Assistant, go to **Settings → Devices & Services → + Add Integration**, search for **Aether Noise**, and click **Submit** (or click the button below). Adding the integration starts the backend and automatically registers `/aether_noise_static/aether-noise.js?v=1.0.5` in Lovelace Dashboard Resources.

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=aether_noise)

---

## Configuration

Add **Aether Noise** from the Home Assistant **Add Card** picker, tune display settings visually in **Edit Mode** or the in-card **Settings Gear** drawer, or configure it in YAML.

### Minimal YAML

```yaml
type: custom:aether-noise
```

### Full YAML Configuration

```yaml
type: custom:aether-noise
# card_id: aether_noise_abc1234  # Optional; auto-generated per card instance when omitted
admin_lock: true
admin_control_only: false
title: Aether Noise
show_header: true
haptics: true
allow_layer_blending: false
default_speaker: ""
show_visualizer: true
show_offline_export: true
show_diagnostics: true
height_mode: auto
card_height: 680
```

### YAML Options

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used for per-card UI settings (`localStorage` / `frontend/set_user_data`). |
| `admin_lock` | `boolean` | `true` | Top-of-drawer Admin Lock (visible only to HA Admins); locks Card Settings in the Live Settings Drawer to Administrators and hides the Settings Gear for non-admins. |
| `admin_control_only` | `boolean` | `false` | Visible only to HA Admins; restricts View-Mode station mixer, offline MP3 generation/deletion, and speaker stream controls to Administrators. |
| `title` | `string` | `"Aether Noise"` | Header title displayed on the card. |
| `show_header` | `boolean` | `true` | Show or hide the card title and inline DSP status header bar. |
| `haptics` | `boolean` | `true` | Enable native Home Assistant Companion App haptic feedback (`window` `haptic` events). |
| `allow_layer_blending` | `boolean` | `false` | Enable multi-pill selection in `1. Masking` and `2. Organic Nature` with dedicated per-sound mix/intensity sliders and RMS headroom normalization (Monaural Frequency stays single-select). |
| `default_speaker` | `string` | `""` | Optional default `media_player.*` entity selected via native Home Assistant `<ha-selector>` and auto-selected in the card's speaker dropdown. |
| `show_visualizer` | `boolean` | `true` | Show or hide the 60fps 4-trace Acoustic Horizon waveform visualizer and sub-title legend. |
| `show_offline_export` | `boolean` | `true` | Show or hide the single-slot Offline Travel MP3 (~1 hr) render, download, and cleanup section. |
| `show_diagnostics` | `boolean` | `true` | Show or hide the seed, ring-buffer seconds, and watchdog reconnect diagnostic strip. |
| `height_mode` | `string` | `"auto"` | `"auto"` (grows naturally with dynamic sliders; full-screen on Panel & Cast), `"fullscreen"`, or `"fixed"`. |
| `card_height` | `number` | `680` | Base / fixed card height in pixels (`360`–`860`, step `20`). |

---

## Services

| Service | Description | Fields |
| :--- | :--- | :--- |
| `aether_noise.start` | Wake the shared Aether Noise DSP station (if dormant) and start local LAN LIVE WAV streaming with smooth PCM fade-in. | `duration_minutes`, `fade_in_seconds`, `watchdog_mode` |
| `aether_noise.random` | Randomize all 3-layer soundscape parameters for this streaming session without overwriting saved defaults, reverting automatically once playback stops. | `duration_minutes`, `fade_in_seconds`, `watchdog_mode` |
| `aether_noise.stop` | Disarm speaker watchdogs, apply a smooth fade-out, stop playback, and put the shared DSP engine back to sleep when zero subscribers remain. | `fade_out_seconds` |
| `aether_noise.preview_soundscape` | Compute and return tonight's deterministic daily seed, sampled telemetry inputs, and effective acoustic parameters without waking the audio engine. | `telemetry_drift` |
| `aether_noise.generate_export` | Render a single-slot seamless mono MP3 loop directly from NumPy through ffmpeg and atomically overwrite any previous offline export. | `bitrate_kbps`, `duration_minutes` |
| `aether_noise.delete_export` | Delete the saved single-slot offline MP3 export file and its metadata sidecar to reclaim disk space. | None |

```yaml
action: aether_noise.start
data:
  duration_minutes: 60
  fade_in_seconds: 5
  watchdog_mode: strict
```

---

## Troubleshooting

1. **Can't see `Aether Noise` in the "Add Card" picker (or seeing `"Custom element doesn't exist: aether-noise"` )?**
   - **You likely forgot to add the integration after restarting!** Installing via HACS or copying `<config>/custom_components/aether_noise/` does **not** activate the card by itself. Go to **Settings → Devices & Services → + Add Integration**, search for **Aether Noise**, and click **Submit**. *(Do not manually add `/local/...` dashboard resources—activating the integration serves and registers `/aether_noise_static/aether-noise.js` automatically.)*

2. **`Aether Noise` doesn't appear when searching in `Settings → Devices & Services → + Add Integration`?**
   - **Did you do a full Home Assistant restart?** Go to **Developer Tools → YAML → Restart → Restart Home Assistant** (a *Quick Reload* will not discover new `custom_components/`).
   - **Refresh your browser's cached integration list:** Hard-refresh the **Devices & Services** page (`Ctrl+Shift+R` on Windows/Linux or `Cmd+Shift+R` on macOS).
   - **Check manual folder path & naming:** Confirm `manifest.json` sits directly at `<config>/custom_components/aether_noise/manifest.json` (using underscores `aether_noise`, not nested inside an extra subfolder).

3. **Home Assistant Companion App (iOS / Android) or wall tablet still shows `"Custom element doesn't exist"` or an older version after installing/updating?**
   - Mobile WebViews aggressively cache frontend JS modules. In the Companion App, open **Settings → Companion App → Troubleshooting → Reset Frontend Cache** (or force-close and reopen the app). On desktop browsers, press `Ctrl+Shift+R` / `Cmd+Shift+R`.

4. **Using YAML-mode Lovelace dashboards (`lovelace: mode: yaml`)?**
   - First confirm **Aether Noise** is added under **Settings → Devices & Services**. The integration calls `add_extra_js_url` automatically for YAML mode, but if your setup requires explicit `resources:` entries in `configuration.yaml`, add:
     ```yaml
     url: /aether_noise_static/aether-noise.js
     type: module
     ```

5. **Removed the files in HACS or `custom_components/` first, and now see a `404` console error for `/aether_noise_static/aether-noise.js`?**
   - Deleting the integration entry in **Settings → Devices & Services → Aether Noise → ⋮ → Delete** *before* uninstalling the files automatically removes the Lovelace resource. If you already deleted the files first, open **Settings → Dashboards → ⋮ (top right) → Resources** and delete the leftover `/aether_noise_static/aether-noise.js` entry.

---

## Uninstalling

1. Remove any `custom:aether-noise` cards from your dashboards.
2. Go to **Settings → Devices & Services → Aether Noise → ⋮ → Delete** (automatically cleans up the Lovelace Dashboard Resource, `<config>/.storage/aether_noise`, and `<config>/.storage/aether_noise_media/`).
3. Remove **Aether Noise** in HACS / Marketplace (or delete `<config>/custom_components/aether_noise/`) and restart Home Assistant.

---

## License

Released under the [MIT License](./LICENSE).
