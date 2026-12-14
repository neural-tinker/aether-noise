"""Single-instance UI Config Flow and Options Flow for Aether Noise."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback
from homeassistant.helpers import selector
import voluptuous as vol

from .const import (
    CONF_ACTIVITY_ENTITIES,
    CONF_DEFAULT_FADE_OUT_MINUTES,
    CONF_DEFAULT_SLEEP_VOLUME,
    CONF_FADE_IN_SECONDS,
    CONF_INDOOR_TEMP_ENTITY,
    CONF_INTERNAL_URL_OVERRIDE,
    CONF_MAX_SUBSCRIBERS,
    CONF_OUTDOOR_TEMP_ENTITY,
    CONF_WATCHDOG_MAX_RETRIES,
    CONF_WATCHDOG_MODE,
    CONF_WEATHER_ENTITY,
    DEFAULT_FADE_IN_SECONDS,
    DEFAULT_FADE_OUT_MINUTES,
    DEFAULT_MAX_SUBSCRIBERS,
    DEFAULT_SLEEP_VOLUME,
    DEFAULT_WATCHDOG_MAX_RETRIES,
    DEFAULT_WATCHDOG_MODE,
    DOMAIN,
    MAX_FADE_IN_SECONDS,
    MAX_FADE_OUT_MINUTES,
    MAX_MAX_SUBSCRIBERS,
    MAX_SLEEP_VOLUME,
    MAX_WATCHDOG_RETRIES,
    MIN_FADE_IN_SECONDS,
    MIN_FADE_OUT_MINUTES,
    MIN_MAX_SUBSCRIBERS,
    MIN_SLEEP_VOLUME,
    MIN_WATCHDOG_RETRIES,
    STATION_TITLE,
    WATCHDOG_MODE_OPTIONS,
)
from .watchdog import resolve_local_lan_base_url, validate_local_base_url


def _clean_optional_entity(raw: Any) -> str | None:
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _clean_entity_list(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [str(item).strip() for item in raw if isinstance(item, str) and item.strip()]


def _build_user_schema(defaults: dict[str, Any] | None = None) -> vol.Schema:
    """Build single-step user setup schema where empty `{}` 1-click submission succeeds cleanly."""
    cur = defaults or {}
    fields: dict[Any, Any] = {
        vol.Optional(
            CONF_WEATHER_ENTITY,
            description={"suggested_value": cur.get(CONF_WEATHER_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="weather")
        ),
        vol.Optional(
            CONF_OUTDOOR_TEMP_ENTITY,
            description={"suggested_value": cur.get(CONF_OUTDOOR_TEMP_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="sensor")
        ),
        vol.Optional(
            CONF_INDOOR_TEMP_ENTITY,
            description={"suggested_value": cur.get(CONF_INDOOR_TEMP_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="sensor")
        ),
        vol.Optional(
            CONF_ACTIVITY_ENTITIES,
            default=_clean_entity_list(cur.get(CONF_ACTIVITY_ENTITIES)),
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="binary_sensor", multiple=True)
        ),
        vol.Optional(
            CONF_INTERNAL_URL_OVERRIDE,
            description={"suggested_value": cur.get(CONF_INTERNAL_URL_OVERRIDE) or ""},
        ): selector.TextSelector(
            selector.TextSelectorConfig(type=selector.TextSelectorType.URL)
        ),
        vol.Optional(
            CONF_DEFAULT_SLEEP_VOLUME,
            default=float(
                cur.get(CONF_DEFAULT_SLEEP_VOLUME, DEFAULT_SLEEP_VOLUME)
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_SLEEP_VOLUME,
                max=MAX_SLEEP_VOLUME,
                step=0.01,
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
        vol.Optional(
            CONF_WATCHDOG_MODE,
            default=str(cur.get(CONF_WATCHDOG_MODE, DEFAULT_WATCHDOG_MODE)),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=WATCHDOG_MODE_OPTIONS,
                translation_key="watchdog_mode",
            )
        ),
    }
    return vol.Schema(fields)


def _build_options_schema(current: dict[str, Any]) -> vol.Schema:
    """Build Options Flow schema covering telemetry entities, LAN URL, fades, and guardrails."""
    fields: dict[Any, Any] = {
        vol.Optional(
            CONF_WEATHER_ENTITY,
            description={"suggested_value": current.get(CONF_WEATHER_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="weather")
        ),
        vol.Optional(
            CONF_OUTDOOR_TEMP_ENTITY,
            description={"suggested_value": current.get(CONF_OUTDOOR_TEMP_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="sensor")
        ),
        vol.Optional(
            CONF_INDOOR_TEMP_ENTITY,
            description={"suggested_value": current.get(CONF_INDOOR_TEMP_ENTITY)},
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="sensor")
        ),
        vol.Optional(
            CONF_ACTIVITY_ENTITIES,
            default=_clean_entity_list(current.get(CONF_ACTIVITY_ENTITIES)),
        ): selector.EntitySelector(
            selector.EntitySelectorConfig(domain="binary_sensor", multiple=True)
        ),
        vol.Optional(
            CONF_INTERNAL_URL_OVERRIDE,
            description={
                "suggested_value": current.get(CONF_INTERNAL_URL_OVERRIDE) or ""
            },
        ): selector.TextSelector(
            selector.TextSelectorConfig(type=selector.TextSelectorType.URL)
        ),
        vol.Optional(
            CONF_DEFAULT_SLEEP_VOLUME,
            default=float(
                current.get(CONF_DEFAULT_SLEEP_VOLUME, DEFAULT_SLEEP_VOLUME)
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_SLEEP_VOLUME,
                max=MAX_SLEEP_VOLUME,
                step=0.01,
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
        vol.Optional(
            CONF_FADE_IN_SECONDS,
            default=int(
                current.get(CONF_FADE_IN_SECONDS, DEFAULT_FADE_IN_SECONDS)
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_FADE_IN_SECONDS,
                max=MAX_FADE_IN_SECONDS,
                step=1,
                unit_of_measurement="s",
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
        vol.Optional(
            CONF_DEFAULT_FADE_OUT_MINUTES,
            default=int(
                current.get(
                    CONF_DEFAULT_FADE_OUT_MINUTES, DEFAULT_FADE_OUT_MINUTES
                )
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_FADE_OUT_MINUTES,
                max=MAX_FADE_OUT_MINUTES,
                step=1,
                unit_of_measurement="min",
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
        vol.Optional(
            CONF_WATCHDOG_MODE,
            default=str(current.get(CONF_WATCHDOG_MODE, DEFAULT_WATCHDOG_MODE)),
        ): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=WATCHDOG_MODE_OPTIONS,
                translation_key="watchdog_mode",
            )
        ),
        vol.Optional(
            CONF_WATCHDOG_MAX_RETRIES,
            default=int(
                current.get(
                    CONF_WATCHDOG_MAX_RETRIES, DEFAULT_WATCHDOG_MAX_RETRIES
                )
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_WATCHDOG_RETRIES,
                max=MAX_WATCHDOG_RETRIES,
                step=1,
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
        vol.Optional(
            CONF_MAX_SUBSCRIBERS,
            default=int(
                current.get(CONF_MAX_SUBSCRIBERS, DEFAULT_MAX_SUBSCRIBERS)
            ),
        ): selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_MAX_SUBSCRIBERS,
                max=MAX_MAX_SUBSCRIBERS,
                step=1,
                mode=selector.NumberSelectorMode.SLIDER,
            )
        ),
    }
    return vol.Schema(fields)


class AetherNoiseConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle the single-station UI Config Flow for Aether Noise."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the Options Flow handler."""
        return AetherNoiseOptionsFlow(config_entry)

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle single-step setup with optional telemetry and LAN URL validation."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()

        errors: dict[str, str] = {}
        if user_input is not None:
            raw_override = user_input.get(CONF_INTERNAL_URL_OVERRIDE)
            cleaned_override: str | None = None
            try:
                cleaned_override = validate_local_base_url(raw_override)
                _ = resolve_local_lan_base_url(self.hass, cleaned_override)
            except ValueError:
                errors[CONF_INTERNAL_URL_OVERRIDE] = "invalid_internal_url"

            if not errors:
                entry_data: dict[str, Any] = {
                    CONF_WEATHER_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_WEATHER_ENTITY)
                    ),
                    CONF_OUTDOOR_TEMP_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_OUTDOOR_TEMP_ENTITY)
                    ),
                    CONF_INDOOR_TEMP_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_INDOOR_TEMP_ENTITY)
                    ),
                    CONF_ACTIVITY_ENTITIES: _clean_entity_list(
                        user_input.get(CONF_ACTIVITY_ENTITIES)
                    ),
                    CONF_INTERNAL_URL_OVERRIDE: cleaned_override,
                    CONF_DEFAULT_SLEEP_VOLUME: float(
                        user_input.get(
                            CONF_DEFAULT_SLEEP_VOLUME, DEFAULT_SLEEP_VOLUME
                        )
                    ),
                    CONF_WATCHDOG_MODE: str(
                        user_input.get(CONF_WATCHDOG_MODE, DEFAULT_WATCHDOG_MODE)
                    ),
                }
                return self.async_create_entry(
                    title=STATION_TITLE,
                    data=entry_data,
                )

        return self.async_show_form(
            step_id="user",
            data_schema=_build_user_schema(user_input),
            errors=errors,
        )


