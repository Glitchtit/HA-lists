"""Lists – Config flow for HA integration."""

from __future__ import annotations
import logging
import voluptuous as vol
import httpx
from homeassistant import config_entries
from homeassistant.components.hassio import get_supervisor_client
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResult
from homeassistant.helpers.hassio import is_hassio
from homeassistant.util.ssl import get_default_context

from .const import DOMAIN, CONF_ADDON_URL, DEFAULT_ADDON_URL, ADDON_SLUG

_LOGGER = logging.getLogger(__name__)


async def _discover_addon_url(hass: HomeAssistant) -> str | None:
    """Try to auto-discover the add-on URL via the Supervisor."""
    if not is_hassio(hass):
        return None
    try:
        # HA's own Supervisor client: calling http://supervisor with SUPERVISOR_TOKEN
        # from Core is deprecated and stops working in HA 2027.6.
        client = get_supervisor_client(hass)
        # Store add-ons carry a repository prefix (e.g. "0a9ed235_ha_lists"),
        # so find the full slug before asking for its hostname.
        slug = next(
            (
                a.slug
                for a in await client.addons.list()
                if a.slug == ADDON_SLUG or a.slug.endswith(f"_{ADDON_SLUG}")
            ),
            None,
        )
        if slug is None:
            return None
        info = await client.addons.addon_info(slug)
        host = info.hostname or (str(info.ip_address) if info.ip_address else None)
        if host:
            return f"http://{host}:8099"
    except Exception as e:
        _LOGGER.debug("Supervisor add-on discovery failed: %s", e)
    return None


async def _test_connection(url: str) -> bool:
    """Return True if the add-on health endpoint responds OK."""
    try:
        async with httpx.AsyncClient(verify=get_default_context(), timeout=5) as client:
            resp = await client.get(f"{url.rstrip('/')}/api/health")
            return resp.status_code == 200
    except Exception:
        return False


class ListsConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for Lists."""

    VERSION = 1

    async def async_step_user(self, user_input=None) -> FlowResult:
        """Handle the initial step."""
        errors = {}
        discovered_url = await _discover_addon_url(self.hass)

        if user_input is not None:
            addon_url = user_input[CONF_ADDON_URL].rstrip("/")
            if not await _test_connection(addon_url):
                errors[CONF_ADDON_URL] = "cannot_connect"
            else:
                await self.async_set_unique_id(DOMAIN)
                self._abort_if_unique_id_configured(
                    updates={CONF_ADDON_URL: addon_url}
                )
                return self.async_create_entry(
                    title="Lists",
                    data={CONF_ADDON_URL: addon_url},
                )

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema({
                vol.Required(
                    CONF_ADDON_URL,
                    default=discovered_url or DEFAULT_ADDON_URL,
                ): str,
            }),
            errors=errors,
        )
