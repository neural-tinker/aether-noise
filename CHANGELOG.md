# Changelog

All notable changes to **Aether Noise** (`aether-noise` / `custom_components/aether_noise/`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-14

### Added
- **Pure-`numpy` Procedural Sleep Soundscape Engine (`22.05 kHz` 16-bit mono PCM):** Dormant-until-needed Single-Producer HTTP Fan-Out ("Radio Station") architecture (`0%` DSP CPU and `0 MB` ring-buffer RAM when idle) streaming `1.0x` monotonic-paced local LAN WAV to one or many `media_player` speakers simultaneously.
- **3-Layer Acoustic Mixer & 4-Second Seamless Lifeboat Loop:** Combines Masking Bed (`Colored Noise`, `Box Fan`, `Noise + Fan`), Organic Nature (`Ocean`, `Rain`, `Rain + Thunder`, `Wind`), and 25%-hard-capped Monaural Sleep Frequencies (`Theta`, `Delta`, `Warm Drone`, `45m Auto-Ramp`) with an automatic 4-second crossfaded lifeboat fallback during 3:00 AM backups or Recorder purges.
- **Sleep-Safe Speaker Watchdog & Nightly Telemetry Drift:** Pre-flight daytime volume clamping, silent `0.0`-volume Google Cast chime defeat + 7-second reconnect ramp, `strict` (voice-stop friendly) vs. `aggressive` recovery modes, and deterministic nightly seed + weather/temperature/activity telemetry nudges.
- **15 Station Entities, 3 Actions & Bundled `<aether-noise>` Lovelace Card:** Auto-registers `/aether_noise_static/aether-noise.js` with real-time non-admin household WebSocket sync, native Home Assistant theme tokens, 7-intent Companion App Haptics (`0` browser audio), and zero external `input_*` helpers.
- **Tailored Interactive GitHub Pages Sandbox:** Live offline demo at `https://neural-tinker.github.io/aether-noise/` with simulated DSP ring buffer, 3:00 AM Lifeboat trigger, 3 local LAN speakers, Cast drop reconnects, and nightly telemetry presets.
