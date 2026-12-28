"""Single-producer, multi-subscriber shared audio ring buffer and 4-second lifeboat."""

from __future__ import annotations

from dataclasses import dataclass, field
import math
import secrets
import threading
import time
from typing import Any
import uuid

import numpy as np

from .const import (
    DEFAULT_FADE_IN_SECONDS,
    LIFEBOAT_ACTIVATE_THRESHOLD_SECONDS,
    LIFEBOAT_CROSSFADE_SECONDS,
    LIFEBOAT_DURATION_SECONDS,
    LIFEBOAT_RECOVER_THRESHOLD_SECONDS,
    MAX_FADE_IN_SECONDS,
    MIN_FADE_IN_SECONDS,
    RING_BUFFER_CAPACITY_SECONDS,
    RING_BUFFER_TARGET_SECONDS,
    SAMPLE_RATE,
)
from .engine import (
    AetherNoiseEngine,
    MonauralOscillator,
    SoundscapeParams,
    build_seamless_lifeboat,
    clamp_float,
    float_to_pcm16_bytes,
    soft_limit,
)

PRODUCER_CHUNK_SAMPLES = SAMPLE_RATE // 2  # 0.5 s hops (11,025 samples)
INITIAL_PRIME_SECONDS = 6.5


@dataclass
class SubscriberCursor:
    """Independent per-speaker read cursor, monaural oscillator, and fade envelopes."""

    subscriber_id: str
    entity_id: str
    stream_token: str
    read_pos: int
    fade_in_total_samples: int
    monaural: MonauralOscillator
    created_monotonic: float = field(default_factory=time.monotonic)
    fade_in_progress_samples: int = 0
    fade_out_total_samples: int | None = None
    fade_out_progress_samples: int = 0
    fade_out_complete: bool = False
    in_lifeboat: bool = False
    lifeboat_pos: int = 0
    stream_connected: bool = False
    active_connections: int = 0
    revoked: bool = False

    def reset_for_reconnect(self, new_read_pos: int, fade_in_seconds: float) -> str:
        """Rotate stream token and re-arm cosine fade-in for a watchdog reconnect."""
        self.stream_token = secrets.token_urlsafe(24)
        self.read_pos = new_read_pos
        self.fade_in_total_samples = max(
            1, int(round(clamp_float(fade_in_seconds, MIN_FADE_IN_SECONDS, MAX_FADE_IN_SECONDS) * SAMPLE_RATE))
        )
        self.fade_in_progress_samples = 0
        self.fade_out_total_samples = None
        self.fade_out_progress_samples = 0
        self.fade_out_complete = False
        self.active_connections = 0
        self.stream_connected = False
        self.revoked = False
        return self.stream_token

    def start_fade_out(self, duration_seconds: float) -> None:
        """Begin a smooth cosine S-curve fade-out on this subscriber's stream."""
        total = max(1, int(round(max(0.05, float(duration_seconds)) * SAMPLE_RATE)))
        self.fade_out_total_samples = total
        self.fade_out_progress_samples = 0
        if duration_seconds <= 0.0:
            self.fade_out_complete = True


