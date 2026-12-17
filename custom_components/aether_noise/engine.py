"""Pure-numpy stateful procedural sleep soundscape DSP engine (22.05 kHz mono)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import math
import struct
from typing import Any

import numpy as np

from .const import (
    AUTO_FADE_RAMP_TOTAL_SECONDS,
    BITS_PER_SAMPLE,
    BaseType,
    CHANNELS,
    DEFAULT_BASE_TYPE,
    DEFAULT_FREQUENCY_LEVEL,
    DEFAULT_NATURE_LAYER,
    DEFAULT_NATURE_MIX,
    DEFAULT_SLEEP_FREQUENCY,
    DEFAULT_WARMTH,
    FFT_HOP_SAMPLES,
    FFT_WINDOW_SAMPLES,
    LIFEBOAT_DURATION_SECONDS,
    MAX_ALPHA,
    MAX_FREQUENCY_LEVEL,
    MAX_NATURE_MIX,
    MAX_WARMTH,
    MIN_ALPHA,
    MIN_FREQUENCY_LEVEL,
    MIN_NATURE_MIX,
    MIN_WARMTH,
    NatureLayer,
    PREVIEW_DURATION_SECONDS,
    SAMPLE_RATE,
    SleepFrequency,
)

TWO_PI = 2.0 * math.pi
DYNAMIC_STFT_WINDOW = 512
DYNAMIC_STFT_HOP = 256  # ~11.6 ms hop resolution at 22,050 Hz


def clamp_float(value: float, low: float, high: float) -> float:
    """Clamp a numeric value to [low, high], treating NaN/Inf safely."""
    val = float(value)
    if not math.isfinite(val):
        return low
    return max(low, min(high, val))


def warmth_to_alpha(warmth: float) -> float:
    """Map user warmth (0..100%) to spectral roll-off slope alpha (0.0..2.2)."""
    norm = clamp_float(warmth, MIN_WARMTH, MAX_WARMTH) / 100.0
    return round(MIN_ALPHA + norm * (MAX_ALPHA - MIN_ALPHA), 4)


def soft_limit(samples: np.ndarray, drive: float = 1.15) -> np.ndarray:
    """Apply smooth tanh saturation and guarantee finite float32 samples in [-1.0, 1.0]."""
    clean = np.nan_to_num(samples, nan=0.0, posinf=0.0, neginf=0.0)
    denom = float(math.tanh(drive)) if drive > 0 else 1.0
    limited = np.tanh(clean * drive) / denom
    return np.clip(limited, -0.9995, 0.9995).astype(np.float32, copy=False)


def float_to_pcm16_bytes(samples: np.ndarray) -> bytes:
    """Convert float32 audio in [-1.0, 1.0] into 16-bit little-endian mono PCM bytes."""
    clamped = np.clip(
        np.nan_to_num(samples, nan=0.0, posinf=0.0, neginf=0.0),
        -1.0,
        1.0,
    )
    pcm16 = np.round(clamped * 32767.0).astype("<i2")
    return pcm16.tobytes()


@dataclass(slots=True)
class SoundscapeParams:
    """Resolved acoustic synthesis parameters for a broadcast session."""

    seed: int = 20261213
    base_type: str = DEFAULT_BASE_TYPE
    warmth: float = DEFAULT_WARMTH
    noise_alpha: float | None = None
    nature_layer: str = DEFAULT_NATURE_LAYER
    nature_mix: float = DEFAULT_NATURE_MIX
    sleep_frequency: str = DEFAULT_SLEEP_FREQUENCY
    frequency_level: float = DEFAULT_FREQUENCY_LEVEL
    fan_fundamental_hz: float = 62.0
    ocean_cycle_seconds: float = 9.5
    carrier_hz: float = 124.0
    thunder_rate_per_min: float = 2.6

    def __post_init__(self) -> None:
        """Enforce hard safety bounds (including the 25% monaural frequency ceiling)."""
        self.seed = int(self.seed) & 0x7FFFFFFF
        if self.base_type not in {item.value for item in BaseType}:
            self.base_type = DEFAULT_BASE_TYPE
        self.warmth = clamp_float(self.warmth, MIN_WARMTH, MAX_WARMTH)
        if self.noise_alpha is None:
            self.noise_alpha = warmth_to_alpha(self.warmth)
        else:
            self.noise_alpha = clamp_float(self.noise_alpha, MIN_ALPHA, MAX_ALPHA)
        if self.nature_layer not in {item.value for item in NatureLayer}:
            self.nature_layer = DEFAULT_NATURE_LAYER
        self.nature_mix = clamp_float(self.nature_mix, MIN_NATURE_MIX, MAX_NATURE_MIX)
        if self.sleep_frequency not in {item.value for item in SleepFrequency}:
            self.sleep_frequency = DEFAULT_SLEEP_FREQUENCY
        # Mandatory hard safety cap: monaural frequencies never exceed 25.0%
        self.frequency_level = clamp_float(
            self.frequency_level, MIN_FREQUENCY_LEVEL, MAX_FREQUENCY_LEVEL
        )
        self.fan_fundamental_hz = clamp_float(self.fan_fundamental_hz, 48.0, 82.0)
        self.ocean_cycle_seconds = clamp_float(self.ocean_cycle_seconds, 7.0, 20.0)
        self.carrier_hz = clamp_float(self.carrier_hz, 95.0, 165.0)
        self.thunder_rate_per_min = clamp_float(self.thunder_rate_per_min, 0.2, 6.0)

    def to_dict(self) -> dict[str, Any]:
        """Serialize parameters to a JSON-safe dictionary."""
        return {
            "seed": self.seed,
            "base_type": self.base_type,
            "warmth": round(self.warmth, 2),
            "noise_alpha": round(float(self.noise_alpha or 0.0), 4),
            "nature_layer": self.nature_layer,
            "nature_mix": round(self.nature_mix, 2),
            "sleep_frequency": self.sleep_frequency,
            "frequency_level": round(self.frequency_level, 2),
            "fan_fundamental_hz": round(self.fan_fundamental_hz, 2),
            "ocean_cycle_seconds": round(self.ocean_cycle_seconds, 2),
            "carrier_hz": round(self.carrier_hz, 2),
            "thunder_rate_per_min": round(self.thunder_rate_per_min, 2),
        }


class _ColaColoredNoiseStream:
    """50% sine-windowed Constant Overlap-Add (COLA) spectral noise generator."""

    def __init__(
        self,
        rng: np.random.Generator,
        alpha: float,
        *,
        low_cut_hz: float = 28.0,
        high_cut_hz: float = 9800.0,
    ) -> None:
        self._rng = rng
        self._win = np.sin(
            np.pi * (np.arange(FFT_WINDOW_SAMPLES, dtype=np.float64) + 0.5) / FFT_WINDOW_SAMPLES
        )
        self._freqs = np.fft.rfftfreq(FFT_WINDOW_SAMPLES, d=1.0 / SAMPLE_RATE)
        self._low_cut_hz = low_cut_hz
        self._high_cut_hz = high_cut_hz
        self._filter = np.ones_like(self._freqs)
        self.set_alpha(alpha)

        self._prev_white = self._rng.standard_normal(FFT_HOP_SAMPLES)
        self._ola_tail = np.zeros(FFT_HOP_SAMPLES, dtype=np.float64)
        self._fifo = np.empty(0, dtype=np.float32)
        # Prime one hop so output begins at full steady-state power with zero startup transient
        _ = self._produce_hop()

    def set_alpha(self, alpha: float) -> None:
        """Update the 1/f^(alpha/2) spectral slope smoothly."""
        clamped_alpha = clamp_float(alpha, MIN_ALPHA, MAX_ALPHA)
        freqs = self._freqs
        safe_f = np.maximum(freqs, 20.0)
        mag = (safe_f / 180.0) ** (-0.5 * clamped_alpha)

        # Gentle sub-bass roll-off to protect compact smart-speaker drivers
        hp = 1.0 - np.exp(-((freqs / max(10.0, self._low_cut_hz)) ** 2))
        hp[0] = 0.0
        lp = 1.0 / (1.0 + (freqs / max(400.0, self._high_cut_hz)) ** 4)
        shaped = mag * hp * lp

        # Normalize expected RMS energy across alpha values so warmth tweaks stay level-matched
        power = float(np.sqrt(np.mean(shaped[1:] ** 2))) or 1.0
        self._filter = shaped / power

    def _produce_hop(self) -> np.ndarray:
        new_white = self._rng.standard_normal(FFT_HOP_SAMPLES)
        frame_in = np.concatenate((self._prev_white, new_white))
        self._prev_white = new_white

        spectrum = np.fft.rfft(frame_in * self._win)
        filtered = np.fft.irfft(spectrum * self._filter, n=FFT_WINDOW_SAMPLES) * self._win

        out_hop = self._ola_tail + filtered[:FFT_HOP_SAMPLES]
        self._ola_tail = filtered[FFT_HOP_SAMPLES:].copy()
        return (out_hop * 0.22).astype(np.float32)

    def read(self, num_samples: int) -> np.ndarray:
        """Read an exact number of seamless float32 samples."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)
        chunks: list[np.ndarray] = []
        needed = num_samples
        if self._fifo.size > 0:
            take = min(needed, self._fifo.size)
            chunks.append(self._fifo[:take])
            self._fifo = self._fifo[take:]
            needed -= take

        while needed > 0:
            hop = self._produce_hop()
            if hop.size <= needed:
                chunks.append(hop)
                needed -= hop.size
            else:
                chunks.append(hop[:needed])
                self._fifo = hop[needed:]
                needed = 0

        if len(chunks) == 1:
            return chunks[0].copy()
        return np.concatenate(chunks)


