"""Action Button entities for Aether Noise (Stop All Speakers & Reroll Seed)."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DEFAULT_STOP_FADE_SECONDS, DOMAIN, STATION_TITLE, VERSION
from .storage import AetherNoiseStationCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Aether Noise Button entities from a ConfigEntry."""
    coordinator: AetherNoiseStationCoordinator = hass.data[DOMAIN]["coordinator"]
    async_add_entities(
        [
            AetherNoiseStopAllButton(coordinator, entry),
            AetherNoiseRerollSeedButton(coordinator, entry),
        ]
    )


class _BaseAetherNoiseButton(ButtonEntity):
    """Shared device metadata for Aether Noise station action buttons."""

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


class AetherNoiseStopAllButton(_BaseAetherNoiseButton):
    """Cleanly disarm all watchdogs, fade out all subscribed speakers, and sleep DSP."""

    _attr_translation_key = "stop_all"
    _attr_name = "Stop all"
    _attr_icon = "mdi:stop-circle-outline"

    def __init__(
        self, coordinator: AetherNoiseStationCoordinator, entry: ConfigEntry
    ) -> None:
        super().__init__(coordinator, entry, "stop_all")

    async def async_press(self) -> None:
        """Stop all active subscribed speakers."""
        await self._coordinator.watchdog.async_stop_speakers(
            None, fade_out_seconds=DEFAULT_STOP_FADE_SECONDS
        )


class AetherNoiseRerollSeedButton(_BaseAetherNoiseButton):
    """Force a fresh deterministic-offset seed for tonight's soundscape."""

    _attr_translation_key = "reroll_seed"
    _attr_name = "Reroll seed"
    _attr_icon = "mdi:dice-multiple-outline"

    def __init__(
        self, coordinator: AetherNoiseStationCoordinator, entry: ConfigEntry
    ) -> None:
        super().__init__(coordinator, entry, "reroll_seed")

    async def async_press(self) -> None:
        """Reroll tonight's daily seed and hot-update active DSP if broadcasting."""
        await self._coordinator.async_reroll_seed()
