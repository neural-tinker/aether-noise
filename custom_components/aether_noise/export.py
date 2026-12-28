"""Single-slot offline MP3 exporter (`export.mp3` + `export.json`) for Aether Noise.

Streams rolling mono PCM16 chunks directly from NumPy (`AetherNoiseEngine`) into
`ffmpeg` stdin (`s16le` -> `libmp3lame` mono CBR) with an O(1)-RAM seamless
equal-power loop-seam crossfade and atomic `os.replace` single-slot replacement.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from contextlib import suppress
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import threading
import time
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import STORAGE_DIR
import numpy as np

from .const import (
    ACTIVE_NATURE_SOURCES,
    CONF_BASE_TYPE,
    CONF_FAN_MIX,
    CONF_FREQUENCY_LEVEL,
    CONF_NATURE_LAYER,
    CONF_NATURE_LAYERS,
    CONF_NATURE_LEVELS,
    CONF_NATURE_MIX,
    CONF_SLEEP_FREQUENCY,
    CONF_TELEMETRY_DRIFT,
    CONF_WARMTH,
    DEFAULT_BASE_TYPE,
    DEFAULT_FAN_MIX,
    DEFAULT_FREQUENCY_LEVEL,
    DEFAULT_NATURE_LAYER,
    DEFAULT_NATURE_LEVELS,
    DEFAULT_NATURE_MIX,
    DEFAULT_SLEEP_FREQUENCY,
    DEFAULT_TELEMETRY_DRIFT,
    DEFAULT_WARMTH,
    EXPORT_BITRATE_OPTIONS,
    EXPORT_CHUNK_SECONDS,
    EXPORT_CROSSFADE_SECONDS,
    EXPORT_DEFAULT_BITRATE_KBPS,
    EXPORT_DEFAULT_DURATION_SECONDS,
    EXPORT_DIR_NAME,
    EXPORT_DOWNLOAD_FILENAME,
    EXPORT_META_FILENAME,
    EXPORT_MP3_FILENAME,
    LEGACY_NATURE_ALIASES,
    NatureLayer,
    SAMPLE_RATE,
)
from .engine import (
    AetherNoiseEngine,
    SoundscapeParams,
    clamp_float,
    float_to_pcm16_bytes,
    soft_limit,
)

_BASE_LABELS: dict[str, str] = {
    "none": "No Masking",
    "colored_noise": "Colored Noise",
    "box_fan": "Box Fan",
    "noise_fan_blend": "Noise + Fan",
}

_NATURE_LABELS: dict[str, str] = {
    "ocean": "Ocean",
    "rain": "Rain",
    "thunder": "Thunder",
    "wind": "Wind",
}

_FREQ_LABELS: dict[str, str] = {
    "off": "Off",
    "theta": "Theta 5.5 Hz",
    "delta": "Delta 2.5 Hz",
    "warm_drone": "Warm Drone",
    "auto_fade_ramp": "45m Auto-Ramp",
}


def resolve_export_dir(hass: HomeAssistant) -> Path:
    """Return the dedicated integration-owned export directory inside `.storage/`."""
    return Path(hass.config.path(STORAGE_DIR, EXPORT_DIR_NAME))


def resolve_ffmpeg_binary(hass: HomeAssistant | None = None) -> str:
    """Locate the `ffmpeg` executable from HA's `ffmpeg` integration or system `PATH`."""
    if hass is not None and isinstance(getattr(hass, "data", None), dict):
        ffmpeg_manager = hass.data.get("ffmpeg")
        cand = getattr(ffmpeg_manager, "binary", None)
        if isinstance(cand, str) and cand.strip():
            found = shutil.which(cand.strip())
            if found:
                return found
    found_sys = shutil.which("ffmpeg")
    if found_sys:
        return found_sys
    raise HomeAssistantError(
        "ffmpeg binary was not found on PATH; offline MP3 export requires ffmpeg."
    )


