"""Lists – Todo list entities for HA.

Two entity families:
- ListsListTodo: one TodoListEntity per non-archived list, its open items and those completed in the last 7 days
- ListsPersonTodo: one per active person, the same items where assigned_to matches
"""

from __future__ import annotations
import datetime as dt

import httpx
from homeassistant.components.todo import (
    TodoItem,
    TodoItemStatus,
    TodoListEntity,
    TodoListEntityFeature,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util
from homeassistant.util.ssl import get_default_context

from .const import DOMAIN
from .coordinator import ListsCoordinator, _parse_due

async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    coordinator: ListsCoordinator = hass.data[DOMAIN][entry.entry_id]
    seen_lists: set = set()
    seen_persons: set = set()

    def _add_new():
        """Add entities for lists/persons that appeared since the last refresh."""
        entities: list = []
        for lst in coordinator.data.get("lists", []):
            if lst.get("archived") or lst["id"] in seen_lists:
                continue
            seen_lists.add(lst["id"])
            entities.append(ListsListTodo(coordinator, entry, lst))

        for person in coordinator.data.get("persons", []):
            if not person.get("active", True) or person["entity_id"] in seen_persons:
                continue
            seen_persons.add(person["entity_id"])
            entities.append(ListsPersonTodo(coordinator, entry, person))

        if entities:
            async_add_entities(entities)

    _add_new()
    entry.async_on_unload(coordinator.async_add_listener(_add_new))


def _due_to_api(due: dt.date | dt.datetime | None) -> str | None:
    """Inverse of _parse_due, in the add-on's local-time format."""
    if due is None:
        return None
    if isinstance(due, dt.datetime):
        return dt_util.as_local(due).strftime("%Y-%m-%dT%H:%M")
    return due.isoformat()


def _item_to_todo(item: dict) -> TodoItem:
    status = (
        TodoItemStatus.COMPLETED
        if item.get("status") == "completed"
        else TodoItemStatus.NEEDS_ACTION
    )
    return TodoItem(
        uid=str(item["id"]),
        summary=item.get("title", "Item"),
        status=status,
        due=_parse_due(item.get("due_at")),
        description=item.get("notes") or None,
    )


def _edit_payload(current: dict, item: TodoItem) -> dict:
    """Fields an HA todo edit changes on an add-on item."""
    payload: dict = {}
    if item.summary is not None and item.summary != current.get("title"):
        payload["title"] = item.summary
    notes = item.description or ""
    if notes != (current.get("notes") or ""):
        payload["notes"] = notes
    due = _due_to_api(item.due)
    if due != (current.get("due_at") or None):
        payload["due_at"] = due
    now_done = item.status == TodoItemStatus.COMPLETED
    if item.status is not None and now_done != (current.get("status") == "completed"):
        payload["status"] = "completed" if now_done else "open"
    return payload


_EDIT_FEATURES = (
    TodoListEntityFeature.UPDATE_TODO_ITEM
    | TodoListEntityFeature.DELETE_TODO_ITEM
    | TodoListEntityFeature.SET_DESCRIPTION_ON_ITEM
    | TodoListEntityFeature.SET_DUE_DATE_ON_ITEM
    | TodoListEntityFeature.SET_DUE_DATETIME_ON_ITEM
)


class _BaseListsTodo(CoordinatorEntity, TodoListEntity):
    """Shared edit/complete/delete logic for Lists todo entities."""

    _attr_supported_features = _EDIT_FEATURES

    def _matches(self, item: dict) -> bool:
        raise NotImplementedError

    @property
    def todo_items(self) -> list[TodoItem]:
        items = []
        for it in self.coordinator.data.get("todo_items", []):
            if self._matches(it):
                items.append(_item_to_todo(it))
        return items

    async def async_update_todo_item(self, item: TodoItem) -> None:
        """Apply an edit from HA: rename, notes, due date, and complete/reopen."""
        current = next(
            (it for it in self.coordinator.data.get("todo_items", []) if str(it["id"]) == item.uid),
            None,
        )
        if current is None:
            raise HomeAssistantError(f"Lists item {item.uid} not found")
        url = f"{self.coordinator.addon_url}/api/items/{item.uid}"
        try:
            async with httpx.AsyncClient(verify=get_default_context(), timeout=10) as client:
                payload = _edit_payload(current, item)
                if payload:
                    (await client.patch(url, json=payload)).raise_for_status()
        except (httpx.HTTPError, OSError) as exc:
            name = item.summary or current.get("title") or item.uid
            raise HomeAssistantError(f"Failed to update '{name}' in Lists: {exc}") from exc
        await self.coordinator.async_refresh()

    async def async_delete_todo_items(self, uids: list[str]) -> None:
        """Remove items from the HA todo list.

        Completed items (what HA's 'Clear completed' removes) are archived, so
        Lists keeps them; open items are deleted.
        """
        completed = {
            str(it["id"]) for it in self.coordinator.data.get("todo_items", [])
            if it.get("status") == "completed"
        }
        try:
            async with httpx.AsyncClient(verify=get_default_context(), timeout=10) as client:
                for uid in uids:
                    url = f"{self.coordinator.addon_url}/api/items/{uid}"
                    if uid in completed:
                        resp = await client.patch(url, json={"status": "archived"})
                    else:
                        resp = await client.delete(url)
                    if resp.status_code != 404:  # 404: already removed in Lists
                        resp.raise_for_status()
        except (httpx.HTTPError, OSError) as exc:
            raise HomeAssistantError(f"Failed to delete items from Lists: {exc}") from exc
        finally:
            # Also after a failure: the items before it are already gone.
            await self.coordinator.async_refresh()


class ListsListTodo(_BaseListsTodo):
    """All items belonging to one list. New items from HA land in this list."""

    _attr_supported_features = _EDIT_FEATURES | TodoListEntityFeature.CREATE_TODO_ITEM

    def __init__(self, coordinator, entry, lst: dict):
        super().__init__(coordinator)
        self._list_id = lst["id"]
        self._fallback_list = lst  # name/icon until coordinator data has this list
        self._attr_unique_id = f"{entry.entry_id}_list_{lst['id']}_todo"

    def _current_list(self) -> dict:
        """This list's data as the coordinator currently knows it."""
        for lst in (self.coordinator.data or {}).get("lists", []):
            if lst.get("id") == self._list_id:
                return lst
        return self._fallback_list

    @property
    def available(self) -> bool:
        """Not once the list is deleted or archived: items added here would vanish."""
        return super().available and any(
            lst["id"] == self._list_id and not lst.get("archived")
            for lst in (self.coordinator.data or {}).get("lists", [])
        )

    @property
    def name(self) -> str:
        """Follow renames: a list renamed in the app renames its HA entity."""
        lst = self._current_list()
        return f"Lists {lst.get('icon') or '📋'} {lst['name']}"

    def _matches(self, item: dict) -> bool:
        return item.get("list_id") == self._list_id

    async def async_create_todo_item(self, item: TodoItem) -> None:
        body = {
            "list_id": self._list_id,
            "title": item.summary,
            "notes": item.description or "",
            "due_at": _due_to_api(item.due),
        }
        try:
            async with httpx.AsyncClient(verify=get_default_context(), timeout=10) as client:
                (await client.post(f"{self.coordinator.addon_url}/api/items/", json=body)).raise_for_status()
        except (httpx.HTTPError, OSError) as exc:
            raise HomeAssistantError(
                f"Failed to add '{item.summary}' to Lists {self._current_list()['name']}: {exc}"
            ) from exc
        await self.coordinator.async_refresh()


class ListsPersonTodo(_BaseListsTodo):
    """All items assigned to one person, across every list."""

    def __init__(self, coordinator, entry, person: dict):
        super().__init__(coordinator)
        self._person_id = person["entity_id"]
        name_slug = person["name"].lower().replace(" ", "_")
        self._attr_unique_id = f"{entry.entry_id}_{name_slug}_todo"
        self._attr_name = f"Lists {person['name']}"

    def _matches(self, item: dict) -> bool:
        return item.get("assigned_to") == self._person_id
