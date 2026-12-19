"""WebSocket API for Aether Noise supporting real-time sync for normal (non-admin) users."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.components.http.auth import (
    STORAGE_KEY as HTTP_AUTH_STORAGE_KEY,
    async_sign_path,
)
from homeassistant.components.websocket_api import ActiveConnection
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
import voluptuous as vol

from .const import (
    DOMAIN,
    EXPORT_SIGN_EXPIRATION_SECONDS,
    PREVIEW_SIGN_EXPIRATION_SECONDS,
)
from .storage import AetherNoiseStationCoordinator


def _get_coordinator(hass: HomeAssistant) -> AetherNoiseStationCoordinator | None:
    domain_data = hass.data.get(DOMAIN)
    if not isinstance(domain_data, dict):
        return None
    return domain_data.get("coordinator")


def _sign_path_for_caller(
    hass: HomeAssistant,
    raw_path: str,
    connection: ActiveConnection,
    *,
    expiration_seconds: int = PREVIEW_SIGN_EXPIRATION_SECONDS,
) -> str:
    """Issue a short-lived per-caller signed URL (`?authSig=...`), preserving any `?v=` query parameter."""
    refresh_token_id = getattr(connection, "refresh_token_id", None)
    try:
        if refresh_token_id:
            return async_sign_path(
                hass,
                raw_path,
                timedelta(seconds=expiration_seconds),
                refresh_token_id=refresh_token_id,
            )
        use_content_user = HTTP_AUTH_STORAGE_KEY in hass.data
        return async_sign_path(
            hass,
            raw_path,
            timedelta(seconds=expiration_seconds),
            use_content_user=use_content_user,
        )
    except Exception:
        return raw_path


@callback
def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register Aether Noise WebSocket commands (available to all authenticated household users)."""
    websocket_api.async_register_command(hass, ws_get_state)
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_mutate)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aether_noise/get_state",
    }
)
@websocket_api.async_response
async def ws_get_state(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return current Aether Noise station, subscriber, and card settings state."""
    coordinator = _get_coordinator(hass)
    if coordinator is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aether Noise integration is not loaded.",
        )
        return
    await coordinator.async_load()
    user_id = connection.user.id if connection.user else None
    connection.send_result(msg["id"], coordinator.get_state_for_user(user_id))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aether_noise/subscribe",
    }
)
@websocket_api.async_response
async def ws_subscribe(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to real-time Aether Noise station & broadcast status updates."""
    coordinator = _get_coordinator(hass)
    if coordinator is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aether Noise integration is not loaded.",
        )
        return
    await coordinator.async_load()
    msg_id = msg["id"]
    user_id = connection.user.id if connection.user else None

    @callback
    def _push_update() -> None:
        connection.send_message(
            websocket_api.event_message(
                msg_id, coordinator.get_state_for_user(user_id)
            )
        )

    connection.subscriptions[msg_id] = coordinator.async_subscribe(_push_update)
    connection.send_result(msg_id)
    _push_update()


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aether_noise/mutate",
        vol.Required("action"): str,
        vol.Optional("payload", default={}): dict,
        vol.Optional("op_id"): vol.Any(str, None),
    }
)
@websocket_api.async_response
async def ws_mutate(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Execute an ACL-validated station or card mutation for any authorized household user."""
    coordinator = _get_coordinator(hass)
    if coordinator is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aether Noise integration is not loaded.",
        )
        return
    try:
        state, meta = await coordinator.async_mutate(
            user=connection.user,
            action=msg["action"],
            payload=msg.get("payload") or {},
            op_id=msg.get("op_id"),
        )
    except Unauthorized:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNAUTHORIZED,
            "You do not have permission for this action.",
        )
        return
    except KeyError as err:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_NOT_FOUND,
            str(err),
        )
        return
    except ValueError as err:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            str(err),
        )
        return
    except HomeAssistantError as err:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_HOME_ASSISTANT_ERROR,
            str(err),
        )
        return

    raw_preview_path = meta.pop("preview_raw_path", None)
    if isinstance(raw_preview_path, str) and raw_preview_path:
        signed_url = _sign_path_for_caller(
            hass,
            raw_preview_path,
            connection,
            expiration_seconds=PREVIEW_SIGN_EXPIRATION_SECONDS,
        )
        if isinstance(meta.get("preview"), dict):
            meta["preview"]["preview_url"] = signed_url
        meta["preview_url"] = signed_url

    raw_export_path = meta.pop("export_raw_path", None)
    if isinstance(raw_export_path, str) and raw_export_path:
        meta["download_url"] = _sign_path_for_caller(
            hass,
            raw_export_path,
            connection,
            expiration_seconds=EXPORT_SIGN_EXPIRATION_SECONDS,
        )

    connection.send_result(msg["id"], {"state": state, "meta": meta})
