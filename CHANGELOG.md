# Changelog

All notable changes to **Aether Noise** (`aether-noise` / `custom_components/aether_noise/`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.8] - 2026-12-29

### Fixed
- **Side-Effect-Free Target & Subscriber Capacity Preflight (`__init__.py`, `storage.py`, `watchdog.py`):** Added `validate_targets_and_capacity` and `_async_require_target_media_players` so `aether_noise.start` and `aether_noise.random` validate loaded `media_player.*` targets and `max_subscribers` capacity before applying presets or activating ephemeral random overrides—raising clear `HomeAssistantError` messages (`"No media_player entities matched the specified target."` / `"At least one media_player target is required."`) without mutating saved presets or active streams.
- **Targeted `aether_noise.stop` & Cross-Version Target Selector Fields (`__init__.py`):** Ensures `aether_noise.stop` with an explicit area/device/floor/label target that resolves to zero `media_player` entities leaves unrelated active speakers playing (while retaining `include_known` active speakers across state reloads), and merges `_FALLBACK_TARGET_FIELDS` with `cv.TARGET_SERVICE_FIELDS` for consistent Home Assistant target selector validation.

## [1.0.7] - 2026-12-28

### Fixed
- **Executor-Offloaded DSP Synthesis & Thread Teardown (`broadcast.py`, `storage.py`, `__init__.py`):** Offloaded `6.5 s` wake prime synthesis, `4.0 s` lifeboat loop synthesis, live `update_params` lifeboat rebuilds, and `thread.join(timeout=2.0)` teardowns to Home Assistant's executor (outside `self._cond`, with thread-safe `_pending_engine_params` producer handoff and generation-guarded lifeboat commits) so the event loop never blocks during DSP wake, live mixer updates, or stop.
- **Zero Event-Loop Disk I/O for Offline Exports (`export.py`, `http_view.py`):** Kept `get_status_payload()` strictly in-memory without blocking `is_file()` checks on the event loop, and moved MP3 file validation (`async_get_valid_mp3_file`) and `ffmpeg` binary discovery (`resolve_ffmpeg_binary`) onto Home Assistant's executor.
- **Guaranteed Pre-Mute Speaker Volume Restoration (`watchdog.py`):** Latches each speaker's pre-mute volume once before the first silent-chime `0.0` mute (never overwriting it across recovery retries) and restores it reliably on every exit path (ramp completion, `max_retries` disarm, mid-recovery stop/cancellation, and shutdown).
- **Admin Control Lock Reset & Live Sync (`aether-noise.js`):** Resetting card settings to defaults as a Home Assistant Admin now also resets shared `admin_lock` and `admin_control_only` global settings via `aether_noise/mutate` (`update_global_settings`) and syncs local lock state immediately.

## [1.0.6] - 2026-12-21

### Added
- **Savable 4-Section Soundscape Presets (`storage.py`, `select.py`, `sensor.py`, `__init__.py`, `const.py`, `aether-noise.js`):** Added a built-in, read-only, undeletable **Default** preset pinned at index `0` plus up to `63` user-saved custom presets persisted in `.storage/aether_noise`, live `active_preset_modified` (`· Edited`) dirty tracking, the card **Preset Toolbar** (`Select`, `Overwrite`, `Save as New`, `Rename`, `Delete`), the `select.aether_noise_preset` entity, and WebSocket actions (`select_preset`, `save_preset`, `rename_preset`, `delete_preset`).

### Changed
- **Streamlined `aether_noise.start` Action (`__init__.py`, `storage.py`, `strings.json`, `translations/en.json`):** Updated `aether_noise.start` to accept target `media_player` entity/device/area, a dynamically synced `preset` selector (defaulting to `"Default"`), and optional `duration_minutes` (`0` = forever / until stopped).
- **Home Assistant Modal & Dialog UI Standard (`MODAL-*`) (`aether-noise.js`):** Upgraded the slider/watchdog info modal, clickable `%` manual-entry modal, and Save/Rename Preset form modal to Shadow-DOM Top-Layer `<dialog class="ha-modal">` with `.showModal()`, full-screen mobile Companion App sheets below `600px`, single-anchor top headers (`[mdi:close | Title]` and `[mdi:close | Title | mdi:check]`), zero sticky footers, and native HA theme tokens.

### Fixed
- **Live Script & Automation Preset-Picker Refresh (`storage.py`, `aether-noise.js`):** Fires `EVENT_SERVICE_REGISTERED` after updating `async_set_service_schema` on preset save, rename, and delete, and triggers `hass.connection._srv.refresh()` when saved preset names change so Home Assistant Script & Automation `aether_noise.start` preset dropdowns update immediately without a browser refresh or Companion App restart.
- **GitHub Pages Interactive Demo Preview Audio (`docs/sandbox-harness.js`):** Upgraded the static sandbox offline preview synthesizer to `44.1 kHz` 16-bit dual-mono (`L = R`) `8.0 s` equal-power loop-crossfaded PCM with RMS-normalized Paul Kellet colored noise, box-fan blade turbulence, multi-scale rain droplets, ocean surf sweeps, rolling thunder, dual-formant wind gusts, monaural sleep tones, and a bounded Blob URL ring buffer so browser previews play at full audible fidelity (`~-13 dBFS` RMS).