class SharedBroadcastManager:
    """Dormant-until-needed single-producer DSP broadcaster with multi-room fan-out."""

    def __init__(
        self,
        *,
        target_buffer_seconds: float = RING_BUFFER_TARGET_SECONDS,
        capacity_seconds: float = RING_BUFFER_CAPACITY_SECONDS,
        lifeboat_activate_seconds: float = LIFEBOAT_ACTIVATE_THRESHOLD_SECONDS,
        lifeboat_recover_seconds: float = LIFEBOAT_RECOVER_THRESHOLD_SECONDS,
    ) -> None:
        self._target_samples = max(
            SAMPLE_RATE * 6, int(round(target_buffer_seconds * SAMPLE_RATE))
        )
        self._capacity_samples = max(
            self._target_samples + SAMPLE_RATE * 4,
            int(round(capacity_seconds * SAMPLE_RATE)),
        )
        self._lifeboat_activate_samples = max(
            SAMPLE_RATE, int(round(lifeboat_activate_seconds * SAMPLE_RATE))
        )
        self._lifeboat_recover_samples = max(
            self._lifeboat_activate_samples + SAMPLE_RATE,
            int(round(lifeboat_recover_seconds * SAMPLE_RATE)),
        )
        self._crossfade_samples = max(
            64, int(round(LIFEBOAT_CROSSFADE_SECONDS * SAMPLE_RATE))
        )

        self._cond = threading.Condition()
        self._wake_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._producer_paused = False

        self._worker_thread: threading.Thread | None = None
        self._engine: AetherNoiseEngine | None = None
        self._pending_engine_params: SoundscapeParams | None = None
        self._param_generation: int = 0
        self._params = SoundscapeParams()
        self._ring: np.ndarray | None = None
        self._lifeboat: np.ndarray | None = None
        self._write_pos: int = 0
        self._lifeboat_active: bool = False
        self._is_broadcasting: bool = False

        self._subscribers: dict[str, SubscriberCursor] = {}
        self._entity_to_sub_id: dict[str, str] = {}

    @property
    def is_broadcasting(self) -> bool:
        """Return True while the DSP worker thread and shared ring buffer are awake."""
        with self._cond:
            return self._is_broadcasting

    @property
    def lifeboat_active(self) -> bool:
        """Return True when starvation below 5 s has activated the 4 s lifeboat loop."""
        with self._cond:
            return self._lifeboat_active

    @property
    def subscriber_count(self) -> int:
        """Return the number of active subscribed speakers."""
        with self._cond:
            return len(self._subscribers)

    @property
    def buffer_seconds(self) -> float:
        """Return minimum unread pre-buffer seconds available across active subscribers."""
        with self._cond:
            if not self._is_broadcasting or self._ring is None:
                return 0.0
            return round(self._min_buffered_samples_locked() / SAMPLE_RATE, 2)

    @property
    def effective_params(self) -> SoundscapeParams:
        """Return a copy of the current soundscape synthesis parameters."""
        with self._cond:
            return SoundscapeParams(**self._params.to_dict())

    def _min_buffered_samples_locked(self) -> int:
        if not self._subscribers:
            return min(self._write_pos, self._capacity_samples)
        min_read = min(sub.read_pos for sub in self._subscribers.values())
        return max(0, self._write_pos - min_read)

    def _write_samples_locked(self, samples: np.ndarray) -> None:
        if self._ring is None or samples.size == 0:
            return
        n = int(samples.size)
        cap = self._capacity_samples
        start = self._write_pos % cap
        end = start + n
        if end <= cap:
            self._ring[start:end] = samples
        else:
            first = cap - start
            self._ring[start:cap] = samples[:first]
            self._ring[0 : n - first] = samples[first:]
        self._write_pos += n

    def _read_ring_slice_locked(self, start_pos: int, count: int) -> np.ndarray:
        if self._ring is None or count <= 0:
            return np.zeros(max(0, count), dtype=np.float32)
        cap = self._capacity_samples
        start = start_pos % cap
        end = start + count
        if end <= cap:
            return self._ring[start:end].copy()
        first = cap - start
        return np.concatenate((self._ring[start:cap], self._ring[0 : count - first]))

    def _read_lifeboat_slice_locked(
        self, sub: SubscriberCursor, count: int
    ) -> np.ndarray:
        if self._lifeboat is None or self._lifeboat.size == 0 or count <= 0:
            return np.zeros(max(0, count), dtype=np.float32)
        lb = self._lifeboat
        lb_len = int(lb.size)
        out = np.empty(count, dtype=np.float32)
        filled = 0
        pos = sub.lifeboat_pos % lb_len
        while filled < count:
            take = min(count - filled, lb_len - pos)
            out[filled : filled + take] = lb[pos : pos + take]
            filled += take
            pos = (pos + take) % lb_len
        sub.lifeboat_pos = pos
        return out

    def _prepare_wake_buffers(
        self, params: SoundscapeParams
    ) -> tuple[SoundscapeParams, AetherNoiseEngine, np.ndarray, np.ndarray, np.ndarray]:
        """Synthesize initial 4 s lifeboat and 6.5 s prime audio outside `self._cond`."""
        wake_params = SoundscapeParams(**params.to_dict())
        engine = AetherNoiseEngine(wake_params, include_monaural=False)
        lifeboat = build_seamless_lifeboat(
            wake_params, duration_seconds=LIFEBOAT_DURATION_SECONDS
        )
        ring = np.zeros(self._capacity_samples, dtype=np.float32)
        prime_samples = min(
            self._target_samples, int(round(INITIAL_PRIME_SECONDS * SAMPLE_RATE))
        )
        initial_audio = engine.generate_chunk(prime_samples)
        return wake_params, engine, lifeboat, ring, initial_audio

    def _install_wake_buffers_locked(
        self,
        wake_params: SoundscapeParams,
        engine: AetherNoiseEngine,
        lifeboat: np.ndarray,
        ring: np.ndarray,
        initial_audio: np.ndarray,
    ) -> None:
        """Install pre-synthesized wake buffers and start the background producer thread."""
        session_stop_event = threading.Event()
        self._param_generation += 1
        self._params = wake_params
        self._pending_engine_params = None
        self._engine = engine
        self._lifeboat = lifeboat
        self._ring = ring
        self._write_pos = 0
        self._lifeboat_active = False
        self._stop_event = session_stop_event
        self._write_samples_locked(initial_audio)
        self._is_broadcasting = True
        worker = threading.Thread(
            target=self._producer_loop,
            args=(session_stop_event,),
            name="aether_noise_dsp_producer",
            daemon=True,
        )
        self._worker_thread = worker
        worker.start()

    def _sleep_locked(self) -> threading.Thread | None:
        """Signal worker thread to exit and release audio buffers (0% CPU, 0 MB RAM)."""
        self._stop_event.set()
        thread = self._worker_thread
        self._worker_thread = None
        self._is_broadcasting = False
        self._lifeboat_active = False
        self._pending_engine_params = None
        self._engine = None
        self._ring = None
        self._lifeboat = None
        self._write_pos = 0
        self._cond.notify_all()
        return thread

    def _producer_loop(self, stop_event: threading.Event) -> None:
        """Background single-producer thread keeping 20-24 s pre-buffered ahead of readers."""
        current_worker = threading.current_thread()
        while not stop_event.is_set():
            with self._cond:
                if (
                    stop_event.is_set()
                    or not self._is_broadcasting
                    or self._worker_thread is not current_worker
                ):
                    return
                engine = self._engine
                pending_params = self._pending_engine_params
                self._pending_engine_params = None

            if engine is None:
                return
            if pending_params is not None:
                engine.update_params(pending_params)

            with self._cond:
                if (
                    stop_event.is_set()
                    or not self._is_broadcasting
                    or self._worker_thread is not current_worker
                ):
                    return
                buffered = self._min_buffered_samples_locked()
                if self._producer_paused or buffered >= self._target_samples:
                    if (
                        self._lifeboat_active
                        and buffered >= self._lifeboat_recover_samples
                    ):
                        self._lifeboat_active = False
                    self._cond.wait(timeout=0.15)
                    continue

            # Perform all numpy FFT/synthesis math outside the lock
            chunk = engine.generate_chunk(PRODUCER_CHUNK_SAMPLES)

            with self._cond:
                if (
                    stop_event.is_set()
                    or not self._is_broadcasting
                    or self._worker_thread is not current_worker
                ):
                    return
                # Guard against overtaking the slowest subscriber's unread ring window
                if self._subscribers:
                    slowest = min(s.read_pos for s in self._subscribers.values())
                    max_writable = (slowest + self._capacity_samples - SAMPLE_RATE) - self._write_pos
                    if max_writable <= 0:
                        self._cond.wait(timeout=0.1)
                        continue
                    if chunk.size > max_writable:
                        chunk = chunk[:max_writable]

                self._write_samples_locked(chunk)
                if (
                    self._lifeboat_active
                    and self._min_buffered_samples_locked()
                    >= self._lifeboat_recover_samples
                ):
                    self._lifeboat_active = False
                self._cond.notify_all()

    def update_params(self, params: SoundscapeParams) -> None:
        """Live-update synthesis parameters on the active engine and rebuild lifeboat."""
        new_params = SoundscapeParams(**params.to_dict())
        with self._cond:
            self._param_generation += 1
            gen = self._param_generation
            self._params = new_params
            active = self._is_broadcasting
            if active:
                self._pending_engine_params = new_params
            for sub in self._subscribers.values():
                sub.monaural.set_carrier(new_params.carrier_hz)
            self._cond.notify_all()

        if active:
            new_lifeboat = build_seamless_lifeboat(
                new_params, duration_seconds=LIFEBOAT_DURATION_SECONDS
            )
            with self._cond:
                if self._is_broadcasting and self._param_generation == gen:
                    self._lifeboat = new_lifeboat

    def set_producer_paused(self, paused: bool) -> None:
        """Pause or resume background generation (used to test CPU starvation lifeboat)."""
        with self._cond:
            self._producer_paused = bool(paused)
            self._cond.notify_all()

    def _choose_join_read_pos_locked(self) -> int:
        """Place a new subscriber cursor so initial burst + pre-buffer exist without affecting peers."""
        oldest_valid = max(0, self._write_pos - self._capacity_samples + SAMPLE_RATE)
        if self._subscribers:
            # Align near existing subscribers so all speakers share the full 20-24 s pre-buffer
            peer_pos = max(s.read_pos for s in self._subscribers.values())
            return max(oldest_valid, peer_pos)
        desired_back = min(self._write_pos, self._target_samples)
        return max(oldest_valid, self._write_pos - desired_back)

    def subscribe_speaker(
        self,
        entity_id: str,
        params: SoundscapeParams,
        *,
        fade_in_seconds: float = DEFAULT_FADE_IN_SECONDS,
    ) -> SubscriberCursor:
        """Subscribe or refresh a speaker on the shared broadcast station."""
        fade_samples = max(
            1,
            int(
                round(
                    clamp_float(
                        fade_in_seconds, MIN_FADE_IN_SECONDS, MAX_FADE_IN_SECONDS
                    )
                    * SAMPLE_RATE
                )
            ),
        )
        rebuild_params: SoundscapeParams | None = None
        rebuild_gen: int | None = None

        with self._wake_lock:
            with self._cond:
                need_wake = not self._is_broadcasting

            prepared = self._prepare_wake_buffers(params) if need_wake else None

            with self._cond:
                if not self._is_broadcasting:
                    if prepared is None:
                        prepared = self._prepare_wake_buffers(params)
                    self._install_wake_buffers_locked(*prepared)
                else:
                    next_params = SoundscapeParams(**params.to_dict())
                    if next_params.to_dict() != self._params.to_dict():
                        self._param_generation += 1
                        rebuild_gen = self._param_generation
                        rebuild_params = next_params
                        self._params = next_params
                        self._pending_engine_params = next_params
                        for sub in self._subscribers.values():
                            sub.monaural.set_carrier(next_params.carrier_hz)

                existing_id = self._entity_to_sub_id.get(entity_id)
                if existing_id and existing_id in self._subscribers:
                    existing = self._subscribers[existing_id]
                    existing.fade_out_total_samples = None
                    existing.fade_out_progress_samples = 0
                    existing.fade_out_complete = False
                    self._cond.notify_all()
                    cursor = existing
                else:
                    sub_id = uuid.uuid4().hex
                    token = secrets.token_urlsafe(24)
                    read_pos = self._choose_join_read_pos_locked()
                    cursor = SubscriberCursor(
                        subscriber_id=sub_id,
                        entity_id=entity_id,
                        stream_token=token,
                        read_pos=read_pos,
                        fade_in_total_samples=fade_samples,
                        monaural=MonauralOscillator(self._params.carrier_hz),
                    )
                    self._subscribers[sub_id] = cursor
                    self._entity_to_sub_id[entity_id] = sub_id
                    self._cond.notify_all()

        if rebuild_params is not None and rebuild_gen is not None:
            new_lifeboat = build_seamless_lifeboat(
                rebuild_params, duration_seconds=LIFEBOAT_DURATION_SECONDS
            )
            with self._cond:
                if self._is_broadcasting and self._param_generation == rebuild_gen:
                    self._lifeboat = new_lifeboat

        return cursor

    def rotate_reconnect_token(
        self, entity_id: str, *, fade_in_seconds: float = DEFAULT_FADE_IN_SECONDS
    ) -> SubscriberCursor | None:
        """Rotate stream token and reset read cursor/fade-in for silent Cast recovery."""
        with self._cond:
            sub_id = self._entity_to_sub_id.get(entity_id)
            if not sub_id or sub_id not in self._subscribers:
                return None
            cursor = self._subscribers[sub_id]
            new_pos = self._choose_join_read_pos_locked()
            cursor.reset_for_reconnect(new_pos, fade_in_seconds)
            self._cond.notify_all()
            return cursor

    def begin_fade_out(self, entity_id: str, fade_out_seconds: float) -> bool:
        """Trigger a smooth cosine fade-out on a subscribed speaker's stream."""
        with self._cond:
            sub_id = self._entity_to_sub_id.get(entity_id)
            if not sub_id or sub_id not in self._subscribers:
                return False
            self._subscribers[sub_id].start_fade_out(fade_out_seconds)
            return True

    def unsubscribe_speaker(self, entity_id: str) -> None:
        """Revoke token, remove subscriber, and auto-sleep DSP engine if last speaker left."""
        thread_to_join: threading.Thread | None = None
        with self._wake_lock:
            with self._cond:
                sub_id = self._entity_to_sub_id.pop(entity_id, None)
                if sub_id:
                    sub = self._subscribers.pop(sub_id, None)
                    if sub is not None:
                        sub.revoked = True
                if not self._subscribers and self._is_broadcasting:
                    thread_to_join = self._sleep_locked()

        if (
            thread_to_join is not None
            and thread_to_join.is_alive()
            and thread_to_join is not threading.current_thread()
        ):
            thread_to_join.join(timeout=2.0)

    def shutdown(self) -> None:
        """Stop all subscribers, terminate DSP worker thread, and free all RAM buffers."""
        thread_to_join: threading.Thread | None = None
        with self._wake_lock:
            with self._cond:
                for sub in self._subscribers.values():
                    sub.revoked = True
                    sub.fade_out_complete = True
                self._subscribers.clear()
                self._entity_to_sub_id.clear()
                thread_to_join = self._sleep_locked()

        if (
            thread_to_join is not None
            and thread_to_join.is_alive()
            and thread_to_join is not threading.current_thread()
        ):
            thread_to_join.join(timeout=2.0)

    def get_subscriber(self, subscriber_id: str) -> SubscriberCursor | None:
        """Look up an active subscriber by UUID."""
        with self._cond:
            return self._subscribers.get(subscriber_id)

    def get_subscriber_by_entity(self, entity_id: str) -> SubscriberCursor | None:
        """Look up an active subscriber by media_player entity_id."""
        with self._cond:
            sub_id = self._entity_to_sub_id.get(entity_id)
            return self._subscribers.get(sub_id) if sub_id else None

    def validate_stream_token(
        self, subscriber_id: str, token: str
    ) -> tuple[int, SubscriberCursor | None]:
        """Validate subscriber UUID and cryptographic stream token.

        Returns `(200, cursor)` on match, `(404, None)` if unknown, or `(403, None)` if token mismatch/revoked.
        """
        if not subscriber_id or not token:
            return 403, None
        with self._cond:
            cursor = self._subscribers.get(subscriber_id)
            if cursor is None:
                return 404, None
            if cursor.revoked or not secrets.compare_digest(cursor.stream_token, token):
                return 403, None
            return 200, cursor

    def acquire_stream_connection(self, subscriber_id: str, token: str) -> int:
        """Increment active HTTP reader count for a validated subscriber token."""
        with self._cond:
            cursor = self._subscribers.get(subscriber_id)
            if (
                cursor is None
                or cursor.revoked
                or not secrets.compare_digest(cursor.stream_token, token)
            ):
                return 0
            cursor.active_connections += 1
            cursor.stream_connected = True
            return cursor.active_connections

    def release_stream_connection(self, subscriber_id: str, token: str) -> int:
        """Decrement active HTTP reader count and return remaining open connections for `token`."""
        with self._cond:
            cursor = self._subscribers.get(subscriber_id)
            if cursor is None:
                return 0
            if not secrets.compare_digest(cursor.stream_token, token):
                return cursor.active_connections
            cursor.active_connections = max(0, cursor.active_connections - 1)
            cursor.stream_connected = cursor.active_connections > 0
            return cursor.active_connections

    def mark_stream_connected(self, subscriber_id: str, connected: bool) -> None:
        """Record whether an HTTP stream response is actively reading for a subscriber."""
        with self._cond:
            cursor = self._subscribers.get(subscriber_id)
            if cursor is not None:
                if connected:
                    cursor.active_connections = max(1, cursor.active_connections)
                    cursor.stream_connected = True
                else:
                    cursor.active_connections = 0
                    cursor.stream_connected = False

    def _apply_subscriber_envelopes(
        self,
        sub: SubscriberCursor,
        bed: np.ndarray,
        params: SoundscapeParams,
    ) -> np.ndarray:
        """Apply per-subscriber monaural sleep layer and cosine S-curve join/leave fades."""
        n = int(bed.size)
        if n == 0:
            return bed

        monaural = sub.monaural.render(
            n, params.sleep_frequency, params.frequency_level
        )
        mixed = soft_limit(bed + monaural)

        gain = np.ones(n, dtype=np.float32)

        # Cosine S-curve join fade-in: 0.5 * (1 - cos(pi * t))
        if sub.fade_in_progress_samples < sub.fade_in_total_samples:
            rem = sub.fade_in_total_samples - sub.fade_in_progress_samples
            span = min(n, rem)
            prog = (
                sub.fade_in_progress_samples
                + np.arange(1, span + 1, dtype=np.float64)
            ) / sub.fade_in_total_samples
            env_in = (0.5 - 0.5 * np.cos(math.pi * prog)).astype(np.float32)
            gain[:span] *= env_in
            sub.fade_in_progress_samples += span

        # Cosine S-curve leave fade-out: 0.5 * (1 + cos(pi * t))
        if sub.fade_out_total_samples is not None:
            total_out = sub.fade_out_total_samples
            rem_out = max(0, total_out - sub.fade_out_progress_samples)
            if rem_out == 0:
                gain[:] = 0.0
                sub.fade_out_complete = True
            else:
                span_out = min(n, rem_out)
                prog_out = (
                    sub.fade_out_progress_samples
                    + np.arange(1, span_out + 1, dtype=np.float64)
                ) / total_out
                env_out = (0.5 * (1.0 + np.cos(math.pi * prog_out))).astype(np.float32)
                gain[:span_out] *= env_out
                if span_out < n:
                    gain[span_out:] = 0.0
                sub.fade_out_progress_samples += span_out
                if sub.fade_out_progress_samples >= total_out:
                    sub.fade_out_complete = True

        return (mixed * gain).astype(np.float32, copy=False)

    def read_subscriber_samples(
        self, subscriber_id: str, num_samples: int
    ) -> np.ndarray | None:
        """Read `num_samples` of float32 audio for `subscriber_id`, crossfading lifeboat if starved."""
        if num_samples <= 0:
            return np.zeros(0, dtype=np.float32)

        with self._cond:
            sub = self._subscribers.get(subscriber_id)
            if sub is None or sub.revoked or sub.fade_out_complete or not self._is_broadcasting:
                return None

            params = SoundscapeParams(**self._params.to_dict())
            oldest_valid = max(0, self._write_pos - self._capacity_samples)
            if sub.read_pos < oldest_valid:
                sub.read_pos = oldest_valid

            avail = self._write_pos - sub.read_pos
            if avail < self._lifeboat_activate_samples:
                self._lifeboat_active = True
            elif (
                self._lifeboat_active
                and self._min_buffered_samples_locked()
                >= self._lifeboat_recover_samples
            ):
                self._lifeboat_active = False

            use_lifeboat = self._lifeboat_active or avail < num_samples

            if use_lifeboat:
                lb_audio = self._read_lifeboat_slice_locked(sub, num_samples)
                if not sub.in_lifeboat and avail > 0:
                    # Smooth equal-power crossfade from ring buffer into 4 s lifeboat loop
                    xf = min(num_samples, avail, self._crossfade_samples)
                    ring_head = self._read_ring_slice_locked(sub.read_pos, xf)
                    sub.read_pos += xf
                    theta = np.linspace(0.0, 0.5 * math.pi, xf, endpoint=False, dtype=np.float32)
                    lb_audio[:xf] = ring_head * np.cos(theta) + lb_audio[:xf] * np.sin(theta)
                sub.in_lifeboat = True
                bed = lb_audio
            else:
                ring_audio = self._read_ring_slice_locked(sub.read_pos, num_samples)
                sub.read_pos += num_samples
                if sub.in_lifeboat:
                    # Smooth equal-power crossfade from lifeboat back to recovered live ring buffer
                    xf = min(num_samples, self._crossfade_samples)
                    lb_tail = self._read_lifeboat_slice_locked(sub, xf)
                    theta = np.linspace(0.0, 0.5 * math.pi, xf, endpoint=False, dtype=np.float32)
                    ring_audio[:xf] = lb_tail * np.cos(theta) + ring_audio[:xf] * np.sin(theta)
                    sub.in_lifeboat = False
                bed = ring_audio

            self._cond.notify_all()

        return self._apply_subscriber_envelopes(sub, bed, params)

    def read_subscriber_pcm(self, subscriber_id: str, num_samples: int) -> bytes | None:
        """Read `num_samples` as 16-bit little-endian mono PCM bytes for HTTP streaming."""
        samples = self.read_subscriber_samples(subscriber_id, num_samples)
        if samples is None:
            return None
        return float_to_pcm16_bytes(samples)

    def diagnostics_snapshot(self) -> dict[str, Any]:
        """Return redacted broadcast ring-buffer health and subscriber cursor states."""
        with self._cond:
            return {
                "is_broadcasting": self._is_broadcasting,
                "buffer_seconds": (
                    round(self._min_buffered_samples_locked() / SAMPLE_RATE, 2)
                    if self._is_broadcasting
                    else 0.0
                ),
                "lifeboat_active": self._lifeboat_active,
                "capacity_seconds": round(self._capacity_samples / SAMPLE_RATE, 2),
                "target_buffer_seconds": round(self._target_samples / SAMPLE_RATE, 2),
                "write_pos_samples": self._write_pos,
                "subscriber_cursors": [
                    {
                        "subscriber_id": sub.subscriber_id[:8],
                        "entity_id": sub.entity_id,
                        "buffered_ahead_seconds": round(
                            max(0, self._write_pos - sub.read_pos) / SAMPLE_RATE, 2
                        ),
                        "in_lifeboat": sub.in_lifeboat,
                        "stream_connected": sub.stream_connected,
                        "fading_out": sub.fade_out_total_samples is not None,
                    }
                    for sub in self._subscribers.values()
                ],
            }