class _DynamicSpectralShaper:
    """Vectorized batched 50% COLA time-varying STFT shaper (~11.6 ms hop resolution).

    Enables sweeping resonant wind formants, breaking surf foam sweeps, and rolling
    thunder echoes with zero per-sample Python loops and zero chunk-boundary clicks.
    """

    def __init__(
        self,
        rng: np.random.Generator,
        *,
        win_samples: int = DYNAMIC_STFT_WINDOW,
    ) -> None:
        self._rng = rng
        self._win_len = int(win_samples)
        self._hop_len = self._win_len // 2
        self._win = np.sin(
            np.pi * (np.arange(self._win_len, dtype=np.float64) + 0.5) / self._win_len
        )
        self._freqs = np.fft.rfftfreq(self._win_len, d=1.0 / SAMPLE_RATE)
        self._prev_white = self._rng.standard_normal(self._hop_len)
        self._ola_tail = np.zeros(self._hop_len, dtype=np.float64)
        self._fifo = np.empty(0, dtype=np.float32)
        self._primed = False

    @property
    def hop_len(self) -> int:
        """Return hop length in samples."""
        return self._hop_len

    @property
    def freqs(self) -> np.ndarray:
        """Return rfft bin center frequencies in Hz."""
        return self._freqs

    def _produce_hops(
        self,
        n_hops: int,
        response_fn: Callable[[int, np.ndarray], np.ndarray],
    ) -> np.ndarray:
        if n_hops <= 0:
            return np.empty(0, dtype=np.float32)

        white_hops = self._rng.standard_normal((n_hops, self._hop_len))
        if n_hops == 1:
            prev_col = self._prev_white[None, :]
        else:
            prev_col = np.vstack((self._prev_white[None, :], white_hops[:-1]))
        frames_in = np.concatenate((prev_col, white_hops), axis=1)
        self._prev_white = white_hops[-1].copy()

        transfer = response_fn(n_hops, self._freqs)
        spectrum = np.fft.rfft(frames_in * self._win[None, :], axis=1)
        filtered = (
            np.fft.irfft(spectrum * transfer, n=self._win_len, axis=1)
            * self._win[None, :]
        )

        heads = filtered[:, : self._hop_len]
        tails = filtered[:, self._hop_len :]
        if n_hops == 1:
            prev_tails = self._ola_tail[None, :]
        else:
            prev_tails = np.vstack((self._ola_tail[None, :], tails[:-1]))
        out = (prev_tails + heads).reshape(-1)
        self._ola_tail = tails[-1].copy()
        return out.astype(np.float32)

    def render(
        self,
        num_samples: int,
        response_fn: Callable[[int, np.ndarray], np.ndarray],
    ) -> np.ndarray:
        """Render `num_samples` using a hop-batched `(n_hops, n_bins)` magnitude builder."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)

        if not self._primed:
            self._primed = True
            _ = self._produce_hops(1, response_fn)

        chunks: list[np.ndarray] = []
        needed = num_samples
        if self._fifo.size > 0:
            take = min(needed, self._fifo.size)
            chunks.append(self._fifo[:take])
            self._fifo = self._fifo[take:]
            needed -= take

        if needed > 0:
            n_hops = (needed + self._hop_len - 1) // self._hop_len
            produced = self._produce_hops(n_hops, response_fn)
            chunks.append(produced[:needed])
            if produced.size > needed:
                self._fifo = produced[needed:]

        if len(chunks) == 1:
            return chunks[0].copy()
        return np.concatenate(chunks)


class _StatefulRainDropletStream:
    """Stateful Poisson multi-scale water-droplet pitter-patter synthesizer.

    Synthesizes three physical raindrop classes (soft leaf/pane patters, Minnaert
    water-on-water bubble plinks, and fine eaves splatter) with smooth raised-cosine
    attacks and a persistent overlap tail so zero droplets click or clip across
    arbitrary chunk boundaries.
    """

    _MAX_DROP_SAMPLES = int(0.056 * SAMPLE_RATE)  # ~56 ms max ring-out

    def __init__(self, rng: np.random.Generator) -> None:
        self._rng = rng
        self._tail = np.zeros(self._MAX_DROP_SAMPLES, dtype=np.float64)
        self._shower_p1 = float(self._rng.uniform(0.0, TWO_PI))
        self._shower_p2 = float(self._rng.uniform(0.0, TWO_PI))

    def read(self, num_samples: int) -> tuple[np.ndarray, np.ndarray]:
        """Return `(droplets, shower_intensity_curve)` of length `num_samples`."""
        if num_samples <= 0:
            empty = np.zeros(0, dtype=np.float32)
            return empty, empty

        dt = 1.0 / SAMPLE_RATE
        idx = np.arange(num_samples, dtype=np.float64)
        p1 = self._shower_p1 + (idx + 1.0) * (TWO_PI * 0.067 * dt)
        p2 = self._shower_p2 + (idx + 1.0) * (TWO_PI * 0.113 * dt)
        self._shower_p1 = float(p1[-1] % TWO_PI)
        self._shower_p2 = float(p2[-1] % TWO_PI)

        # Natural shower breathing (0.68 .. 1.32)
        shower_env = 0.94 + 0.22 * np.sin(p1) + 0.14 * np.sin(p2)
        mean_intensity = float(np.mean(shower_env))

        buf_len = num_samples + self._MAX_DROP_SAMPLES
        buf = np.zeros(buf_len, dtype=np.float64)
        take_tail = min(buf_len, self._tail.size)
        buf[:take_tail] = self._tail[:take_tail]

        chunk_sec = num_samples / SAMPLE_RATE

        # Class 1: Close & mid leaf / windowpane patters (480..1550 Hz damped tap + water burst)
        n_patters = int(self._rng.poisson(max(0.1, 34.0 * mean_intensity * chunk_sec)))
        if n_patters > 0:
            starts = self._rng.integers(0, num_samples, size=n_patters)
            freqs = self._rng.uniform(480.0, 1550.0, size=n_patters)
            decays = self._rng.uniform(0.011, 0.026, size=n_patters)
            # Distance power-law so occasional nearby drops stand out gently above softer mid-field patters
            amps = (self._rng.uniform(0.18, 1.0, size=n_patters) ** 1.9) * 0.23
            d_len = min(self._MAX_DROP_SAMPLES, int(0.046 * SAMPLE_RATE))
            t = np.arange(d_len, dtype=np.float64) * dt
            # Smooth 1.8 ms raised-cosine onset avoids harsh digital dirac clicks
            att_n = max(6, int(0.0018 * SAMPLE_RATE))
            attack = np.ones(d_len, dtype=np.float64)
            attack[:att_n] = 0.5 - 0.5 * np.cos(
                np.pi * np.arange(att_n, dtype=np.float64) / att_n
            )
            noise_bank = self._rng.standard_normal((n_patters, d_len))
            for k in range(n_patters):
                s = int(starts[k])
                f0 = float(freqs[k])
                tau = float(decays[k])
                # Slight downward surface-impact pitch settle + brief water splash body
                phase = TWO_PI * f0 * (t - 0.14 * tau * (1.0 - np.exp(-t / (0.4 * tau))))
                env = attack * np.exp(-t / tau)
                splash_env = attack * np.exp(-t / (0.35 * tau))
                # Simple 2-tap difference shapes splash noise away from DC rumble
                raw_n = noise_bank[k]
                band_n = raw_n - 0.65 * np.concatenate(([0.0], raw_n[:-1]))
                wave = (0.64 * np.sin(phase) * env + 0.36 * band_n * splash_env) * float(
                    amps[k]
                )
                buf[s : s + d_len] += wave

        # Class 2: Water-on-water Minnaert bubble pitter plinks (1350..3700 Hz subtle upward chirp)
        n_plinks = int(self._rng.poisson(max(0.1, 38.0 * mean_intensity * chunk_sec)))
        if n_plinks > 0:
            starts = self._rng.integers(0, num_samples, size=n_plinks)
            freqs = self._rng.uniform(1350.0, 3700.0, size=n_plinks)
            decays = self._rng.uniform(0.0055, 0.015, size=n_plinks)
            amps = (self._rng.uniform(0.16, 1.0, size=n_plinks) ** 2.05) * 0.185
            d_len = min(self._MAX_DROP_SAMPLES, int(0.028 * SAMPLE_RATE))
            t = np.arange(d_len, dtype=np.float64) * dt
            att_n = max(4, int(0.0012 * SAMPLE_RATE))
            attack = np.ones(d_len, dtype=np.float64)
            attack[:att_n] = 0.5 - 0.5 * np.cos(
                np.pi * np.arange(att_n, dtype=np.float64) / att_n
            )
            noise_bank = self._rng.standard_normal((n_plinks, d_len))
            for k in range(n_plinks):
                s = int(starts[k])
                f0 = float(freqs[k])
                tau = float(decays[k])
                # Minnaert bubble acoustic signature: brief upward frequency glide (f0 -> 1.24 * f0)
                chirp_phase = TWO_PI * f0 * (t + 0.24 * (t**2) / max(0.006, 2.5 * tau))
                env = attack * np.exp(-t / tau)
                raw_n = noise_bank[k]
                hi_n = raw_n - 0.82 * np.concatenate(([0.0], raw_n[:-1]))
                wave = (
                    0.72 * np.sin(chirp_phase) + 0.28 * hi_n * np.exp(-t / (0.5 * tau))
                ) * env * float(amps[k])
                buf[s : s + d_len] += wave

        # Class 3: Fine foliage / eaves micro-splatter (2600..5800 Hz crisp short water patters)
        n_fine = int(self._rng.poisson(max(0.1, 44.0 * mean_intensity * chunk_sec)))
        if n_fine > 0:
            starts = self._rng.integers(0, num_samples, size=n_fine)
            amps = (self._rng.uniform(0.2, 1.0, size=n_fine) ** 2.1) * 0.115
            d_len = min(self._MAX_DROP_SAMPLES, int(0.012 * SAMPLE_RATE))
            t = np.arange(d_len, dtype=np.float64) * dt
            att_n = max(4, int(0.0009 * SAMPLE_RATE))
            env_base = np.exp(-t / 0.0038)
            env_base[:att_n] *= 0.5 - 0.5 * np.cos(
                np.pi * np.arange(att_n, dtype=np.float64) / att_n
            )
            noise_bank = self._rng.standard_normal((n_fine, d_len))
            for k in range(n_fine):
                s = int(starts[k])
                raw_n = noise_bank[k]
                # High-shelf difference filter emphasizes crisp droplet patter (2.6..6 kHz)
                crisp = raw_n - 0.88 * np.concatenate(([0.0], raw_n[:-1]))
                buf[s : s + d_len] += crisp * env_base * float(amps[k])

        out = (buf[:num_samples] * (0.85 + 0.15 * shower_env)).astype(np.float32)
        next_tail = np.zeros(self._MAX_DROP_SAMPLES, dtype=np.float64)
        rem = buf[num_samples : num_samples + self._MAX_DROP_SAMPLES]
        next_tail[: rem.size] = rem
        self._tail = next_tail
        return out, shower_env.astype(np.float32)


class MonauralOscillator:
    """Phase-continuous monaural sleep frequency synthesizer (strictly capped <= 25%)."""

    def __init__(self, carrier_hz: float = 124.0) -> None:
        self._carrier_hz = clamp_float(carrier_hz, 95.0, 165.0)
        self._carrier_phase = 0.0
        self._fifth_phase = 0.0
        self._mod_phase = 0.0
        self._elapsed_seconds = 0.0

    @property
    def elapsed_seconds(self) -> float:
        """Return total synthesized seconds for this oscillator."""
        return self._elapsed_seconds

    def set_carrier(self, carrier_hz: float) -> None:
        """Update carrier frequency without resetting phase."""
        self._carrier_hz = clamp_float(carrier_hz, 95.0, 165.0)

    def render(
        self,
        num_samples: int,
        mode: str,
        frequency_level: float,
    ) -> np.ndarray:
        """Synthesize monaural modulation samples with hard 25% amplitude cap."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)

        capped_pct = clamp_float(frequency_level, MIN_FREQUENCY_LEVEL, MAX_FREQUENCY_LEVEL)
        gain = (capped_pct / 100.0) * 0.85
        dt = 1.0 / SAMPLE_RATE

        if mode == SleepFrequency.OFF.value or gain <= 1e-6:
            self._elapsed_seconds += num_samples * dt
            return np.zeros(num_samples, dtype=np.float32)

        idx = np.arange(num_samples, dtype=np.float64)
        t_local = self._elapsed_seconds + idx * dt

        # Carrier + gentle fifth harmonic warmth
        c_step = TWO_PI * self._carrier_hz * dt
        c_phases = self._carrier_phase + (idx + 1.0) * c_step
        self._carrier_phase = float(c_phases[-1] % TWO_PI)

        f_step = TWO_PI * (self._carrier_hz * 1.498) * dt
        f_phases = self._fifth_phase + (idx + 1.0) * f_step
        self._fifth_phase = float(f_phases[-1] % TWO_PI)

        carrier = 0.84 * np.sin(c_phases) + 0.16 * np.sin(f_phases)

        if mode == SleepFrequency.WARM_DRONE.value:
            self._elapsed_seconds += num_samples * dt
            return (carrier * gain * 0.65).astype(np.float32)

        if mode == SleepFrequency.THETA.value:
            beat_hz = np.full(num_samples, 5.5, dtype=np.float64)
            ramp_env = np.ones(num_samples, dtype=np.float64)
        elif mode == SleepFrequency.DELTA.value:
            beat_hz = np.full(num_samples, 2.5, dtype=np.float64)
            ramp_env = np.ones(num_samples, dtype=np.float64)
        elif mode == SleepFrequency.AUTO_FADE_RAMP.value:
            # 0..15 min: Theta (5.5 Hz); 15..35 min: glide to Delta (2.5 Hz); 35..45 min: cosine fade to Off
            total = AUTO_FADE_RAMP_TOTAL_SECONDS
            t1 = 15.0 * 60.0
            t2 = 35.0 * 60.0
            glide = np.clip((t_local - t1) / (t2 - t1), 0.0, 1.0)
            beat_hz = 5.5 - 3.0 * (0.5 - 0.5 * np.cos(np.pi * glide))

            fade_prog = np.clip((t_local - t2) / (total - t2), 0.0, 1.0)
            ramp_env = 0.5 * (1.0 + np.cos(np.pi * fade_prog))
            ramp_env = np.where(t_local >= total, 0.0, ramp_env)
        else:
            self._elapsed_seconds += num_samples * dt
            return np.zeros(num_samples, dtype=np.float32)

        mod_increments = TWO_PI * beat_hz * dt
        mod_phases = self._mod_phase + np.cumsum(mod_increments)
        self._mod_phase = float(mod_phases[-1] % TWO_PI)
        self._elapsed_seconds += num_samples * dt

        # Smooth raised-sine monaural pulse envelope (never harsh square-wave gating)
        pulse_env = 0.55 + 0.45 * np.sin(mod_phases)
        out = carrier * pulse_env * ramp_env * gain
        return out.astype(np.float32)


