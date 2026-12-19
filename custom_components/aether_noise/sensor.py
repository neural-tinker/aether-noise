"""Status and diagnostic Sensor entities for the Aether Noise station."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory, UnitOfTime
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, STATION_TITLE, StationStatus, VERSION
from .storage import AetherNoiseStationCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Aether Noise status and diagnostic sensors."""
    coordinator: AetherNoiseStationCoordinator = hass.data[DOMAIN]["coordinator"]
    async_add_entities(
        [
            AetherNoiseStatusSensor(coordinator, entry),
            AetherNoiseBufferHealthSensor(coordinator, entry),
            AetherNoiseWatchdogReconnectsSensor(coordinator, entry),
        ]
    )


class _BaseAetherNoiseSensor(SensorEntity):
    """Base push-updated sensor attached to the Aether Noise station device."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(
        self,
        coordinator: AetherNoiseStationCoordinator,
        entry: ConfigEntry,
        key: str,
    ) -> None:
        self._coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=STATION_TITLE,
            manufacturer="Neural Tinker",
            model="Procedural Sleep Soundscape Station",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )

    async def async_added_to_hass(self) -> None:
        """Subscribe to station updates when added to Home Assistant."""
        self.async_on_remove(
            self._coordinator.async_subscribe(self._handle_station_update)
        )

    @callback
    def _handle_station_update(self) -> None:
        self.async_write_ha_state()


class AetherNoiseStatusSensor(_BaseAetherNoiseSensor):
    """Expose station state (`dormant` or `broadcasting`) and acoustic profile attributes."""

    _attr_translation_key = "status"
    _attr_name = "Status"
    _attr_icon = "mdi:radio-tower"
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = [StationStatus.DORMANT.value, StationStatus.BROADCASTING.value]

    def __init__(
        self, coordinator: AetherNoiseStationCoordinator, entry: ConfigEntry
    ) -> None:
        super().__init__(coordinator, entry, "status")

    @property
    def native_value(self) -> str:
        """Return `dormant` or `broadcasting`."""
        return (
            StationStatus.BROADCASTING.value
            if self._coordinator.broadcaster.is_broadcasting
            else StationStatus.DORMANT.value
        )

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return active speakers, subscriber count, preset state, seed, alpha, nature layer, and telemetry."""
        payload = self._coordinator.get_station_status_payload()
        return {
            "active_speakers": payload["active_speakers"],
            "subscriber_count": payload["subscriber_count"],
            "active_preset_id": payload["active_preset_id"],
            "active_preset": payload["active_preset_name"],
            "active_preset_modified": payload["active_preset_modified"],
            "seed": payload["daily_seed"],
            "noise_alpha": payload["noise_alpha"],
            "nature_layer": payload["nature_layer"],
            "nature_layers": payload["nature_layers"],
            "telemetry_summary": payload["telemetry_summary"],
        }


class AetherNoiseBufferHealthSensor(_BaseAetherNoiseSensor):
    """Diagnostic sensor reporting shared ring-buffer seconds and lifeboat state."""

    _attr_translation_key = "buffer_health"
    _attr_name = "Buffer health"
    _attr_icon = "mdi:memory"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_native_unit_of_measurement = UnitOfTime.SECONDS
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(
        self, coordinator: AetherNoiseStationCoordinator, entry: ConfigEntry
    ) -> None:
        super().__init__(coordinator, entry, "buffer_health")

    @property
    def native_value(self) -> float:
        """Return unread seconds currently buffered in RAM."""
        return self._coordinator.broadcaster.buffer_seconds

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Expose `lifeboat_active` diagnostic flag."""
        return {
            "lifeboat_active": self._coordinator.broadcaster.lifeboat_active,
        }


class AetherNoiseWatchdogReconnectsSensor(_BaseAetherNoiseSensor):
    """Diagnostic counter reporting total silent watchdog reconnects in current/last session."""

    _attr_translation_key = "watchdog_reconnects"
    _attr_name = "Watchdog reconnects"
    _attr_icon = "mdi:autorenew"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_state_class = SensorStateClass.TOTAL

    def __init__(
        self, coordinator: AetherNoiseStationCoordinator, entry: ConfigEntry
    ) -> None:
        super().__init__(coordinator, entry, "watchdog_reconnects")

    @property
    def native_value(self) -> int:
        """Return total reconnect attempts executed by the speaker watchdog."""
        return self._coordinator.watchdog.total_reconnects