def canonicalize_mixer_for_export(mixer: dict[str, Any] | None) -> dict[str, Any]:
    """Build a deterministic canonical representation of the active mixer settings."""
    src = mixer if isinstance(mixer, dict) else {}
    base_type = str(src.get(CONF_BASE_TYPE) or DEFAULT_BASE_TYPE).strip().lower()
    if base_type not in _BASE_LABELS:
        base_type = DEFAULT_BASE_TYPE

    warmth = (
        0.0
        if base_type == "none"
        else round(
            clamp_float(float(src.get(CONF_WARMTH, DEFAULT_WARMTH)), 0.0, 100.0),
            1,
        )
    )
    fan_mix = (
        round(
            clamp_float(float(src.get(CONF_FAN_MIX, DEFAULT_FAN_MIX)), 0.0, 100.0),
            1,
        )
        if base_type == "noise_fan_blend"
        else 50.0
    )

    raw_layers = src.get(CONF_NATURE_LAYERS)
    active_layers: list[str] = []
    if isinstance(raw_layers, (list, tuple)):
        for item in raw_layers:
            mapped = LEGACY_NATURE_ALIASES.get(
                str(item or "").strip().lower(),
                str(item or "").strip().lower(),
            )
            if mapped in ACTIVE_NATURE_SOURCES and mapped not in active_layers:
                active_layers.append(mapped)
    else:
        single = LEGACY_NATURE_ALIASES.get(
            str(src.get(CONF_NATURE_LAYER) or DEFAULT_NATURE_LAYER).strip().lower(),
            str(src.get(CONF_NATURE_LAYER) or DEFAULT_NATURE_LAYER).strip().lower(),
        )
        if single in ACTIVE_NATURE_SOURCES:
            active_layers.append(single)
    active_layers.sort()

    raw_levels = src.get(CONF_NATURE_LEVELS)
    fallback_mix = clamp_float(
        float(src.get(CONF_NATURE_MIX, DEFAULT_NATURE_MIX)), 0.0, 100.0
    )
    active_levels: dict[str, float] = {}
    for key in active_layers:
        if isinstance(raw_levels, dict) and raw_levels.get(key) is not None:
            lvl = clamp_float(float(raw_levels[key]), 0.0, 100.0)
        else:
            lvl = fallback_mix if len(active_layers) == 1 else float(
                DEFAULT_NATURE_LEVELS.get(key, 35.0)
            )
        if lvl > 0.0:
            active_levels[key] = round(lvl, 1)

    active_layers = [k for k in active_layers if k in active_levels]

    sleep_freq = str(src.get(CONF_SLEEP_FREQUENCY) or DEFAULT_SLEEP_FREQUENCY).strip().lower()
    if sleep_freq not in _FREQ_LABELS:
        sleep_freq = DEFAULT_SLEEP_FREQUENCY
    freq_level = (
        0.0
        if sleep_freq == "off"
        else round(
            clamp_float(
                float(src.get(CONF_FREQUENCY_LEVEL, DEFAULT_FREQUENCY_LEVEL)),
                0.0,
                25.0,
            ),
            1,
        )
    )
    if freq_level <= 0.0:
        sleep_freq = "off"
        freq_level = 0.0

    telemetry_drift = round(
        clamp_float(
            float(src.get(CONF_TELEMETRY_DRIFT, DEFAULT_TELEMETRY_DRIFT)),
            0.0,
            100.0,
        ),
        1,
    )

    return {
        "base_type": base_type,
        "warmth": warmth,
        "fan_mix": fan_mix,
        "nature_layers": active_layers,
        "nature_levels": active_levels,
        "sleep_frequency": sleep_freq,
        "frequency_level": freq_level,
        "telemetry_drift": telemetry_drift,
    }


def compute_settings_hash_and_label(
    mixer: dict[str, Any] | None,
) -> tuple[str, str, dict[str, Any]]:
    """Return `(settings_hash_16hex, human_summary_label, canonical_dict)`."""
    canonical = canonicalize_mixer_for_export(mixer)
    payload = json.dumps(canonical, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]

    parts: list[str] = []
    btype = canonical["base_type"]
    if btype != "none":
        b_lbl = _BASE_LABELS.get(btype, btype)
        parts.append(f"{b_lbl} {round(canonical['warmth'])}%")
    else:
        parts.append("No Masking")

    nlayers: list[str] = canonical["nature_layers"]
    nlevels: dict[str, float] = canonical["nature_levels"]
    if nlayers:
        n_parts = [
            f"{_NATURE_LABELS.get(k, k)} {round(nlevels.get(k, 0))}%"
            for k in nlayers
        ]
        parts.append(" + ".join(n_parts))

    sfreq = canonical["sleep_frequency"]
    if sfreq != "off" and canonical["frequency_level"] > 0:
        parts.append(
            f"{_FREQ_LABELS.get(sfreq, sfreq)} {canonical['frequency_level']:.1f}%"
        )

    if canonical["telemetry_drift"] > 0:
        parts.append(f"Drift {round(canonical['telemetry_drift'])}%")

    return digest, " · ".join(parts), canonical


