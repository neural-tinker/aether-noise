"""Pure-numpy stateful procedural sleep soundscape DSP engine (22.05 kHz mono)."""

from __future__ import annotations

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
    ocean_cycle_seconds: float = 11.5
    carrier_hz: float = 124.0
    thunder_rate_per_min: float = 1.8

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
        self._nature_low_bed = _ColaColoredNoiseStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1))),
            1.75,
            low_cut_hz=24.0,
            high_cut_hz=2800.0,
        )
        self._nature_high_bed = _ColaColoredNoiseStream(
            np.random.default_rng(int(self._rng.integers(1, 2**31 - 1))),
            0.62,
            low_cut_hz=140.0,
            high_cut_hz=7800.0,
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
        self._rain_drift_phase = float(self._rng.uniform(0.0, TWO_PI))

        # Stateful low-pass & envelope states for distant rolling thunder (< 130 Hz, zero sharp cracks)
        self._thunder_lp1 = 0.0
        self._thunder_lp2 = 0.0
        self._thunder_env_remaining = 0
        self._thunder_env_total = 0
        self._thunder_peak_gain = 0.0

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

    def _render_distant_thunder(self, num_samples: int) -> np.ndarray:
        """Render rare, heavily low-passed (< 130 Hz) slow rolling thunder rumble."""
        out = np.zeros(num_samples, dtype=np.float32)
        if self._thunder_env_remaining <= 0:
            chunk_sec = num_samples / SAMPLE_RATE
            prob = 1.0 - math.exp(
                -(self._params.thunder_rate_per_min / 60.0) * chunk_sec
            )
            if float(self._thunder_rng.random()) < prob:
                dur_sec = float(self._thunder_rng.uniform(4.5, 7.5))
                self._thunder_env_total = max(1, int(dur_sec * SAMPLE_RATE))
                self._thunder_env_remaining = self._thunder_env_total
                self._thunder_peak_gain = float(self._thunder_rng.uniform(0.18, 0.30))

        if self._thunder_env_remaining <= 0:
            return out

        active_len = min(num_samples, self._thunder_env_remaining)
        start_pos = self._thunder_env_total - self._thunder_env_remaining
        pos = (start_pos + np.arange(active_len, dtype=np.float64)) / max(
            1, self._thunder_env_total
        )
        # Smooth slow attack (first 32%) and long rolling decay (remaining 68%)
        attack = np.clip(pos / 0.32, 0.0, 1.0)
        attack_env = 0.5 - 0.5 * np.cos(np.pi * attack)
        decay_env = np.exp(-2.8 * np.maximum(0.0, pos - 0.25))
        swell = 0.78 + 0.22 * np.sin(TWO_PI * 2.3 * pos)
        env = attack_env * decay_env * swell * self._thunder_peak_gain

        raw = self._thunder_rng.standard_normal(active_len)
        # Two-pole cascaded ~115 Hz low-pass filter so thunder is pure distant rumble
        pole_a = 1.0 - math.exp(-TWO_PI * 115.0 / SAMPLE_RATE)
        lp1 = self._thunder_lp1
        lp2 = self._thunder_lp2
        filtered = np.empty(active_len, dtype=np.float64)
        for i in range(active_len):
            lp1 += pole_a * (raw[i] - lp1)
            lp2 += pole_a * (lp1 - lp2)
            filtered[i] = lp2
        self._thunder_lp1 = lp1
        self._thunder_lp2 = lp2

        out[:active_len] = (filtered * env * 1.8).astype(np.float32)
        self._thunder_env_remaining -= active_len
        return out

    def _render_nature_layer(self, num_samples: int) -> np.ndarray:
        layer = self._params.nature_layer
        mix_pct = self._params.nature_mix
        if layer == NatureLayer.NONE.value or mix_pct <= 1e-4:
            return np.zeros(num_samples, dtype=np.float32)

        dt = 1.0 / SAMPLE_RATE
        idx = np.arange(num_samples, dtype=np.float64)

        if layer == NatureLayer.OCEAN.value:
            # Three irrational-ratio wave LFOs ensure surf swells never loop identically
            f1 = 1.0 / self._params.ocean_cycle_seconds
            f2 = f1 * 0.6180339887
            f3 = f1 * 1.4142135623

            p1 = self._ocean_p1 + (idx + 1.0) * (TWO_PI * f1 * dt)
            p2 = self._ocean_p2 + (idx + 1.0) * (TWO_PI * f2 * dt)
            p3 = self._ocean_p3 + (idx + 1.0) * (TWO_PI * f3 * dt)
            self._ocean_p1 = float(p1[-1] % TWO_PI)
            self._ocean_p2 = float(p2[-1] % TWO_PI)
            self._ocean_p3 = float(p3[-1] % TWO_PI)

            swell = (
                0.50 * (0.5 + 0.5 * np.sin(p1))
                + 0.32 * (0.5 + 0.5 * np.sin(p2))
                + 0.18 * (0.5 + 0.5 * np.sin(p3))
            )
            crest = swell**1.85
            low_roar = self._nature_low_bed.read(num_samples) * (0.42 + 0.58 * swell)
            foam_wash = self._nature_high_bed.read(num_samples) * (0.08 + 0.68 * crest)
            return (low_roar * 0.72 + foam_wash * 0.52).astype(np.float32)

        if layer in (NatureLayer.RAIN.value, NatureLayer.RAIN_THUNDER.value):
            p_rain = self._rain_drift_phase + (idx + 1.0) * (TWO_PI * 0.055 * dt)
            self._rain_drift_phase = float(p_rain[-1] % TWO_PI)
            intensity = 0.84 + 0.16 * np.sin(p_rain)

            wash = self._nature_high_bed.read(num_samples) * intensity
            body = self._nature_low_bed.read(num_samples) * 0.45
            rain = (wash * 0.78 + body * 0.42).astype(np.float32)
            if layer == NatureLayer.RAIN_THUNDER.value:
                rain = rain + self._render_distant_thunder(num_samples)
            return rain

        if layer == NatureLayer.WIND.value:
            w1 = self._wind_p1 + (idx + 1.0) * (TWO_PI * 0.047 * dt)
            w2 = self._wind_p2 + (idx + 1.0) * (TWO_PI * 0.079 * dt)
            self._wind_p1 = float(w1[-1] % TWO_PI)
            self._wind_p2 = float(w2[-1] % TWO_PI)

            gust_low = 0.45 + 0.55 * (0.5 + 0.5 * np.sin(w1))
            gust_mid = 0.25 + 0.75 * ((0.5 + 0.5 * np.sin(w2)) ** 1.6)
            low_air = self._nature_low_bed.read(num_samples) * gust_low
            mid_air = self._nature_high_bed.read(num_samples) * gust_mid * 0.48
            return (low_air * 0.85 + mid_air * 0.55).astype(np.float32)

        return np.zeros(num_samples, dtype=np.float32)

    def generate_chunk(self, num_samples: int) -> np.ndarray:
        """Synthesize `num_samples` of click-free float32 mono audio in [-1.0, 1.0]."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)

        base = self._render_base_layer(num_samples)
        nature = self._render_nature_layer(num_samples)

        nmix = clamp_float(self._params.nature_mix, MIN_NATURE_MIX, MAX_NATURE_MIX) / 100.0
        # Equal-power crossfade between base masking bed and nature layer
        base_gain = math.cos(nmix * math.pi * 0.42)
        nature_gain = math.sin(nmix * math.pi * 0.48)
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
    synth = AetherNoiseEngine(preview_params, include_monaural=True)

    raw = synth.generate_chunk(loop_samples + xfade_samples)
    body = raw[:loop_samples].astype(np.float64, copy=True)
    tail = raw[loop_samples : loop_samples + xfade_samples].astype(np.float64, copy=False)

    theta = np.linspace(0.0, 0.5 * math.pi, xfade_samples, endpoint=False, dtype=np.float64)
    body[:xfade_samples] = body[:xfade_samples] * np.sin(theta) + tail * np.cos(theta)

    pcm_bytes = float_to_pcm16_bytes(soft_limit(body.astype(np.float32)))
    return build_finite_wav_header(len(pcm_bytes)) + pcm_bytes
