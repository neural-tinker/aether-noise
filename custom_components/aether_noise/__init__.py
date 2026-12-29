"""The Aether Noise — Procedural Sleep Soundscape Home Assistant Integration."""

from __future__ import annotations

from collections.abc import Collection
from contextlib import suppress
from pathlib import Path
from typing import Any

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_AREA_ID, ATTR_DEVICE_ID, ATTR_ENTITY_ID, Platform
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.service import (
    async_extract_entity_ids,
    async_set_service_schema,
)
from homeassistant.helpers.typing import ConfigType
import voluptuous as vol

from .const import (
    ATTR_BITRATE_KBPS,
    ATTR_DURATION_MINUTES,
    ATTR_FADE_IN_SECONDS,
    ATTR_FADE_OUT_SECONDS,
    ATTR_PRESET,
    ATTR_TELEMETRY_DRIFT,
    ATTR_WATCHDOG_MODE,
    CARD_SLUG,
    DEFAULT_PRESET_NAME,
    DEFAULT_STOP_FADE_SECONDS,
    DELETE_EXPORT_UI_DESCRIPTION,
    DOMAIN,
    EXPORT_BITRATE_OPTIONS,
    EXPORT_DEFAULT_BITRATE_KBPS,
    EXPORT_DEFAULT_DURATION_MINUTES,
    EXPORT_MAX_DURATION_MINUTES,
    EXPORT_MIN_DURATION_MINUTES,
    FRONTEND_SCRIPT_URL,
    GENERATE_EXPORT_UI_DESCRIPTION,
    MAX_DURATION_MINUTES,
    MAX_FADE_IN_SECONDS,
    MAX_STOP_FADE_SECONDS,
    MAX_TELEMETRY_DRIFT,
    MIN_FADE_IN_SECONDS,
    MIN_STOP_FADE_SECONDS,
    MIN_TELEMETRY_DRIFT,
    PREVIEW_SOUNDSCAPE_UI_DESCRIPTION,
    RANDOM_UI_DESCRIPTION,
    SERVICE_DELETE_EXPORT,
    SERVICE_GENERATE_EXPORT,
    SERVICE_PREVIEW_SOUNDSCAPE,
    SERVICE_RANDOM,
    SERVICE_START,
    SERVICE_STOP,
    START_UI_DESCRIPTION,
    STATIC_URL_BASE,
    STOP_UI_DESCRIPTION,
    WATCHDOG_MODE_OPTIONS,
)
from .http_view import (
    AetherNoiseExportView,
    AetherNoisePreviewView,
    AetherNoiseStreamView,
)
from .storage import AetherNoiseStationCoordinator, async_remove_all_storage
from .websocket_api import async_register_websocket_commands

PLATFORMS: list[Platform] = [
    Platform.SELECT,
    Platform.NUMBER,
    Platform.SENSOR,
    Platform.BUTTON,
]

_ROUTES_REGISTERED_KEY = f"{DOMAIN}_routes_registered"

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

_TARGET_KEYS: tuple[str, ...] = (
    ATTR_ENTITY_ID,
    ATTR_DEVICE_ID,
    ATTR_AREA_ID,
    "floor_id",
    "label_id",
)

_FALLBACK_TARGET_FIELDS: dict[Any, Any] = {
    vol.Optional(ATTR_ENTITY_ID): cv.comp_entity_ids,
    vol.Optional(ATTR_DEVICE_ID): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional(ATTR_AREA_ID): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional("floor_id"): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional("label_id"): vol.All(cv.ensure_list, [cv.string]),
}

_TARGET_FIELDS: dict[Any, Any] = {
    **_FALLBACK_TARGET_FIELDS,
    **dict(getattr(cv, "TARGET_SERVICE_FIELDS", None) or {}),
}

SERVICE_START_SCHEMA = vol.Schema(
    {
        **_TARGET_FIELDS,
        vol.Optional(ATTR_PRESET, default=DEFAULT_PRESET_NAME): vol.All(
            cv.string,
            vol.Length(min=1, max=80),
        ),
        vol.Optional(ATTR_DURATION_MINUTES, default=0): vol.All(
            vol.Coerce(int),
            vol.Any(0, vol.Range(min=15, max=MAX_DURATION_MINUTES)),
        ),
    }
)

SERVICE_RANDOM_SCHEMA = vol.Schema(
    {
        **_TARGET_FIELDS,
        vol.Optional(ATTR_DURATION_MINUTES): vol.All(
            vol.Coerce(int),
            vol.Any(0, vol.Range(min=15, max=MAX_DURATION_MINUTES)),
        ),
        vol.Optional(ATTR_FADE_IN_SECONDS): vol.All(
            vol.Coerce(int),
            vol.Range(min=MIN_FADE_IN_SECONDS, max=MAX_FADE_IN_SECONDS),
        ),
        vol.Optional(ATTR_WATCHDOG_MODE): vol.In(WATCHDOG_MODE_OPTIONS),
    },
    extra=vol.ALLOW_EXTRA,
)