## [1.0.5] - 2026-12-19

### Added
- **Single-Slot Offline Travel MP3 Export (~1 Hour Loop) (`export.py`, `http_view.py`, `storage.py`, `websocket_api.py`, `aether-noise.js`):** Streams rolling `4.0 s` NumPy mono PCM chunks directly into `ffmpeg` `stdin` (`s16le` -> `libmp3lame` at `96`, `128`, or `192 kbps` mono CBR) with `< 1 MB` working RAM, zero intermediate WAV files, an O(1)-RAM `1.5 s` equal-power loop-seam crossfade, and atomic `os.replace` single-slot replacement inside `<config>/.storage/aether_noise_exports/`.
- **Settings-Match Sidecar & Cache-Busted Authenticated Downloads (`export.py`, `http_view.py`, `aether-noise.js`):** Persists an `export.json` sidecar tracking deterministic SHA-256 `settings_hash` and `settings_summary` so the card displays **Matches Current** vs. **Settings Changed** badges whenever mixer controls diverge from the saved MP3, serves authenticated `GET /api/aether_noise/export/aether-noise-offline.mp3` (`requires_auth = True`, `Cache-Control: private, no-cache`, `200`/`206` chunked streaming) with per-caller `async_sign_path` URLs and `?v=<generated_at_ms>_<hash8>` cache-busting, and offers a post-download cleanup prompt (**Keep** / **Delete Now**).
- **Export Services, Card Setting & Clean Uninstall (`__init__.py`, `const.py`, `storage.py`, `aether-noise.js`):** Added `aether_noise.generate_export` and `aether_noise.delete_export` Home Assistant services, the `show_offline_export` Card Setting (`true` default), and automatic `.storage/aether_noise_exports/` cleanup in `async_remove_entry`.

## [1.0.4] - 2026-12-18

### Added
- **Opt-In Multi-Sound Layer Blending & Standalone Sleep-Safe Thunder (`engine.py`, `storage.py`, `const.py`, `aether-noise.js`):** Added the `allow_layer_blending` Card Setting enabling simultaneous multi-pill selection in `1. Masking` (`Colored Noise` + `Box Fan` with `fan_mix`) and `2. Organic Nature` (dynamic per-sound `nature_levels` sliders with RMS headroom normalization and low-end anti-mud filtering), plus standalone `Thunder` (`<350 Hz` ceiling, smooth `>=850 ms` cosine swells, automatic migration from legacy `rain_thunder`).
- **Progressive `0–100%` Organic Weather Physics (`engine.py`):** Dynamically scales physical weather intensity across the full slider range — **Ocean** (`Gentle Swell` -> `Heavy Breakers` with deeper, slower wave cadence), **Rain** (`Light Patter` -> `Driving Rain`), **Thunder** (`Far Horizon` -> `Overhead Roll`), and **Wind** (`Soft Breeze` -> `Heavy Gale` clamped below shrill whistling).
- **4-Trace Unobstructed Acoustic Horizon & Precision Controls (`aether-noise.js`, `telemetry.py`):** Added the 4th Amber `4·Telemetry` waveform trace with unobstructed sub-title legend and inline DSP status pill, clickable `%` pills with manual direct-entry Save/Close popups, per-section Amber additive telemetry nudge pills (`warmth`, `nature`, `fan Hz`, `ocean cycle`, `carrier Hz`), and interactive sleeper-fit explanation popovers at the end of every slider (`mdi:information-outline`).

### Changed
- **Responsive Auto-Height Framing (`aether-noise.js`):** Defaulted `height_mode` to `"auto"` so the card grows naturally when dynamic multi-sound blending sliders expand while remaining full-screen on Panel and Google Cast dashboards.

## [1.0.3] - 2026-12-17

### Added
- **Distinct Procedural Nature Acoustics (`engine.py`):** Replaced generic noise blending with a batched `11.6 ms`-hop COLA STFT dynamic spectral shaper (`_DynamicSpectralShaper`) and stateful Poisson droplet synthesizer (`_StatefulRainDropletStream`) for unmistakably distinct organic layers — asymmetric crashing **Ocean** surf with downward-sweeping receding foam wash, tactile pitter-patter **Rain** droplets and Minnaert water plinks, **Rain + Thunder** with audible `50–340 Hz` rolling cloud echoes (including a guaranteed mid-clip thunder roll during 12-second browser previews), and dual-formant sweeping resonant **Wind** gusts across a true `0–100%` equal-power `nature_mix` crossfade.
- **3-Color Multi-Layer Acoustic Horizon Visualizer (`aether-noise.js`):** Color-coded the 60fps `<canvas>` waveform and inline legend (**Cyan** `1·Bed`, **Emerald** `2·Nature`, **Violet-Magenta** `3·Freq`) to match each corresponding mixer section accent and slider.