def encode_stream_to_mp3_atomic(
    *,
    export_dir: Path,
    ffmpeg_binary: str,
    params: SoundscapeParams,
    mixer_snapshot: dict[str, Any],
    duration_seconds: float = EXPORT_DEFAULT_DURATION_SECONDS,
    bitrate_kbps: int = EXPORT_DEFAULT_BITRATE_KBPS,
    chunk_seconds: float = EXPORT_CHUNK_SECONDS,
    crossfade_seconds: float = EXPORT_CROSSFADE_SECONDS,
    cancel_event: threading.Event | None = None,
    progress_cb: Callable[[float, float], None] | None = None,
    file_lock: threading.Lock | None = None,
) -> dict[str, Any]:
    """Stream mono NumPy chunks directly into `ffmpeg` stdin and atomically swap `export.mp3`.

    Peak audio buffer usage is O(chunk_samples + xfade_samples) (< 1 MB RAM for a 1-hour render)
    with zero WAV intermediate file and a phase-continuous equal-power loop-seam crossfade.
    """
    if bitrate_kbps not in EXPORT_BITRATE_OPTIONS:
        raise ValueError(
            f"Unsupported bitrate_kbps={bitrate_kbps} (expected one of {EXPORT_BITRATE_OPTIONS})"
        )

    total_samples = max(SAMPLE_RATE * 2, int(round(float(duration_seconds) * SAMPLE_RATE)))
    actual_duration_seconds = round(total_samples / SAMPLE_RATE, 2)
    xfade_samples = min(
        total_samples // 4,
        max(1024, int(round(max(0.1, float(crossfade_seconds)) * SAMPLE_RATE))),
    )
    chunk_samples = max(
        2048,
        int(round(max(0.25, float(chunk_seconds)) * SAMPLE_RATE)),
    )

    export_dir.mkdir(parents=True, exist_ok=True)
    job_token = secrets.token_hex(8)
    tmp_mp3 = export_dir / f".export_{job_token}.mp3.tmp"
    tmp_meta = export_dir / f".export_{job_token}.json.tmp"
    final_mp3 = export_dir / EXPORT_MP3_FILENAME
    final_meta = export_dir / EXPORT_META_FILENAME

    export_params = SoundscapeParams(**params.to_dict())
    has_thunder = NatureLayer.THUNDER.value in (export_params.nature_layers or [])
    thunder_delay = 4.0 if has_thunder and actual_duration_seconds >= 12.0 else None
    synth = AetherNoiseEngine(
        export_params,
        include_monaural=True,
        preview_thunder_at_seconds=thunder_delay,
    )

    cmd = [
        ffmpeg_binary,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "s16le",
        "-ar",
        str(SAMPLE_RATE),
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-vn",
        "-ac",
        "1",
        "-c:a",
        "libmp3lame",
        "-b:a",
        f"{int(bitrate_kbps)}k",
        "-f",
        "mp3",
        str(tmp_mp3),
    ]

    proc: subprocess.Popen[bytes] | None = None
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        assert proc.stdin is not None
        assert proc.stderr is not None

        # 1. Pre-synthesize only the short loop-seam pre-roll (~1.5 s = ~132 KB) in pre-limiter float32
        pre_head_raw = synth.generate_chunk(xfade_samples, apply_limiter=False).astype(
            np.float64, copy=True
        )

        # 2. Stream main body [0 .. total_samples - xfade_samples) in rolling chunks (< 1 MB RAM)
        body_samples_total = total_samples - xfade_samples
        emitted_samples = 0
        last_progress_mono = 0.0

        while emitted_samples < body_samples_total:
            if cancel_event is not None and cancel_event.is_set():
                raise RuntimeError("Offline MP3 export cancelled")
            if proc.poll() is not None:
                err_early = proc.stderr.read().decode("utf-8", errors="replace").strip()
                raise RuntimeError(
                    f"ffmpeg exited early (code {proc.returncode}): {err_early or 'pipe closed'}"
                )

            take = min(chunk_samples, body_samples_total - emitted_samples)
            raw_chunk = synth.generate_chunk(take, apply_limiter=False)
            pcm_bytes = float_to_pcm16_bytes(soft_limit(raw_chunk))
            proc.stdin.write(pcm_bytes)
            emitted_samples += take

            if progress_cb is not None:
                now_m = time.monotonic()
                if now_m - last_progress_mono >= 0.45:
                    last_progress_mono = now_m
                    pct = min(98.0, round((emitted_samples / total_samples) * 100.0, 1))
                    progress_cb(pct, round(emitted_samples / SAMPLE_RATE, 1))

        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("Offline MP3 export cancelled")

        # 3. Synthesize final xfade_samples tail and blend equal-power cos/sin into pre_head_raw
        #    so seam[0] joins body[-1] cleanly AND seam[-1] wraps into Y[0] phase-continuously.
        tail_raw = synth.generate_chunk(xfade_samples, apply_limiter=False).astype(
            np.float64, copy=False
        )
        theta = np.linspace(
            0.0, 0.5 * math.pi, xfade_samples, endpoint=False, dtype=np.float64
        )
        seam_raw = (
            tail_raw * np.cos(theta) + pre_head_raw * np.sin(theta)
        ).astype(np.float32)
        seam_pcm = float_to_pcm16_bytes(soft_limit(seam_raw))
        proc.stdin.write(seam_pcm)
        proc.stdin.flush()
        proc.stdin.close()
        proc.stdin = None

        stderr_bytes = proc.stderr.read()
        rc = proc.wait(timeout=30)
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("Offline MP3 export cancelled")
        if rc != 0:
            err_msg = stderr_bytes.decode("utf-8", errors="replace").strip()
            raise RuntimeError(
                f"ffmpeg failed with exit code {rc}: {err_msg or 'encoding error'}"
            )

        if not tmp_mp3.is_file():
            raise RuntimeError("ffmpeg completed without producing an output MP3 file")
        size_bytes = int(tmp_mp3.stat().st_size)
        if size_bytes <= 0:
            raise RuntimeError("ffmpeg produced an empty 0-byte MP3 file")

        now_utc = datetime.now(timezone.utc)
        generated_at_iso = now_utc.isoformat(timespec="seconds")
        generated_at_ms = int(now_utc.timestamp() * 1000)
        settings_hash, summary_label, canonical_settings = compute_settings_hash_and_label(
            mixer_snapshot
        )

        metadata: dict[str, Any] = {
            "filename": EXPORT_DOWNLOAD_FILENAME,
            "generated_at": generated_at_iso,
            "generated_at_ms": generated_at_ms,
            "duration_seconds": actual_duration_seconds,
            "bitrate_kbps": int(bitrate_kbps),
            "sample_rate": SAMPLE_RATE,
            "channels": 1,
            "size_bytes": size_bytes,
            "settings_hash": settings_hash,
            "settings_summary": {
                "label": summary_label,
                "seed": export_params.seed,
                "noise_alpha": round(float(export_params.noise_alpha or 0.0), 4),
                **canonical_settings,
            },
        }
        tmp_meta.write_text(
            json.dumps(metadata, indent=2, sort_keys=True),
            encoding="utf-8",
        )

        def _commit_files() -> None:
            if cancel_event is not None and cancel_event.is_set():
                raise RuntimeError("Offline MP3 export cancelled before commit")
            os.replace(tmp_mp3, final_mp3)
            os.replace(tmp_meta, final_meta)
            # Enforce strict single-slot directory hygiene
            for item in export_dir.iterdir():
                if item.name not in (EXPORT_MP3_FILENAME, EXPORT_META_FILENAME):
                    with suppress(OSError):
                        if item.is_dir():
                            shutil.rmtree(item, ignore_errors=True)
                        else:
                            item.unlink(missing_ok=True)

        if file_lock is not None:
            with file_lock:
                _commit_files()
        else:
            _commit_files()

        if progress_cb is not None:
            progress_cb(100.0, actual_duration_seconds)

        return metadata
    finally:
        if proc is not None:
            if proc.stdin is not None:
                with suppress(Exception):
                    proc.stdin.close()
            if proc.stderr is not None:
                with suppress(Exception):
                    proc.stderr.close()
            if proc.poll() is None:
                with suppress(Exception):
                    proc.kill()
                with suppress(Exception):
                    proc.wait(timeout=5)
        with suppress(OSError):
            tmp_mp3.unlink(missing_ok=True)
        with suppress(OSError):
            tmp_meta.unlink(missing_ok=True)


