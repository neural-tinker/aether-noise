"""Station-wide Select entities for the Aether Noise 3-Layer Mixer and Watchdog."""

from __future__ import annotations

from dataclasses import dataclass

from homeassistant.components.select import SelectEntity, SelectEntityDescription
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import (
    BASE_TYPE_OPTIONS,
    CONF_BASE_TYPE,
    CONF_NATURE_LAYER,
    CONF_SLEEP_FREQUENCY,
    CONF_WATCHDOG_MODE,
    DOMAIN,
    NATURE_LAYER_OPTIONS,
    SLEEP_FREQUENCY_OPTIONS,
    STATION_TITLE,
    VERSION,
    WATCHDOG_MODE_OPTIONS,
)
from .storage import AetherNoiseStationCoordinator

LABEL_ALIASES: dict[str, str] = {
    "none": "none",
    "colored noise": "colored_noise",
    "box fan": "box_fan",
    "noise + fan": "noise_fan_blend",
    "noise + fan blend": "noise_fan_blend",
    "ocean": "ocean",
    "rain": "rain",
    "thunder": "thunder",
    "distant thunder": "thunder",
    "rain_thunder": "thunder",
    "rain + thunder": "thunder",
    "rain + distant thunder": "thunder",
    "wind": "wind",
    "off": "off",
    "theta": "theta",
    "delta": "delta",
    "warm drone": "warm_drone",
    "auto-fade ramp": "auto_fade_ramp",
    "strict": "strict",
    "aggressive": "aggressive",
}


@dataclass(frozen=True, kw_only=True)
class AetherNoiseSelectDescription(SelectEntityDescription):
    """Describe an Aether Noise station select control."""

    param_key: str


SELECT_DESCRIPTIONS: tuple[AetherNoiseSelectDescription, ...] = (
    AetherNoiseSelectDescription(
        key="base_type",
        translation_key="base_type",
        name="Base type",
        icon="mdi:sine-wave",
        options=BASE_TYPE_OPTIONS,
        param_key=CONF_BASE_TYPE,
    ),
    AetherNoiseSelectDescription(
        key="nature_layer",
        translation_key="nature_layer",
        name="Nature layer",
        icon="mdi:waves",
        options=NATURE_LAYER_OPTIONS,
        param_key=CONF_NATURE_LAYER,
    ),
    AetherNoiseSelectDescription(
        key="sleep_frequency",
        translation_key="sleep_frequency",
        name="Sleep frequency",
        icon="mdi:waveform",
        options=SLEEP_FREQUENCY_OPTIONS,
        param_key=CONF_SLEEP_FREQUENCY,
    ),
    AetherNoiseSelectDescription(
        key="watchdog_mode",
        translation_key="watchdog_mode",
        name="Watchdog mode",
        icon="mdi:shield-sync-outline",
        options=WATCHDOG_MODE_OPTIONS,
        param_key=CONF_WATCHDOG_MODE,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Aether Noise Select entities from a ConfigEntry."""
    coordinator: AetherNoiseStationCoordinator = hass.data[DOMAIN]["coordinator"]
    entities: list[SelectEntity] = [
        AetherNoisePresetSelectEntity(coordinator, entry),
        *[
            AetherNoiseSelectEntity(coordinator, entry, desc)
            for desc in SELECT_DESCRIPTIONS
        ],
    ]
    async_add_entities(entities)


class AetherNoisePresetSelectEntity(SelectEntity):
    """Dynamic Select entity listing all saved Aether Noise presets (including Default)."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_translation_key = "preset"
    _attr_name = "Preset"
    _attr_icon = "mdi:bookmark-music-outline"

    def __init__(
        self,
        coordinator: AetherNoiseStationCoordinator,
        entry: ConfigEntry,
    ) -> None:
        self._coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_preset"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=STATION_TITLE,
            manufacturer="Neural Tinker",
            model="Procedural Sleep Soundscape Station",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def options(self) -> list[str]:
        """Return ordered display names of all saved presets."""
        return self._coordinator.preset_names

    @property
    def current_option(self) -> str | None:
        """Return the active preset display name."""
        return str(self._coordinator.get_active_preset_entry()["name"])

    async def async_select_option(self, option: str) -> None:
        """Select the chosen preset and auto-adjust station mixer parameters."""
        resolved = self._coordinator.resolve_preset(option)
        if resolved is None:
            raise ValueError(f"Invalid preset '{option}' for {self.entity_id}")
        await self._coordinator.async_select_preset(str(resolved["id"]))

    async def async_added_to_hass(self) -> None:
        """Subscribe to station updates when added to Home Assistant."""
        self.async_on_remove(
            self._coordinator.async_subscribe(self._handle_station_update)
        )

    @callback
    def _handle_station_update(self) -> None:
        self.async_write_ha_state()


class AetherNoiseSelectEntity(SelectEntity):
    """Select entity bound to a station-wide Aether Noise setting."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    entity_description: AetherNoiseSelectDescription

    def __init__(
        self,
        coordinator: AetherNoiseStationCoordinator,
        entry: ConfigEntry,
        description: AetherNoiseSelectDescription,
    ) -> None:
        self._coordinator = coordinator
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"
        self._attr_options = list(description.options or [])
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=STATION_TITLE,
            manufacturer="Neural Tinker",
            model="Procedural Sleep Soundscape Station",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def current_option(self) -> str | None:
        """Return the active option value."""
        val = self._coordinator.station_settings.get(
            self.entity_description.param_key
        )
        return str(val) if val is not None else None

    async def async_select_option(self, option: str) -> None:
        """Update the selected option and hot-sync the shared DSP broadcaster."""
        normalized = LABEL_ALIASES.get(option.strip().lower(), option.strip())
        if normalized not in (self.entity_description.options or []):
            raise ValueError(f"Invalid option '{option}' for {self.entity_id}")
        await self._coordinator.async_update_station_parameters(
            {self.entity_description.param_key: normalized}
        )

    async def async_added_to_hass(self) -> None:
        """Subscribe to station updates when added to Home Assistant."""
        self.async_on_remove(
            self._coordinator.async_subscribe(self._handle_station_update)
        )

    @callback
    def _handle_station_update(self) -> None:
        self.async_write_ha_state()