SERVICE_STOP_SCHEMA = vol.Schema(
    {
        **_TARGET_FIELDS,
        vol.Optional(
            ATTR_FADE_OUT_SECONDS, default=DEFAULT_STOP_FADE_SECONDS
        ): vol.All(
            vol.Coerce(float),
            vol.Range(min=MIN_STOP_FADE_SECONDS, max=MAX_STOP_FADE_SECONDS),
        ),
    },
    extra=vol.ALLOW_EXTRA,
)

SERVICE_PREVIEW_SCHEMA = vol.Schema(
    {
        vol.Optional(ATTR_TELEMETRY_DRIFT): vol.All(
            vol.Coerce(float),
            vol.Range(min=MIN_TELEMETRY_DRIFT, max=MAX_TELEMETRY_DRIFT),
        ),
    }
)

SERVICE_GENERATE_EXPORT_SCHEMA = vol.Schema(
    {
        vol.Optional(
            ATTR_BITRATE_KBPS, default=EXPORT_DEFAULT_BITRATE_KBPS
        ): vol.All(
            vol.Coerce(int),
            vol.In(list(EXPORT_BITRATE_OPTIONS)),
        ),
        vol.Optional(
            ATTR_DURATION_MINUTES, default=EXPORT_DEFAULT_DURATION_MINUTES
        ): vol.All(
            vol.Coerce(float),
            vol.Range(
                min=float(EXPORT_MIN_DURATION_MINUTES),
                max=float(EXPORT_MAX_DURATION_MINUTES),
            ),
        ),
    }
)

SERVICE_DELETE_EXPORT_SCHEMA = vol.Schema({})


def _call_has_explicit_target(call: ServiceCall) -> bool:
    """Return True when the caller supplied a non-empty HA target selector value."""
    for key in _TARGET_KEYS:
        if key not in call.data:
            continue
        val = call.data.get(key)
        if val is None:
            continue
        if isinstance(val, str):
            cleaned = val.strip()
            if cleaned and cleaned.lower() != "none":
                return True
            continue
        if isinstance(val, (list, tuple, set)):
            if any(
                str(item).strip() and str(item).strip().lower() != "none"
                for item in val
                if item is not None
            ):
                return True
            continue
        return True
    return False


async def _async_resolve_target_media_players(
    hass: HomeAssistant,
    call: ServiceCall,
    *,
    include_known: Collection[str] = (),
) -> list[str]:
    """Resolve loaded `media_player.*` entity IDs from explicit `entity_id` or HA `target` selectors."""
    discovered: list[str] = []
    raw_eids = call.data.get(ATTR_ENTITY_ID)
    if isinstance(raw_eids, str):
        discovered.append(raw_eids)
    elif isinstance(raw_eids, list):
        discovered.extend(str(item) for item in raw_eids)

    with suppress(Exception):
        try:
            extracted = await async_extract_entity_ids(call)
        except TypeError:
            extracted = await async_extract_entity_ids(hass, call)  # type: ignore[arg-type]
        for eid in sorted(extracted):
            if eid not in discovered:
                discovered.append(eid)

    known_set = set(include_known)
    targets: list[str] = []
    for eid in discovered:
        if not isinstance(eid, str):
            continue
        cleaned = eid.strip()
        if (
            cleaned.startswith("media_player.")
            and cleaned not in targets
            and (hass.states.get(cleaned) is not None or cleaned in known_set)
        ):
            targets.append(cleaned)
    return targets


async def _async_require_target_media_players(
    hass: HomeAssistant, call: ServiceCall
) -> list[str]:
    """Resolve target `media_player.*` entities for start/random or raise a clear error."""
    targets = await _async_resolve_target_media_players(hass, call)
    if targets:
        return targets
    if _call_has_explicit_target(call):
        raise HomeAssistantError(
            "No media_player entities matched the specified target."
        )
    raise HomeAssistantError("At least one media_player target is required.")


