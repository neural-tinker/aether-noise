# Changelog

All notable changes to **Aether Noise** (`aether-noise` / `custom_components/aether_noise/`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
