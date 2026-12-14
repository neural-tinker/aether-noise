"""Authenticated, token-scoped real-time HTTP WAV streaming view for Aether Noise."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import struct
import time
from typing import TYPE_CHECKING

from aiohttp import hdrs, web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant

from .const import (
    BITS_PER_SAMPLE,
    BYTES_PER_SAMPLE,
    CHANNELS,
    DOMAIN,
    HTTP_CHUNK_SECONDS,
    HTTP_INITIAL_BURST_SECONDS,
    SAMPLE_RATE,
    STREAM_URL_PATTERN,
)

if TYPE_CHECKING:
    from .broadcast import SharedBroadcastManager

UNKNOWN_WAV_LENGTH = 0xFFFFFFFF


def build_streaming_wav_header(
    sample_rate: int = SAMPLE_RATE,
    channels: int = CHANNELS,
    bits_per_sample: int = BITS_PER_SAMPLE,
) -> bytes:
    """Build a 44-byte unknown-length (`0xFFFFFFFF`) RIFF/WAVE PCM header for live streaming."""
    byte_rate = sample_rate * channels * (bits_per_sample // 8)
    block_align = channels * (bits_per_sample // 8)
    return struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        UNKNOWN_WAV_LENGTH,
        b"WAVE",
        b"fmt ",
        16,
        1,  # PCM format
        channels,
        sample_rate,
        byte_rate,
        block_align,
        bits_per_sample,
        b"data",
        UNKNOWN_WAV_LENGTH,
    )


class AetherNoiseStreamView(HomeAssistantView):
    """Stream 22.05 kHz mono 16-bit WAV at strict 1.0x monotonic pacing after initial burst.

    Uses `requires_auth = True` paired with `async_sign_path` (`?authSig=...`) for bearer-less
    Cast / Sonos / ESPHome / DLNA receivers plus per-subscriber `stream_token` verification.
    """

    url = STREAM_URL_PATTERN
    name = "api:aether_noise:stream"
    requires_auth = True

    def __init__(
        self,
        *,
        burst_seconds: float = HTTP_INITIAL_BURST_SECONDS,
        chunk_seconds: float = HTTP_CHUNK_SECONDS,
        sleep_fn: Callable[[float], asyncio.Future[None]] | None = None,
    ) -> None:
        """Configure streaming burst and real-time chunk pacing intervals."""
        self._burst_samples = max(
            1, int(round(max(0.0, burst_seconds) * SAMPLE_RATE))
        )
        self._chunk_samples = max(
            256, int(round(max(0.02, chunk_seconds) * SAMPLE_RATE))
        )
        self._sleep_fn = sleep_fn or asyncio.sleep

    async def get(
        self,
        request: web.Request,
        subscriber_id: str,
        token: str,
    ) -> web.StreamResponse:
        """Stream live PCM WAV audio for a validated subscriber cursor."""
        hass: HomeAssistant = request.app[KEY_HASS]
        domain_data = hass.data.get(DOMAIN)
        if not isinstance(domain_data, dict):
            return web.Response(status=404, text="Aether Noise station is not loaded")

        broadcaster: SharedBroadcastManager | None = domain_data.get("broadcaster")
        watchdog = domain_data.get("watchdog")
        if broadcaster is None:
            return web.Response(status=404, text="Aether Noise broadcaster unavailable")

        status_code, cursor = broadcaster.validate_stream_token(subscriber_id, token)
        if status_code != 200 or cursor is None:
            return web.Response(
                status=status_code,
                text="Invalid, expired, or unknown Aether Noise stream token",
            )

        entity_id = cursor.entity_id
        response = web.StreamResponse(
            status=200,
            reason="OK",
            headers={
                hdrs.CONTENT_TYPE: "audio/wav",
                hdrs.CACHE_CONTROL: "no-store, no-cache, must-revalidate, max-age=0",
                hdrs.PRAGMA: "no-cache",
                hdrs.ACCEPT_RANGES: "none",
                "X-Content-Type-Options": "nosniff",
            },
        )
        await response.prepare(request)

        broadcaster.mark_stream_connected(subscriber_id, True)
        if watchdog is not None:
            watchdog.notify_stream_connected(entity_id, subscriber_id)

        abnormal_drop = False
        try:
            await response.write(build_streaming_wav_header())

            # 1. Serve initial 3-4 s burst immediately so Cast/LAN receivers begin playback with zero lag
            burst_pcm = broadcaster.read_subscriber_pcm(
                subscriber_id, self._burst_samples
            )
            if not burst_pcm:
                return response
            await response.write(burst_pcm)

            # 2. Strict 1.0x wall-clock pacing via time.monotonic() to prevent Google Cast RAM overflow
            pace_origin = time.monotonic()
            paced_samples_emitted = 0

            while True:
                check_code, active_cursor = broadcaster.validate_stream_token(
                    subscriber_id, token
                )
                if check_code != 200 or active_cursor is None:
                    break

                pcm_chunk = broadcaster.read_subscriber_pcm(
                    subscriber_id, self._chunk_samples
                )
                if not pcm_chunk:
                    break

                chunk_samples = len(pcm_chunk) // BYTES_PER_SAMPLE
                paced_samples_emitted += chunk_samples
                target_monotonic = pace_origin + (paced_samples_emitted / SAMPLE_RATE)
                delay = target_monotonic - time.monotonic()
                if delay > 0.0:
                    await self._sleep_fn(delay)

                await response.write(pcm_chunk)

                if active_cursor.fade_out_complete:
                    break

        except (
            asyncio.CancelledError,
            ConnectionError,
            OSError,
            RuntimeError,
        ):
            # Mark abnormal drop only if subscriber was still active and not intentionally stopped
            check_code, active_cursor = broadcaster.validate_stream_token(
                subscriber_id, token
            )
            if (
                check_code == 200
                and active_cursor is not None
                and active_cursor.fade_out_total_samples is None
            ):
                abnormal_drop = True
        finally:
            broadcaster.mark_stream_connected(subscriber_id, False)
            if watchdog is not None:
                watchdog.notify_stream_disconnected(
                    entity_id,
                    subscriber_id,
                    abnormal=abnormal_drop,
                )

        return response