### Changed
- **Gapless Live Preview Auditioning & Native `<ha-selector>` Stability (`aether-noise.js`):** Pre-fetches updated preview WAV clips into memory (`Blob` URLs) while audio keeps playing uninterrupted and restores playback offset on swap; added lazy `<ha-selector>` warmup, memoized entity selectors, domain-signature diffing, and touch/scroll interaction guards for `default_speaker` picking in the Home Assistant Companion App.

## [1.0.2] - 2026-12-16

### Added
- **Browser & Companion App Live Soundscape Audio Preview (`engine.py`, `http_view.py`, `websocket_api.py`, `aether-noise.js`):** Added authenticated `GET /api/aether_noise/preview/{preview_id}.wav` (`200` / `206 Partial Content` byte-range, per-caller signed `?authSig=...`, 12-second seamless loop-crossfaded PCM clip) and the top-left sub-waveform **Preview** toggle (`mdi:headphones` / `mdi:stop`) with live slider auditioning and inline seed/warmth/alpha readout.
- **One-Time Ephemeral Random Soundscape (`aether_noise.random`, `storage.py`, `aether-noise.js`):** Added the `aether_noise.random` action and card **One-Time Random Stream** button (`mdi:shuffle-variant`) that randomizes all 3 acoustic layers for the active streaming session without overwriting saved defaults and reverts automatically when playback stops.
- **Interactive Watchdog Info Pill (`aether-noise.js`):** Added an inline Watchdog mode pill (`Strict` / `Aggressive`) with hover tooltip and click/tap explanation popover describing voice-stop vs. aggressive recovery behavior.

### Changed
- **User-Controlled Speaker Volume (`const.py`, `number.py`, `config_flow.py`, `watchdog.py`, `storage.py`):** Removed forced pre-flight `default_sleep_volume` / `sleep_volume` volume clamping so user and automation volume settings remain untouched while `aether_noise` handles smooth PCM cosine fade-in/fade-out and silent-chime Cast reconnect restoration.
- **Top-of-Drawer Admin Lock (`const.py`, `storage.py`, `aether-noise.js`):** Added `admin_lock: true` default at the top of `<aether-noise-editor>` (visible strictly to Home Assistant Administrators), hiding the Settings Gear for non-admins when locked.

## [1.0.1] - 2026-12-15

### Fixed
- **Google Cast `.local` mDNS LAN URL Resolution (`watchdog.py`):** Automatically rewrites plain-HTTP `.local` mDNS and single-label hostnames to Home Assistant's routable LAN IPv4 address so Google Cast devices (which use hardcoded `8.8.8.8` DNS) can reliably connect to the local WAV stream.
- **Cast Cold-Start, Preflight Probe & HTTP Drop Handling (`broadcast.py`, `http_view.py`, `watchdog.py`):** Added reference-counted active HTTP stream connections, `HEAD` preflight and `Range` probe handling without consuming PCM frames, `has_played` + `20 s` stream-connect startup verification, `1.5 s` HTTP drop probe grace, and bearer-less `async_sign_path(..., use_content_user=True)` stream URLs.
- **Live Error Surfacing & WebSocket Resync (`storage.py`, `aether-noise.js`):** Surfaces `watchdog.last_error` in station state and card notices, auto-resubscribes across `hass.connection` reconnects and tab visibility changes, and cross-checks `sensor.aether_noise_status` transitions so card status stays synchronized.

## [1.0.0] - 2026-12-14

### Added
- **Pure-`numpy` Procedural Sleep Soundscape Engine (`22.05 kHz` 16-bit mono PCM):** Dormant-until-needed Single-Producer HTTP Fan-Out ("Radio Station") architecture (`0%` DSP CPU and `0 MB` ring-buffer RAM when idle) streaming `1.0x` monotonic-paced local LAN WAV to one or many `media_player` speakers simultaneously.
- **3-Layer Acoustic Mixer & 4-Second Seamless Lifeboat Loop:** Combines Masking Bed (`Colored Noise`, `Box Fan`, `Noise + Fan`), Organic Nature (`Ocean`, `Rain`, `Rain + Thunder`, `Wind`), and 25%-hard-capped Monaural Sleep Frequencies (`Theta`, `Delta`, `Warm Drone`, `45m Auto-Ramp`) with an automatic 4-second crossfaded lifeboat fallback during 3:00 AM backups or Recorder purges.
- **Sleep-Safe Speaker Watchdog & Nightly Telemetry Drift:** Pre-flight daytime volume clamping, silent `0.0`-volume Google Cast chime defeat + 7-second reconnect ramp, `strict` (voice-stop friendly) vs. `aggressive` recovery modes, and deterministic nightly seed + weather/temperature/activity telemetry nudges.
- **15 Station Entities, 3 Actions & Bundled `<aether-noise>` Lovelace Card:** Auto-registers `/aether_noise_static/aether-noise.js` with real-time non-admin household WebSocket sync, native Home Assistant theme tokens, 7-intent Companion App Haptics (`0` browser audio), and zero external `input_*` helpers.
- **Tailored Interactive GitHub Pages Sandbox:** Live offline demo at `https://neural-tinker.github.io/aether-noise/` with simulated DSP ring buffer, 3:00 AM Lifeboat trigger, 3 local LAN speakers, Cast drop reconnects, and nightly telemetry presets.