class AetherNoiseEngine:
    """Stateful single-producer DSP engine combining Base, Nature, and Monaural layers."""

    def __init__(
        self,
        params: SoundscapeParams,
        *,
        include_monaural: bool = True,
        preview_thunder_at_seconds: float | None = None,
    ) -> None:
        self._params = SoundscapeParams(**params.to_dict())
        self._include_monaural = include_monaural
        self._rng = np.random.default_rng(self._params.seed)

        self._primary_noise = _ColaColoredNoiseStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1))),
            float(self._params.noise_alpha or warmth_to_alpha(self._params.warmth)),
        )
        self._fan_turbulence = _ColaColoredNoiseStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1))),
            1.38,
            low_cut_hz=35.0,
            high_cut_hz=4600.0,
        )

        # Dedicated dynamic spectral shapers and stateful droplet engines for distinct Nature DSP
        self._ocean_shaper = _DynamicSpectralShaper(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1)))
        )
        self._wind_shaper = _DynamicSpectralShaper(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1)))
        )
        self._rain_canopy = _ColaColoredNoiseStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1))),
            0.95,
            low_cut_hz=320.0,
            high_cut_hz=4800.0,
        )
        self._rain_droplets = _StatefulRainDropletStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1)))
        )
        self._thunder_shaper = _DynamicSpectralShaper(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1)))
        )
        self._thunder_rng = np.random.default_rng(
            int(self._rng.integers(1, 2**31 - 1))
        )

        # Continuous phase states for click-free chunk boundaries
        self._fan_phase = float(self._rng.uniform(0.0, TWO_PI))
        self._fan_flutter_phase = float(self._rng.uniform(0.0, TWO_PI))
        self._ocean_p1 = float(self._rng.uniform(0.0, TWO_PI))
        self._ocean_p2 = float(self._rng.uniform(0.0, TWO_PI))
        self._ocean_p3 = float(self._rng.uniform(0.0, TWO_PI))
        self._wind_p1 = float(self._rng.uniform(0.0, TWO_PI))
        self._wind_p2 = float(self._rng.uniform(0.0, TWO_PI))
        self._wind_p3 = float(self._rng.uniform(0.0, TWO_PI))

        # Stateful multi-band rolling thunder envelope (audible on compact & full-range speakers)
        self._thunder_cooldown_hops = (
            max(0, int(round(preview_thunder_at_seconds * SAMPLE_RATE / DYNAMIC_STFT_HOP)))
            if preview_thunder_at_seconds is not None
            else 0
        )
        self._thunder_force_next = preview_thunder_at_seconds is not None
        self._thunder_active_hop = 0
        self._thunder_total_hops = 0
        self._thunder_peak_gain = 0.0
        self._thunder_echo_freq = 2.1

        self._monaural = MonauralOscillator(self._params.carrier_hz)

    @property
    def params(self) -> SoundscapeParams:
        """Return a copy of the active soundscape parameters."""
        return SoundscapeParams(**self._params.to_dict())

    def update_params(self, params: SoundscapeParams) -> None:
        """Hot-update live mixer parameters without resetting phase or causing clicks."""
        updated = SoundscapeParams(**params.to_dict())
        self._params = updated
        self._primary_noise.set_alpha(
            float(updated.noise_alpha or warmth_to_alpha(updated.warmth))
        )
        self._monaural.set_carrier(updated.carrier_hz)

    def _render_box_fan(self, num_samples: int) -> np.ndarray:
        dt = 1.0 / SAMPLE_RATE
        idx = np.arange(num_samples, dtype=np.float64)

        flutter_step = TWO_PI * 0.16 * dt
        flutter_phases = self._fan_flutter_phase + (idx + 1.0) * flutter_step
        self._fan_flutter_phase = float(flutter_phases[-1] % TWO_PI)
        flutter = np.sin(flutter_phases)

        inst_freq = self._params.fan_fundamental_hz + 0.22 * flutter
        fan_phases = self._fan_phase + np.cumsum(TWO_PI * inst_freq * dt)
        self._fan_phase = float(fan_phases[-1] % TWO_PI)

        # Warm blade-pass motor harmonics without harsh high overtones
        tonal = (
            0.62 * np.sin(fan_phases)
            + 0.26 * np.sin(2.0 * fan_phases + 0.4)
            + 0.12 * np.sin(3.0 * fan_phases + 1.1)
        ) * (0.96 + 0.04 * flutter)

        airflow = self._fan_turbulence.read(num_samples)
        return (airflow * 0.86 + tonal * 0.075).astype(np.float32)

    def _render_base_layer(self, num_samples: int) -> np.ndarray:
        btype = self._params.base_type
        if btype == BaseType.COLORED_NOISE.value:
            return self._primary_noise.read(num_samples)
        if btype == BaseType.BOX_FAN.value:
            return self._render_box_fan(num_samples)
        # Equal-power blend of colored noise and box fan
        colored = self._primary_noise.read(num_samples)
        fan = self._render_box_fan(num_samples)
        return ((colored + fan) * 0.7071).astype(np.float32)

    def _build_ocean_transfer(self, n_hops: int, freqs: np.ndarray) -> np.ndarray:
        """Build asymmetric crashing ocean wave & receding foam wash spectral envelopes."""
        hop_dt = DYNAMIC_STFT_HOP / SAMPLE_RATE
        idx = np.arange(n_hops, dtype=np.float64)

        f1 = 1.0 / max(7.0, self._params.ocean_cycle_seconds)
        f2 = f1 * 0.3819660113  # Golden-ratio set swell variation
        f3 = f1 * 0.7071067812

        p2 = self._ocean_p2 + (idx + 1.0) * (TWO_PI * f2 * hop_dt)
        p3 = self._ocean_p3 + (idx + 1.0) * (TWO_PI * f3 * hop_dt)
        self._ocean_p2 = float(p2[-1] % TWO_PI)
        self._ocean_p3 = float(p3[-1] % TWO_PI)

        # Natural wave-to-wave speed & height variation so surf never sounds metronomic
        rate_mod = 1.0 + 0.16 * np.sin(p3)
        p1 = self._ocean_p1 + np.cumsum(TWO_PI * f1 * rate_mod * hop_dt)
        self._ocean_p1 = float(p1[-1] % TWO_PI)
        set_amp = 0.78 + 0.24 * (0.5 + 0.5 * np.sin(p2))

        # Skewed wave phase produces a steep breaking crest followed by a long beach recession
        skewed = p1 + 0.62 * np.sin(p1) + 0.18 * np.sin(2.0 * p1)
        wave = 0.5 + 0.5 * np.sin(skewed)
        # Derivative > 0 on the incoming/breaking front, < 0 during receding foam wash
        rising = 0.5 + 0.5 * np.cos(p1)

        crest_surge = (wave**2.7) * (0.55 + 0.45 * rising) * set_amp
        wash_tail = (wave**1.35) * set_amp
        deep_swell = (0.07 + 0.93 * (wave**1.75)) * set_amp

        # Dynamic low-pass cutoff sweeps up to ~6.2 kHz on the crash and glides down to ~310 Hz as foam recedes
        lp_cutoff = (290.0 + 3900.0 * crest_surge + 1650.0 * wash_tail)[:, None]
        f_row = freqs[None, :]

        hp = 1.0 - np.exp(-((f_row / 38.0) ** 2))
        hp[:, 0] = 0.0

        # Deep incoming ocean body (55..320 Hz)
        low_body = (
            deep_swell[:, None]
            * np.exp(-(((f_row - 130.0) / 145.0) ** 2))
            * 1.45
        )
        # Mid surf roar & curling wave hollow resonance (240..950 Hz)
        surf_roar = (
            (0.05 + 0.95 * wash_tail)[:, None]
            * np.exp(-((np.log2(np.maximum(f_row, 25.0) / 420.0) / 0.95) ** 2))
            * 1.25
        )
        # Aerated breaking spray & fizzling receding shingle wash (sweeping LP cutoff)
        spray_slope = (np.maximum(f_row, 60.0) / 380.0) ** -0.28
        spray_lp = 1.0 / (1.0 + (f_row / lp_cutoff) ** 3.2)
        foam_spray = (0.025 + 1.18 * crest_surge + 0.44 * wash_tail)[:, None] * spray_slope * spray_lp

        return (low_body + surf_roar + foam_spray) * hp * 0.21

    def _build_wind_transfer(self, n_hops: int, freqs: np.ndarray) -> np.ndarray:
        """Build sweeping dual-formant resonant wind gusts with calm breeze lulls."""
        hop_dt = DYNAMIC_STFT_HOP / SAMPLE_RATE
        idx = np.arange(n_hops, dtype=np.float64)

        # Three incommensurate gust rhythms create realistic squalls & quiet valleys every ~4-9 s
        w1 = self._wind_p1 + (idx + 1.0) * (TWO_PI * 0.089 * hop_dt)
        w2 = self._wind_p2 + (idx + 1.0) * (TWO_PI * 0.149 * hop_dt)
        w3 = self._wind_p3 + (idx + 1.0) * (TWO_PI * 0.241 * hop_dt)
        self._wind_p1 = float(w1[-1] % TWO_PI)
        self._wind_p2 = float(w2[-1] % TWO_PI)
        self._wind_p3 = float(w3[-1] % TWO_PI)

        raw_vel = (
            0.46 * (0.5 + 0.5 * np.sin(w1))
            + 0.34 * (0.5 + 0.5 * np.sin(w2))
            + 0.20 * (0.5 + 0.5 * np.sin(w3))
        )
        # Sharpen gusts so calm breeze valleys drop low while gusts surge Expressively
        vel = np.clip(raw_vel**1.65, 0.0, 1.0)

        f_row = np.maximum(freqs[None, :], 20.0)
        hp = 1.0 - np.exp(-((freqs[None, :] / 45.0) ** 2))
        hp[:, 0] = 0.0

        # 1. Primary sweeping wind howl formant (180 Hz calm breeze -> 940 Hz strong gust, sharpening Q)
        f_howl = (180.0 + 760.0 * (vel**1.12))[:, None]
        bw_oct_howl = (0.52 - 0.24 * vel)[:, None]
        howl_peak = np.exp(-((np.log2(f_row / f_howl) / bw_oct_howl) ** 2))
        howl_gain = (0.11 + 1.32 * (vel**1.18))[:, None]

        # 2. Secondary eaves / tree-canopy airy whistle formant (540 Hz -> 2380 Hz on strong gusts)
        f_whistle = (540.0 + 1840.0 * (vel**1.30))[:, None]
        bw_oct_whistle = (0.46 - 0.16 * vel)[:, None]
        whistle_peak = np.exp(-((np.log2(f_row / f_whistle) / bw_oct_whistle) ** 2))
        whistle_gain = (0.02 + 0.82 * (vel**1.65))[:, None]

        # 3. Warm low-frequency air-buffeting rush (65..240 Hz)
        air_rush = (
            (0.10 + 0.85 * (vel**1.1))[:, None]
            * np.exp(-(((f_row - 115.0) / 115.0) ** 2))
        )

        return (howl_peak * howl_gain + whistle_peak * whistle_gain + air_rush) * hp * 0.28

    def _build_thunder_transfer(self, n_hops: int, freqs: np.ndarray) -> np.ndarray:
        """Build multi-stage distant rolling thunder (audible 130..360 Hz cloud roll + 50..130 Hz rumble)."""
        hop_dt = DYNAMIC_STFT_HOP / SAMPLE_RATE
        env = np.zeros(n_hops, dtype=np.float64)
        pos_arr = np.zeros(n_hops, dtype=np.float64)

        per_hop_prob = 1.0 - math.exp(
            -(self._params.thunder_rate_per_min / 60.0) * hop_dt
        )

        for h in range(n_hops):
            if self._thunder_active_hop >= self._thunder_total_hops:
                self._thunder_total_hops = 0
                if self._thunder_cooldown_hops > 0:
                    self._thunder_cooldown_hops -= 1
                elif self._thunder_force_next or float(self._thunder_rng.random()) < per_hop_prob:
                    dur_sec = (
                        5.6
                        if self._thunder_force_next
                        else float(self._thunder_rng.uniform(4.8, 7.8))
                    )
                    self._thunder_total_hops = max(8, int(round(dur_sec / hop_dt)))
                    self._thunder_active_hop = 0
                    self._thunder_peak_gain = (
                        0.92
                        if self._thunder_force_next
                        else float(self._thunder_rng.uniform(0.72, 1.0))
                    )
                    self._thunder_echo_freq = float(self._thunder_rng.uniform(1.8, 2.7))
                    if self._thunder_force_next:
                        self._thunder_force_next = False
                        # Keep preview tail clear so loop crossfade seam stays thunder-free
                        self._thunder_cooldown_hops = int(round(8.0 / hop_dt))

            if self._thunder_total_hops > 0 and self._thunder_active_hop < self._thunder_total_hops:
                pos = self._thunder_active_hop / max(1, self._thunder_total_hops)
                pos_arr[h] = pos
                # Soft initial cloud roll (~18% attack) + secondary rolling echo swells + smooth decay to 0
                attack = 0.5 - 0.5 * math.cos(math.pi * min(1.0, pos / 0.18))
                tail_fade = (
                    0.5 * (1.0 + math.cos(math.pi * ((pos - 0.78) / 0.22)))
                    if pos > 0.78
                    else 1.0
                )
                decay = math.exp(-2.15 * max(0.0, pos - 0.16))
                echo_rolls = 0.64 + 0.36 * math.sin(TWO_PI * self._thunder_echo_freq * pos + 0.35)
                env[h] = attack * decay * echo_rolls * tail_fade * self._thunder_peak_gain
                self._thunder_active_hop += 1

        if not np.any(env > 1e-6):
            return np.zeros((n_hops, freqs.size), dtype=np.float64)

        f_row = freqs[None, :]
        hp = 1.0 - np.exp(-((f_row / 34.0) ** 2))
        hp[:, 0] = 0.0

        # Cloud-echo roll sweeps downward from ~340 Hz to ~105 Hz over the rumble so compact/phone speakers hear it clearly
        roll_cutoff = (340.0 - 235.0 * np.clip(pos_arr, 0.0, 1.0))[:, None]
        low_rumble = np.exp(-(((f_row - 82.0) / 62.0) ** 2)) * 1.55
        cloud_echo = (1.0 / (1.0 + (f_row / roll_cutoff) ** 3.6)) * 1.15

        return env[:, None] * (low_rumble + cloud_echo) * hp * 0.34

    def _render_distant_thunder(self, num_samples: int) -> np.ndarray:
        """Render multi-band rolling distant thunder."""
        return self._thunder_shaper.render(num_samples, self._build_thunder_transfer)

    def _render_nature_layer(self, num_samples: int) -> np.ndarray:
        layer = self._params.nature_layer
        mix_pct = self._params.nature_mix
        if layer == NatureLayer.NONE.value or mix_pct <= 1e-4:
            return np.zeros(num_samples, dtype=np.float32)

        if layer == NatureLayer.OCEAN.value:
            return self._ocean_shaper.render(num_samples, self._build_ocean_transfer)

        if layer in (NatureLayer.RAIN.value, NatureLayer.RAIN_THUNDER.value):
            droplets, shower_env = self._rain_droplets.read(num_samples)
            # Restrained soft rainfall canopy keeps pitter-patter raindrops crisp and foregrounded
            canopy = self._rain_canopy.read(num_samples) * (0.24 * shower_env)
            rain = (droplets * 0.92 + canopy).astype(np.float32)
            if layer == NatureLayer.RAIN_THUNDER.value:
                rain = rain + self._render_distant_thunder(num_samples)
            return rain

        if layer == NatureLayer.WIND.value:
            return self._wind_shaper.render(num_samples, self._build_wind_transfer)

        return np.zeros(num_samples, dtype=np.float32)

    def generate_chunk(self, num_samples: int) -> np.ndarray:
        """Synthesize `num_samples` of click-free float32 mono audio in [-1.0, 1.0]."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)

        base = self._render_base_layer(num_samples)
        has_nature = self._params.nature_layer != NatureLayer.NONE.value
        nature = (
            self._render_nature_layer(num_samples)
            if has_nature
            else np.zeros(num_samples, dtype=np.float32)
        )

        nmix = (
            clamp_float(self._params.nature_mix, MIN_NATURE_MIX, MAX_NATURE_MIX) / 100.0
            if has_nature
            else 0.0
        )
        # True 0..100% equal-power crossfade: 0% = pure Masking Bed, 50% = balanced, 100% = pure Nature
        base_gain = math.cos(nmix * math.pi * 0.5)
        nature_gain = math.sin(nmix * math.pi * 0.5)
        combined = base * base_gain + nature * nature_gain

        if self._include_monaural:
            monaural = self._monaural.render(
                num_samples,
                self._params.sleep_frequency,
                self._params.frequency_level,
            )
            combined = combined + monaural

        return soft_limit(combined)


def build_seamless_lifeboat(
    params: SoundscapeParams,
    duration_seconds: float = LIFEBOAT_DURATION_SECONDS,
) -> np.ndarray:
    """Pre-compute a seamless loop-crossfaded float32 lifeboat buffer for CPU starvation recovery."""
    loop_samples = max(SAMPLE_RATE, int(round(duration_seconds * SAMPLE_RATE)))
    xfade_samples = min(loop_samples // 4, int(round(0.5 * SAMPLE_RATE)))

    # Omit auto_fade_ramp time decay from the 4 s lifeboat bed (subscribers mix monaural cleanly)
    lifeboat_params = SoundscapeParams(**params.to_dict())
    lifeboat_params.seed = (lifeboat_params.seed ^ 0x5A5A5A5) & 0x7FFFFFFF
    synth = AetherNoiseEngine(lifeboat_params, include_monaural=False)

    raw = synth.generate_chunk(loop_samples + xfade_samples)
    body = raw[:loop_samples].astype(np.float64, copy=True)
    tail = raw[loop_samples : loop_samples + xfade_samples].astype(np.float64, copy=False)

    # Equal-power cosine/sine loop seam so body[-1] -> body[0] wraps with zero discontinuity
    theta = np.linspace(0.0, 0.5 * math.pi, xfade_samples, endpoint=False, dtype=np.float64)
    fade_in = np.sin(theta)
    fade_out = np.cos(theta)
    body[:xfade_samples] = body[:xfade_samples] * fade_in + tail * fade_out

    return soft_limit(body.astype(np.float32))


def build_finite_wav_header(
    pcm_byte_length: int,
    sample_rate: int = SAMPLE_RATE,
    channels: int = CHANNELS,
    bits_per_sample: int = BITS_PER_SAMPLE,
) -> bytes:
    """Build a standard 44-byte finite-length RIFF/WAVE PCM header for browser/WebView playback."""
    data_len = max(0, int(pcm_byte_length))
    riff_len = 36 + data_len
    byte_rate = sample_rate * channels * (bits_per_sample // 8)
    block_align = channels * (bits_per_sample // 8)
    return struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        riff_len,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        bits_per_sample,
        b"data",
        data_len,
    )


def build_preview_wav_bytes(
    params: SoundscapeParams,
    duration_seconds: float = PREVIEW_DURATION_SECONDS,
) -> bytes:
    """Synthesize a seamless loop-crossfaded 3-layer finite WAV clip for browser/Companion App preview."""
    loop_samples = max(SAMPLE_RATE * 2, int(round(duration_seconds * SAMPLE_RATE)))
    xfade_samples = min(loop_samples // 4, int(round(0.75 * SAMPLE_RATE)))

    preview_params = SoundscapeParams(**params.to_dict())
    # Guarantee an audible mid-clip distant thunder roll when auditioning Rain + Thunder in Preview Mode
    thunder_delay = (
        1.6
        if preview_params.nature_layer == NatureLayer.RAIN_THUNDER.value
        and duration_seconds >= 8.0
        else None
    )
    synth = AetherNoiseEngine(
        preview_params,
        include_monaural=True,
        preview_thunder_at_seconds=thunder_delay,
    )

    raw = synth.generate_chunk(loop_samples + xfade_samples)
    body = raw[:loop_samples].astype(np.float64, copy=True)
    tail = raw[loop_samples : loop_samples + xfade_samples].astype(np.float64, copy=False)

    theta = np.linspace(0.0, 0.5 * math.pi, xfade_samples, endpoint=False, dtype=np.float64)
    body[:xfade_samples] = body[:xfade_samples] * np.sin(theta) + tail * np.cos(theta)

    pcm_bytes = float_to_pcm16_bytes(soft_limit(body.astype(np.float32)))
    return build_finite_wav_header(len(pcm_bytes)) + pcm_bytes
