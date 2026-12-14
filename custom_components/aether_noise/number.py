"""Station-wide Number entities for Aether Noise mixer levels and safety guardrails."""

from __future__ import annotations

from dataclasses import dataclass

from homeassistant.components.number import (
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import PERCENTAGE, UnitOfTime
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import (
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_DEFAULT_SLEEP_VOLUME,
    CONF_FREQUENCY_LEVEL,
    CONF_NATURE_MIX,
    CONF_TELEMETRY_DRIFT,
    CONF_WARMTH,
    DOMAIN,
    MAX_FADE_OUT_MINUTES,
    MAX_FREQUENCY_LEVEL,
    MAX_NATURE_MIX,
    MAX_SLEEP_VOLUME,
    MAX_TELEMETRY_DRIFT,
    MAX_WARMTH,
    MIN_FADE_OUT_MINUTES,
    MIN_FREQUENCY_LEVEL,
    MIN_NATURE_MIX,
    MIN_SLEEP_VOLUME,
    MIN_TELEMETRY_DRIFT,
    MIN_WARMTH,
    STATION_TITLE,
    VERSION,
)
from .storage import AetherNoiseStationCoordinator


@dataclass(frozen=True, kw_only=True)
class AetherNoiseNumberDescription(NumberEntityDescription):
    """Describe an Aether Noise station number slider."""

    param_key: str
    is_int: bool = False


NUMBER_DESCRIPTIONS: tuple[AetherNoiseNumberDescription, ...] = (
    AetherNoiseNumberDescription(
        key="warmth",
        translation_key="warmth",
        name="Warmth",
        icon="mdi:tune-vertical",
        native_min_value=MIN_WARMTH,
        native_max_value=MAX_WARMTH,
        native_step=1.0,
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        param_key=CONF_WARMTH,
    ),
    AetherNoiseNumberDescription(
        key="nature_mix",
        translation_key="nature_mix",
        name="Nature mix",
        icon="mdi:weather-windy",
        native_min_value=MIN_NATURE_MIX,
        native_max_value=MAX_NATURE_MIX,
        native_step=1.0,
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        param_key=CONF_NATURE_MIX,
    ),
    AetherNoiseNumberDescription(
        key="frequency_level",
        translation_key="frequency_level",
        name="Frequency level",
        icon="mdi:pulse",
        native_min_value=MIN_FREQUENCY_LEVEL,
        native_max_value=MAX_FREQUENCY_LEVEL,
        native_step=0.5,
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        param_key=CONF_FREQUENCY_LEVEL,
    ),
    AetherNoiseNumberDescription(
        key="telemetry_drift",
        translation_key="telemetry_drift",
        name="Telemetry drift",
        icon="mdi:compass-outline",
        native_min_value=MIN_TELEMETRY_DRIFT,
        native_max_value=MAX_TELEMETRY_DRIFT,
        native_step=1.0,
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        param_key=CONF_TELEMETRY_DRIFT,
    ),
    AetherNoiseNumberDescription(
        key="default_sleep_volume",
        translation_key="default_sleep_volume",
        name="Default sleep volume",
        icon="mdi:volume-medium",
        native_min_value=MIN_SLEEP_VOLUME,
        native_max_value=MAX_SLEEP_VOLUME,
        native_step=0.01,
        mode=NumberMode.SLIDER,
        param_key=CONF_DEFAULT_SLEEP_VOLUME,
    ),
    AetherNoiseNumberDescription(
        key="default_fade_out_minutes",
        translation_key="default_fade_out_minutes",
        name="Default fade out minutes",
        icon="mdi:timer-sand",
        native_min_value=float(MIN_FADE_OUT_MINUTES),
        native_max_value=float(MAX_FADE_OUT_MINUTES),
        native_step=1.0,
        native_unit_of_measurement=UnitOfTime.MINUTES,
        mode=NumberMode.SLIDER,
        param_key=CONF_DEFAULT_FADE_OUT_MINUTES,
        is_int=True,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Aether Noise Number entities from a ConfigEntry."""
    coordinator: AetherNoiseStationCoordinator = hass.data[DOMAIN]["coordinator"]
    async_add_entities(
        [
            AetherNoiseNumberEntity(coordinator, entry, desc)
            for desc in NUMBER_DESCRIPTIONS
        ]
    )


class AetherNoiseNumberEntity(NumberEntity):
    """Number entity bound to an Aether Noise mixer or safety parameter."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    entity_description: AetherNoiseNumberDescription

    def __init__(
        self,
        coordinator: AetherNoiseStationCoordinator,
        entry: ConfigEntry,
        description: AetherNoiseNumberDescription,
    ) -> None:
        self._coordinator = coordinator
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=STATION_TITLE,
            manufacturer="Neural Tinker",
            model="Procedural Sleep Soundscape Station",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def native_value(self) -> float | None:
        """Return the current numeric parameter value."""
        raw = self._coordinator.station_settings.get(
            self.entity_description.param_key
        )
        if raw is None:
            return None
        return int(raw) if self.entity_description.is_int else float(raw)

    async def async_set_native_value(self, value: float) -> None:
        """Clamp and persist the updated value, hot-syncing the active DSP engine."""
        cast_val: int | float = (
            int(round(value)) if self.entity_description.is_int else float(value)
        )
        await self._coordinator.async_update_station_parameters(
            {self.entity_description.param_key: cast_val}
        )

    async def async_added_to_hass(self) -> None:
        """Subscribe to station updates when added to Home Assistant."""
        self.async_on_remove(
            self._coordinator.async_subscribe(self._handle_station_update)
        )

    @callback
    def _handle_station_update(self) -> None:
        self.async_write_ha_state()
