"""Redacted diagnostics support for the Aether Noise integration."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .const import CONF_INTERNAL_URL_OVERRIDE, DOMAIN

TO_REDACT = {
    CONF_INTERNAL_URL_OVERRIDE,
    "stream_token",
    "token",
    "authSig",
    "url",
}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: ConfigEntry
) -> dict[str, Any]:
    """Return redacted station parameters, ring-buffer health, subscribers, and watchdog log."""
    domain_data = hass.data.get(DOMAIN)
    coordinator = (
        domain_data.get("coordinator") if isinstance(domain_data, dict) else None
    )

    payload: dict[str, Any] = {
        "entry_data": async_redact_data(dict(entry.data), TO_REDACT),
        "entry_options": async_redact_data(dict(entry.options), TO_REDACT),
    }

    if coordinator is not None:
        payload["station"] = async_redact_data(
            coordinator.get_station_status_payload(), TO_REDACT
        )
        payload["ring_buffer"] = async_redact_data(
            coordinator.broadcaster.diagnostics_snapshot(), TO_REDACT
        )
        payload["recent_watchdog_events"] = async_redact_data(
            coordinator.watchdog.recent_events, TO_REDACT
        )

    return payload