class AetherNoiseOptionsFlow(OptionsFlow):
    """Update telemetry entities, LAN URL override, fade timings, and guardrails in-place."""

    def __init__(self, config_entry: ConfigEntry) -> None:
        """Store reference to the active ConfigEntry."""
        self._entry = config_entry

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Manage Aether Noise station options without recreating entities."""
        current = {**dict(self._entry.data), **dict(self._entry.options)}
        domain_data = self.hass.data.get(DOMAIN)
        if isinstance(domain_data, dict) and domain_data.get("coordinator") is not None:
            current.update(domain_data["coordinator"].station_settings)

        errors: dict[str, str] = {}
        if user_input is not None:
            raw_override = user_input.get(CONF_INTERNAL_URL_OVERRIDE)
            cleaned_override: str | None = None
            try:
                cleaned_override = validate_local_base_url(raw_override)
                _ = resolve_local_lan_base_url(self.hass, cleaned_override)
            except ValueError:
                errors[CONF_INTERNAL_URL_OVERRIDE] = "invalid_internal_url"

            if not errors:
                updated_options: dict[str, Any] = {
                    CONF_WEATHER_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_WEATHER_ENTITY)
                    ),
                    CONF_OUTDOOR_TEMP_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_OUTDOOR_TEMP_ENTITY)
                    ),
                    CONF_INDOOR_TEMP_ENTITY: _clean_optional_entity(
                        user_input.get(CONF_INDOOR_TEMP_ENTITY)
                    ),
                    CONF_ACTIVITY_ENTITIES: _clean_entity_list(
                        user_input.get(CONF_ACTIVITY_ENTITIES)
                    ),
                    CONF_INTERNAL_URL_OVERRIDE: cleaned_override,
                    CONF_DEFAULT_SLEEP_VOLUME: float(
                        user_input.get(
                            CONF_DEFAULT_SLEEP_VOLUME, DEFAULT_SLEEP_VOLUME
                        )
                    ),
                    CONF_FADE_IN_SECONDS: int(
                        user_input.get(CONF_FADE_IN_SECONDS, DEFAULT_FADE_IN_SECONDS)
                    ),
                    CONF_DEFAULT_FADE_OUT_MINUTES: int(
                        user_input.get(
                            CONF_DEFAULT_FADE_OUT_MINUTES,
                            DEFAULT_FADE_OUT_MINUTES,
                        )
                    ),
                    CONF_WATCHDOG_MODE: str(
                        user_input.get(CONF_WATCHDOG_MODE, DEFAULT_WATCHDOG_MODE)
                    ),
                    CONF_WATCHDOG_MAX_RETRIES: int(
                        user_input.get(
                            CONF_WATCHDOG_MAX_RETRIES,
                            DEFAULT_WATCHDOG_MAX_RETRIES,
                        )
                    ),
                    CONF_MAX_SUBSCRIBERS: int(
                        user_input.get(CONF_MAX_SUBSCRIBERS, DEFAULT_MAX_SUBSCRIBERS)
                    ),
                }
                return self.async_create_entry(title="", data=updated_options)

        return self.async_show_form(
            step_id="init",
            data_schema=_build_options_schema(
                {**current, **(user_input or {})}
            ),
            errors=errors,
        )