class OfflineExportManager:
    """Manage single-slot `.storage/aether_noise_exports/` lifecycle, state, and worker jobs."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        on_change: Callable[[], None] | None = None,
    ) -> None:
        self.hass = hass
        self._on_change = on_change
        self._export_dir = resolve_export_dir(hass)
        self._file_lock = threading.Lock()
        self._job_lock = asyncio.Lock()

        self._saved_meta: dict[str, Any] | None = None
        self._is_generating: bool = False
        self._progress_pct: float = 0.0
        self._rendered_seconds: float = 0.0
        self._target_duration_seconds: float = float(EXPORT_DEFAULT_DURATION_SECONDS)
        self._target_bitrate_kbps: int = EXPORT_DEFAULT_BITRATE_KBPS
        self._last_error: str | None = None

        self._active_cancel: threading.Event | None = None
        self._active_future: asyncio.Future[dict[str, Any]] | None = None

    @property
    def export_dir(self) -> Path:
        """Return the dedicated export folder path."""
        return self._export_dir

    @property
    def mp3_path(self) -> Path:
        """Return the single-slot `export.mp3` path."""
        return self._export_dir / EXPORT_MP3_FILENAME

    @property
    def meta_path(self) -> Path:
        """Return the single-slot `export.json` metadata sidecar path."""
        return self._export_dir / EXPORT_META_FILENAME

    @property
    def is_generating(self) -> bool:
        """Return True while an offline MP3 render is actively encoding."""
        return self._is_generating

    def _load_disk_state_sync(self) -> dict[str, Any] | None:
        """Sweep stale `.tmp` files and load valid `export.mp3` + `export.json` metadata."""
        with self._file_lock:
            if not self._export_dir.is_dir():
                return None

            for entry in list(self._export_dir.iterdir()):
                if entry.name not in (EXPORT_MP3_FILENAME, EXPORT_META_FILENAME):
                    with suppress(OSError):
                        if entry.is_dir():
                            shutil.rmtree(entry, ignore_errors=True)
                        else:
                            entry.unlink(missing_ok=True)

            mp3_file = self.mp3_path
            meta_file = self.meta_path
            if not mp3_file.is_file():
                with suppress(OSError):
                    meta_file.unlink(missing_ok=True)
                return None

            try:
                st = mp3_file.stat()
            except OSError:
                return None
            if st.st_size <= 0:
                with suppress(OSError):
                    mp3_file.unlink(missing_ok=True)
                    meta_file.unlink(missing_ok=True)
                return None

            meta: dict[str, Any] = {}
            if meta_file.is_file():
                with suppress(Exception):
                    loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        meta = loaded

            gen_ms = int(meta.get("generated_at_ms") or int(st.st_mtime * 1000))
            gen_iso = str(
                meta.get("generated_at")
                or datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(
                    timespec="seconds"
                )
            )
            bitrate = int(meta.get("bitrate_kbps") or EXPORT_DEFAULT_BITRATE_KBPS)
            dur_sec = float(
                meta.get("duration_seconds")
                or round((st.st_size * 8.0) / max(1, bitrate * 1000), 2)
            )
            settings_hash = str(meta.get("settings_hash") or "")
            raw_summary = meta.get("settings_summary")
            summary = dict(raw_summary) if isinstance(raw_summary, dict) else {}

            return {
                "filename": EXPORT_DOWNLOAD_FILENAME,
                "generated_at": gen_iso,
                "generated_at_ms": gen_ms,
                "duration_seconds": dur_sec,
                "bitrate_kbps": bitrate,
                "sample_rate": int(meta.get("sample_rate") or SAMPLE_RATE),
                "channels": 1,
                "size_bytes": int(st.st_size),
                "settings_hash": settings_hash,
                "settings_summary": summary,
            }

    async def async_initialize(self) -> None:
        """Sweep stale temporary files and hydrate saved export metadata from disk."""
        self._saved_meta = await self.hass.async_add_executor_job(
            self._load_disk_state_sync
        )

    def get_valid_mp3_file(self) -> tuple[Path, dict[str, Any]] | None:
        """Return `(mp3_path, metadata)` if a valid saved MP3 currently exists on disk."""
        with self._file_lock:
            mp3_file = self.mp3_path
            if not mp3_file.is_file():
                return None
            try:
                size_now = int(mp3_file.stat().st_size)
            except OSError:
                return None
            if size_now <= 0:
                return None
            meta = dict(self._saved_meta) if isinstance(self._saved_meta, dict) else {
                "filename": EXPORT_DOWNLOAD_FILENAME,
                "size_bytes": size_now,
                "generated_at_ms": int(time.time() * 1000),
                "settings_hash": "",
            }
            meta["size_bytes"] = size_now
            return mp3_file, meta

    async def async_get_valid_mp3_file(self) -> tuple[Path, dict[str, Any]] | None:
        """Validate on-disk `export.mp3` inside the executor and return `(mp3_path, metadata)`."""
        resolved = await self.hass.async_add_executor_job(self.get_valid_mp3_file)
        if resolved is None and self._saved_meta is not None and not self._is_generating:
            self._saved_meta = None
            self._notify_now()
        return resolved

    def get_status_payload(self, active_mixer: dict[str, Any]) -> dict[str, Any]:
        """Build JSON-serializable `offline_export` status for WebSocket, entities, and UI."""
        current_hash, current_label, _ = compute_settings_hash_and_label(active_mixer)
        meta = dict(self._saved_meta) if isinstance(self._saved_meta, dict) else None
        exists = meta is not None

        saved_hash = str(meta.get("settings_hash") or "") if meta else ""
        matches_current = bool(exists and saved_hash and saved_hash == current_hash)
        gen_ms = int(meta.get("generated_at_ms") or 0) if meta else 0
        cache_version = (
            f"{gen_ms}_{saved_hash[:8]}"
            if exists and saved_hash
            else (str(gen_ms) if exists else "")
        )

        if self._is_generating:
            status = "generating"
        elif exists:
            status = "ready"
        elif self._last_error:
            status = "error"
        else:
            status = "none"

        summary_obj = (
            dict(meta.get("settings_summary") or {}) if meta else {}
        )
        return {
            "status": status,
            "exists": exists,
            "is_generating": self._is_generating,
            "progress_pct": round(self._progress_pct, 1) if self._is_generating else (100.0 if exists else 0.0),
            "rendered_seconds": round(self._rendered_seconds, 1) if self._is_generating else (float(meta["duration_seconds"]) if meta else 0.0),
            "target_duration_seconds": (
                self._target_duration_seconds
                if self._is_generating
                else (float(meta["duration_seconds"]) if meta else float(EXPORT_DEFAULT_DURATION_SECONDS))
            ),
            "target_bitrate_kbps": (
                self._target_bitrate_kbps
                if self._is_generating
                else (int(meta["bitrate_kbps"]) if meta else EXPORT_DEFAULT_BITRATE_KBPS)
            ),
            "generated_at": meta.get("generated_at") if meta else None,
            "generated_at_ms": gen_ms if exists else None,
            "duration_seconds": float(meta["duration_seconds"]) if meta else None,
            "bitrate_kbps": int(meta["bitrate_kbps"]) if meta else None,
            "sample_rate": int(meta["sample_rate"]) if meta else SAMPLE_RATE,
            "size_bytes": int(meta["size_bytes"]) if meta else 0,
            "settings_hash": saved_hash or None,
            "current_settings_hash": current_hash,
            "current_settings_label": current_label,
            "matches_current": matches_current,
            "settings_summary": summary_obj if exists else None,
            "cache_version": cache_version or None,
            "filename": EXPORT_DOWNLOAD_FILENAME,
            "last_error": self._last_error,
        }

    def _emit_change_threadsafe(self) -> None:
        if self._on_change is None:
            return
        self.hass.loop.call_soon_threadsafe(self._on_change)

    def _notify_now(self) -> None:
        if self._on_change is not None:
            self._on_change()

    async def async_generate_export(
        self,
        *,
        params: SoundscapeParams,
        mixer_snapshot: dict[str, Any],
        bitrate_kbps: int = EXPORT_DEFAULT_BITRATE_KBPS,
        duration_seconds: float = EXPORT_DEFAULT_DURATION_SECONDS,
        wait: bool = True,
    ) -> dict[str, Any]:
        """Start (and optionally await) a single-slot rolling NumPy -> ffmpeg MP3 export."""
        if bitrate_kbps not in EXPORT_BITRATE_OPTIONS:
            raise ValueError(
                f"bitrate_kbps must be one of {list(EXPORT_BITRATE_OPTIONS)}"
            )

        async with self._job_lock:
            if self._is_generating:
                raise HomeAssistantError(
                    "An offline MP3 export is already being generated."
                )
            ffmpeg_bin = await self.hass.async_add_executor_job(
                resolve_ffmpeg_binary,
                self.hass,
            )
            cancel_ev = threading.Event()
            self._active_cancel = cancel_ev
            self._is_generating = True
            self._progress_pct = 0.0
            self._rendered_seconds = 0.0
            self._target_duration_seconds = float(duration_seconds)
            self._target_bitrate_kbps = int(bitrate_kbps)
            self._last_error = None
            self._notify_now()

            loop = self.hass.loop
            fut: asyncio.Future[dict[str, Any]] = loop.create_future()
            fut.add_done_callback(
                lambda done_fut: done_fut.exception()
                if not done_fut.cancelled()
                else None
            )
            self._active_future = fut

            def _progress_hook(pct: float, rendered_sec: float) -> None:
                self._progress_pct = pct
                self._rendered_seconds = rendered_sec
                self._emit_change_threadsafe()

            def _worker() -> None:
                try:
                    result_meta = encode_stream_to_mp3_atomic(
                        export_dir=self._export_dir,
                        ffmpeg_binary=ffmpeg_bin,
                        params=params,
                        mixer_snapshot=mixer_snapshot,
                        duration_seconds=duration_seconds,
                        bitrate_kbps=bitrate_kbps,
                        cancel_event=cancel_ev,
                        progress_cb=_progress_hook,
                        file_lock=self._file_lock,
                    )
                except Exception as exc:  # noqa: BLE001
                    def _on_fail(err: Exception = exc) -> None:
                        self._is_generating = False
                        self._active_cancel = None
                        self._active_future = None
                        if not cancel_ev.is_set():
                            self._last_error = str(err)
                        if not fut.done():
                            fut.set_exception(
                                HomeAssistantError(str(err))
                                if not isinstance(err, HomeAssistantError)
                                else err
                            )
                        self._notify_now()

                    loop.call_soon_threadsafe(_on_fail)
                    return

                def _on_done() -> None:
                    self._saved_meta = result_meta
                    self._is_generating = False
                    self._progress_pct = 100.0
                    self._rendered_seconds = float(result_meta["duration_seconds"])
                    self._last_error = None
                    self._active_cancel = None
                    self._active_future = None
                    if not fut.done():
                        fut.set_result(result_meta)
                    self._notify_now()

                loop.call_soon_threadsafe(_on_done)

            worker_thread = threading.Thread(
                target=_worker,
                name="aether_noise_mp3_export",
                daemon=True,
            )
            worker_thread.start()

        if wait:
            return await fut
        return {"started": True}

    def _delete_files_sync(self) -> bool:
        with self._file_lock:
            removed = False
            if self._export_dir.is_dir():
                for item in list(self._export_dir.iterdir()):
                    with suppress(OSError):
                        if item.is_dir():
                            shutil.rmtree(item, ignore_errors=True)
                        else:
                            item.unlink(missing_ok=True)
                        removed = True
            return removed

    async def async_delete_export(self) -> bool:
        """Delete the saved offline `export.mp3` and `export.json` sidecar."""
        if self._is_generating:
            raise HomeAssistantError(
                "Cannot delete offline export while an encoding job is actively running."
            )
        removed = await self.hass.async_add_executor_job(self._delete_files_sync)
        self._saved_meta = None
        self._last_error = None
        self._progress_pct = 0.0
        self._rendered_seconds = 0.0
        self._notify_now()
        return removed

    async def async_shutdown(self) -> None:
        """Cancel any in-flight export job on integration unload without corrupting saved MP3."""
        cancel_ev = self._active_cancel
        fut = self._active_future
        if cancel_ev is not None:
            cancel_ev.set()
        if fut is not None and not fut.done():
            with suppress(Exception):
                await asyncio.wait_for(asyncio.shield(fut), timeout=5.0)
        self._is_generating = False
        self._active_cancel = None
        self._active_future = None