async def _async_register_lovelace_resource(hass: HomeAssistant) -> bool:
    """Register or update `/aether_noise_static/aether-noise.js` in Lovelace storage resources."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    resources = getattr(lovelace_data, "resources", None)
    if resources is None or not hasattr(resources, "async_create_item"):
        return False

    if not getattr(resources, "loaded", False):
        await resources.async_load()
        resources.loaded = True

    canonical_base = f"{STATIC_URL_BASE}/{CARD_SLUG}.js"
    matches = [
        item
        for item in (resources.async_items() or [])
        if str(item.get("url") or "").split("?", 1)[0].rstrip("/") == canonical_base
    ]

    if not matches:
        await resources.async_create_item(
            {"res_type": "module", "url": FRONTEND_SCRIPT_URL}
        )
    else:
        primary = matches[0]
        if (
            primary.get("url") != FRONTEND_SCRIPT_URL
            or primary.get("type") != "module"
        ):
            await resources.async_update_item(
                primary["id"],
                {"res_type": "module", "url": FRONTEND_SCRIPT_URL},
            )
        for duplicate in matches[1:]:
            with suppress(Exception):
                await resources.async_delete_item(duplicate["id"])
    return True


async def _async_unregister_lovelace_resource(hass: HomeAssistant) -> None:
    """Remove `/aether_noise_static/aether-noise.js` entries from Lovelace storage resources."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    resources = getattr(lovelace_data, "resources", None)
    if resources is None or not hasattr(resources, "async_delete_item"):
        return

    if not getattr(resources, "loaded", False):
        await resources.async_load()
        resources.loaded = True

    canonical_base = f"{STATIC_URL_BASE}/{CARD_SLUG}.js"
    for item in list(resources.async_items() or []):
        if str(item.get("url") or "").split("?", 1)[0].rstrip("/") == canonical_base:
            with suppress(Exception):
                await resources.async_delete_item(item["id"])


