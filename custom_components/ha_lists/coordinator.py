"""Lists – DataUpdateCoordinator for polling the add-on API."""

from __future__ import annotations
import asyncio
import logging
import datetime as dt
from datetime import timedelta

import httpx
from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util
from homeassistant.util.ssl import get_default_context

_LOGGER = logging.getLogger(__name__)
SCAN_INTERVAL = timedelta(minutes=1)
# Completed items stay visible (and can be unticked) in HA's to-do lists this long.
COMPLETED_VISIBLE_FOR = timedelta(days=7)


def _parse_due(value: str | None) -> dt.date | dt.datetime | None:
    """The add-on stores due_at as an ISO date ("2026-10-20") or a local datetime ("2026-10-20T18:00")."""
    if not value:
        return None
    if "T" not in value:
        return dt_util.parse_date(value)
    parsed = dt_util.parse_datetime(value)
    if parsed is None:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt_util.get_default_time_zone())


def _completed_since(item: dict, cutoff: dt.datetime) -> bool:
    """completed_at is SQLite's CURRENT_TIMESTAMP: "YYYY-MM-DD HH:MM:SS" in UTC."""
    value = item.get("completed_at")
    parsed = dt_util.parse_datetime(value) if value else None
    if parsed is None:
        return False
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)) >= cutoff


def _is_overdue(due: dt.date | dt.datetime | None, now: dt.datetime) -> bool:
    """A timed item is overdue once its time has passed, a date-only item from the next day."""
    if isinstance(due, dt.datetime):
        return due < now
    return due is not None and due < now.date()


class ListsCoordinator(DataUpdateCoordinator):
    """Fetch data from the Lists add-on API."""

    def __init__(self, hass: HomeAssistant, addon_url: str) -> None:
        super().__init__(hass, _LOGGER, name="Lists", update_interval=SCAN_INTERVAL)
        self.addon_url = addon_url.rstrip("/")

    async def _async_update_data(self) -> dict:
        now = dt_util.now()
        # To-do entities also show recently completed items, so a tick can be undone in HA.
        cutoff = now - COMPLETED_VISIBLE_FOR
        # Ask only for what HA shows. An add-on older than 1.4.30 ignores completed_since and
        # sends every completed item; the _completed_since filter below still applies.
        completed_since = cutoff.astimezone(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        try:
            async with httpx.AsyncClient(verify=get_default_context(), timeout=15) as client:
                results = await asyncio.gather(
                    client.get(f"{self.addon_url}/api/health"),
                    client.get(f"{self.addon_url}/api/persons/"),
                    client.get(f"{self.addon_url}/api/lists/"),
                    client.get(f"{self.addon_url}/api/items/", params={"status": "open"}),
                    client.get(
                        f"{self.addon_url}/api/items/",
                        params={"status": "completed", "completed_since": completed_since},
                    ),
                    return_exceptions=True,
                )

                for r in results:
                    if isinstance(r, Exception):
                        raise r

                health_resp, persons_resp, lists_resp, open_resp, completed_resp = results

                health = health_resp.json() if health_resp.status_code == 200 else {}
                persons_resp.raise_for_status()
                lists_resp.raise_for_status()
                open_resp.raise_for_status()
                completed_resp.raise_for_status()
                persons = persons_resp.json()
                lists = lists_resp.json()
                # /api/lists/ hides archived lists, /api/items/ does not: drop their items.
                live_list_ids = {lst["id"] for lst in lists}
                items = [
                    it for it in open_resp.json()
                    if it.get("list_id") in live_list_ids and it.get("status", "open") == "open"
                ]
                todo_items = items + [
                    it for it in completed_resp.json()
                    if it.get("list_id") in live_list_ids
                    and it.get("status") == "completed" and _completed_since(it, cutoff)
                ]
                overdue = [it for it in items if _is_overdue(_parse_due(it.get("due_at")), now)]

                return {
                    "health": health,
                    "persons": persons,
                    "lists": lists,
                    "items": items,
                    "todo_items": todo_items,
                    "overdue": overdue,
                    "overdue_count": len(overdue),
                    "open_count": len(items),
                }
        except (httpx.ConnectError, httpx.TimeoutException, OSError) as exc:
            raise UpdateFailed(
                f"Cannot connect to Lists add-on at {self.addon_url}. "
                f"Check the URL in the integration settings. Error: {exc}"
            ) from exc
        except Exception as exc:
            raise UpdateFailed(f"Error fetching lists data: {exc}") from exc