def _register_services(
    hass: HomeAssistant, coordinator: AetherNoiseStationCoordinator
) -> None:
    """Register `aether_noise.start`, `aether_noise.random`, `aether_noise.stop`, and `aether_noise.preview_soundscape`."""

    async def _async_handle_start(call: ServiceCall) -> None:
        targets = await _async_require_target_media_players(hass, call)
        await coordinator.async_start_station(
            targets,
            preset=call.data.get(ATTR_PRESET, DEFAULT_PRESET_NAME),
            duration_minutes=call.data.get(ATTR_DURATION_MINUTES, 0),
        )

    async def _async_handle_random(call: ServiceCall) -> None:
        targets = await _async_require_target_media_players(hass, call)
        await coordinator.async_start_random(
            targets,
            duration_minutes=call.data.get(ATTR_DURATION_MINUTES),
            fade_in_seconds=call.data.get(ATTR_FADE_IN_SECONDS),
            watchdog_mode=call.data.get(ATTR_WATCHDOG_MODE),
        )

    async def _async_handle_stop(call: ServiceCall) -> None:
        has_explicit_target = _call_has_explicit_target(call)
        targets = (
            await _async_resolve_target_media_players(
                hass,
                call,
                include_known=coordinator.watchdog.active_speakers,
            )
            if has_explicit_target
            else None
        )
        fade_sec = float(
            call.data.get(ATTR_FADE_OUT_SECONDS, DEFAULT_STOP_FADE_SECONDS)
        )
        await coordinator.watchdog.async_stop_speakers(
            targets, fade_out_seconds=fade_sec
        )

    async def _async_handle_preview(call: ServiceCall) -> ServiceResponse:
        drift = call.data.get(ATTR_TELEMETRY_DRIFT)
        snapshot = await coordinator.async_refresh_telemetry_preview(
            telemetry_drift_override=(
                float(drift) if drift is not None else None
            )
        )
        return {
            "seed": snapshot.seed,
            "telemetry_inputs": dict(snapshot.telemetry_inputs),
            "effective_params": snapshot.effective_params.to_dict(),
        }

    async def _async_handle_generate_export(call: ServiceCall) -> None:
        bitrate = int(
            call.data.get(ATTR_BITRATE_KBPS, EXPORT_DEFAULT_BITRATE_KBPS)
        )
        dur_minutes = float(
            call.data.get(
                ATTR_DURATION_MINUTES, EXPORT_DEFAULT_DURATION_MINUTES
            )
        )
        await coordinator.async_generate_offline_export(
            bitrate_kbps=bitrate,
            duration_seconds=round(dur_minutes * 60.0, 2),
            wait=True,
        )

    async def _async_handle_delete_export(_call: ServiceCall) -> None:
        await coordinator.async_delete_offline_export()

    hass.services.async_register(
        DOMAIN, SERVICE_START, _async_handle_start, schema=SERVICE_START_SCHEMA
    )
    async_set_service_schema(hass, DOMAIN, SERVICE_START, START_UI_DESCRIPTION)
    coordinator.refresh_start_service_schema()

    hass.services.async_register(
        DOMAIN, SERVICE_RANDOM, _async_handle_random, schema=SERVICE_RANDOM_SCHEMA
    )
    async_set_service_schema(hass, DOMAIN, SERVICE_RANDOM, RANDOM_UI_DESCRIPTION)

    hass.services.async_register(
        DOMAIN, SERVICE_STOP, _async_handle_stop, schema=SERVICE_STOP_SCHEMA
    )
    async_set_service_schema(hass, DOMAIN, SERVICE_STOP, STOP_UI_DESCRIPTION)

    hass.services.async_register(
        DOMAIN,
        SERVICE_PREVIEW_SOUNDSCAPE,
        _async_handle_preview,
        schema=SERVICE_PREVIEW_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    async_set_service_schema(
        hass,
        DOMAIN,
        SERVICE_PREVIEW_SOUNDSCAPE,
        PREVIEW_SOUNDSCAPE_UI_DESCRIPTION,
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_GENERATE_EXPORT,
        _async_handle_generate_export,
        schema=SERVICE_GENERATE_EXPORT_SCHEMA,
    )
    async_set_service_schema(
        hass,
        DOMAIN,
        SERVICE_GENERATE_EXPORT,
        GENERATE_EXPORT_UI_DESCRIPTION,
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_DELETE_EXPORT,
        _async_handle_delete_export,
        schema=SERVICE_DELETE_EXPORT_SCHEMA,
    )
    async_set_service_schema(
        hass,
        DOMAIN,
        SERVICE_DELETE_EXPORT,
        DELETE_EXPORT_UI_DESCRIPTION,
    )


async def _async_update_options(
    hass: HomeAssistant, entry: ConfigEntry
) -> None:
    """Apply Options Flow updates in-place without recreating entities or dropping streams."""
    domain_data = hass.data.get(DOMAIN)
    if not isinstance(domain_data, dict):
        return
    coordinator: AetherNoiseStationCoordinator | None = domain_data.get(
        "coordinator"
    )
    if coordinator is None:
        return
    coordinator.attach_entry(entry)
    snap = await coordinator.async_refresh_telemetry_preview()
    if coordinator.broadcaster.is_broadcasting and not coordinator.random_override_active:
        await hass.async_add_executor_job(
            coordinator.broadcaster.update_params,
            snap.effective_params,
        )
    coordinator._notify_subscribers()


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Initialize Aether Noise domain data container."""
    hass.data.setdefault(DOMAIN, {})
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up the Aether Noise broadcast station from a single UI ConfigEntry."""
    domain_data = hass.data.setdefault(DOMAIN, {})

    coordinator = AetherNoiseStationCoordinator(hass, entry)
    await coordinator.async_load()

    domain_data["coordinator"] = coordinator
    domain_data["broadcaster"] = coordinator.broadcaster
    domain_data["watchdog"] = coordinator.watchdog
    domain_data["initialized"] = True

    if not hass.data.get(_ROUTES_REGISTERED_KEY):
        frontend_dir = Path(__file__).parent / "frontend"
        if hasattr(hass, "http") and hass.http is not None:
            if await hass.async_add_executor_job(frontend_dir.is_dir):
                await hass.http.async_register_static_paths(
                    [
                        StaticPathConfig(
                            STATIC_URL_BASE,
                            str(frontend_dir),
                            cache_headers=False,
                        )
                    ]
                )
            hass.http.register_view(AetherNoiseStreamView())
            hass.http.register_view(AetherNoisePreviewView())
            hass.http.register_view(AetherNoiseExportView())
        async_register_websocket_commands(hass)
        hass.data[_ROUTES_REGISTERED_KEY] = True

    await _async_register_lovelace_resource(hass)
    if "frontend" in hass.config.components or hasattr(hass, "http"):
        with suppress(Exception):
            frontend.add_extra_js_url(hass, FRONTEND_SCRIPT_URL)

    _register_services(hass, coordinator)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_update_options))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload entities, services, speaker watchdogs, and the background DSP worker thread."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unload_ok:
        return False

    for svc in (
        SERVICE_START,
        SERVICE_RANDOM,
        SERVICE_STOP,
        SERVICE_PREVIEW_SOUNDSCAPE,
        SERVICE_GENERATE_EXPORT,
        SERVICE_DELETE_EXPORT,
    ):
        if hass.services.has_service(DOMAIN, svc):
            hass.services.async_remove(DOMAIN, svc)

    domain_data = hass.data.pop(DOMAIN, None)
    if isinstance(domain_data, dict):
        coordinator: AetherNoiseStationCoordinator | None = domain_data.get(
            "coordinator"
        )
        if coordinator is not None:
            await coordinator.async_unload()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Cleanly remove auto-registered Lovelace resource, `.storage/aether_noise`, and `.storage/aether_noise_exports`."""
    extra_urls = hass.data.get(frontend.DATA_EXTRA_MODULE_URL)
    if hasattr(extra_urls, "discard"):
        extra_urls.discard(FRONTEND_SCRIPT_URL)
    await _async_unregister_lovelace_resource(hass)
    await async_remove_all_storage(hass)
