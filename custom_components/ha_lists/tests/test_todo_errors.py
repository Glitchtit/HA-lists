"""Editing, deleting or adding a Lists item in HA says why when Lists fails.

async_update_todo_item / async_delete_todo_items / async_create_todo_item must
turn a refused request (4xx/5xx) or a dead connection into a HomeAssistantError
with the reason, not let the raw httpx error reach HA as 'Unknown error'. The
add-on HTTP API is faked by swapping the module's httpx.AsyncClient, as in
HA-storage's tests/test_todo_update.py.
"""

import asyncio
import enum
import importlib.util
import os
import sys
import types
from dataclasses import dataclass
from types import SimpleNamespace

import httpx
import pytest

# ── Stubs for the HA pieces todo.py imports that conftest.py does not cover ──


class _TodoItemStatus(str, enum.Enum):
    NEEDS_ACTION = "needs_action"
    COMPLETED = "completed"


@dataclass
class _TodoItem:
    uid: str | None = None
    summary: str | None = None
    status: _TodoItemStatus | None = None
    due: object = None
    description: str | None = None


class _Feature(enum.IntFlag):
    CREATE_TODO_ITEM = 1
    DELETE_TODO_ITEM = 2
    UPDATE_TODO_ITEM = 4
    SET_DUE_DATE_ON_ITEM = 16
    SET_DUE_DATETIME_ON_ITEM = 32
    SET_DESCRIPTION_ON_ITEM = 64


class _CoordinatorEntity:
    def __init__(self, coordinator):
        self.coordinator = coordinator

    @property
    def available(self):
        return self.coordinator.last_update_success


def _module(name, **attrs):
    mod = sys.modules.get(name) or types.ModuleType(name)
    for key, value in attrs.items():
        if not hasattr(mod, key):
            setattr(mod, key, value)
    sys.modules[name] = mod
    return mod


_module(
    "homeassistant.components.todo",
    TodoItem=_TodoItem,
    TodoItemStatus=_TodoItemStatus,
    TodoListEntity=object,
    TodoListEntityFeature=_Feature,
)
_module("homeassistant.helpers.entity_platform", AddEntitiesCallback=object)
_module("homeassistant.helpers.update_coordinator", CoordinatorEntity=_CoordinatorEntity)
# todo.py only needs dt_util.as_local for due dates, which these tests leave empty.
# Set the attribute without registering homeassistant.util.dt, so the due-time
# tests' own stub of that module is not displaced.
_ha_util = sys.modules["homeassistant.util"]
if not hasattr(_ha_util, "dt"):
    _ha_util.dt = types.SimpleNamespace(as_local=lambda d: d)

# Load todo.py as a submodule of a bare package (skipping __init__.py), with
# coordinator.py stubbed, so the services tests' "ha_lists" stub can't shadow it.
_PKG = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
_PKG_NAME = "ha_lists_todo_under_test"
_pkg = types.ModuleType(_PKG_NAME)
_pkg.__path__ = [_PKG]
sys.modules[_PKG_NAME] = _pkg
sys.modules[f"{_PKG_NAME}.coordinator"] = types.SimpleNamespace(
    ListsCoordinator=object, _parse_due=lambda value: None
)
_spec = importlib.util.spec_from_file_location(f"{_PKG_NAME}.todo", os.path.join(_PKG, "todo.py"))
todo_mod = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = todo_mod
_spec.loader.exec_module(todo_mod)

HomeAssistantError = todo_mod.HomeAssistantError
TodoItem = todo_mod.TodoItem
TodoItemStatus = todo_mod.TodoItemStatus

ADDON_URL = "http://lists:8099"
MILK = {"id": 7, "list_id": 1, "title": "Milk", "status": "open", "notes": "", "due_at": None}


class _FakeClient:
    """Records the calls and answers with whatever the current test configured."""

    calls: list = []
    response: httpx.Response | None = None
    raises: Exception | None = None

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def _call(self, method, url, json=None):
        _FakeClient.calls.append((method, url, json))
        if _FakeClient.raises is not None:
            raise _FakeClient.raises
        return _FakeClient.response

    async def patch(self, url, json=None):
        return await self._call("PATCH", url, json)

    async def post(self, url, json=None):
        return await self._call("POST", url, json)

    async def delete(self, url):
        return await self._call("DELETE", url)


def _response(status):
    # raise_for_status() needs a request attached, like a real httpx.Response.
    return httpx.Response(status, request=httpx.Request("POST", "http://x"))


@pytest.fixture
def entity(monkeypatch):
    _FakeClient.calls = []
    _FakeClient.response = None
    _FakeClient.raises = None
    monkeypatch.setattr(todo_mod.httpx, "AsyncClient", _FakeClient)

    refreshed = []

    async def _refresh():
        refreshed.append(True)

    coordinator = SimpleNamespace(
        data={"todo_items": [dict(MILK)]}, addon_url=ADDON_URL, async_refresh=_refresh
    )
    ent = todo_mod.ListsListTodo(
        coordinator, SimpleNamespace(entry_id="e1"), {"id": 1, "name": "Shopping"}
    )
    ent.refreshed = refreshed
    return ent


def _tick():
    return TodoItem(uid="7", summary="Milk", status=TodoItemStatus.COMPLETED)


# --- update (tick, rename) ---------------------------------------------------


def test_tick_refused_raises_with_reason(entity):
    _FakeClient.response = _response(500)
    with pytest.raises(HomeAssistantError, match="Failed to update 'Milk' in Lists: .*500"):
        asyncio.run(entity.async_update_todo_item(_tick()))
    assert _FakeClient.calls == [("PATCH", f"{ADDON_URL}/api/items/7", {"status": "completed"})]
    assert entity.refreshed == []


def test_rename_connection_error_raises(entity):
    _FakeClient.raises = httpx.ConnectError("boom")
    item = TodoItem(uid="7", summary="Oat milk", status=TodoItemStatus.NEEDS_ACTION)
    with pytest.raises(HomeAssistantError, match="Failed to update 'Oat milk' in Lists: boom"):
        asyncio.run(entity.async_update_todo_item(item))
    assert _FakeClient.calls[0][:2] == ("PATCH", f"{ADDON_URL}/api/items/7")
    assert entity.refreshed == []


def test_tick_timeout_raises(entity):
    _FakeClient.raises = httpx.ReadTimeout("timed out")
    with pytest.raises(HomeAssistantError, match="timed out"):
        asyncio.run(entity.async_update_todo_item(_tick()))


def test_tick_success_refreshes(entity):
    _FakeClient.response = _response(200)
    asyncio.run(entity.async_update_todo_item(_tick()))
    assert entity.refreshed == [True]


def test_rename_and_tick_is_one_request(entity):
    """Two requests could half-succeed: renamed, but not ticked off."""
    _FakeClient.response = _response(200)
    item = TodoItem(uid="7", summary="Oat milk", status=TodoItemStatus.COMPLETED)
    asyncio.run(entity.async_update_todo_item(item))
    assert _FakeClient.calls == [
        ("PATCH", f"{ADDON_URL}/api/items/7", {"title": "Oat milk", "status": "completed"})
    ]


def test_unknown_item_still_not_found(entity):
    item = TodoItem(uid="99", summary="Bread", status=TodoItemStatus.COMPLETED)
    with pytest.raises(HomeAssistantError, match="Lists item 99 not found"):
        asyncio.run(entity.async_update_todo_item(item))
    assert _FakeClient.calls == []


# --- delete ------------------------------------------------------------------


def test_delete_refused_raises_with_reason(entity):
    _FakeClient.response = _response(500)
    with pytest.raises(HomeAssistantError, match="Failed to delete items from Lists: .*500"):
        asyncio.run(entity.async_delete_todo_items(["7"]))
    assert _FakeClient.calls[0][:2] == ("DELETE", f"{ADDON_URL}/api/items/7")


def _answer_by_id(monkeypatch, statuses):
    async def call(self, method, url, json=None):
        _FakeClient.calls.append((method, url, json))
        return _response(statuses[url.rsplit("/", 1)[1]])

    monkeypatch.setattr(_FakeClient, "_call", call)


def test_clear_completed_skips_an_item_that_is_already_gone(entity, monkeypatch):
    entity.coordinator.data["todo_items"] = [
        {"id": i, "list_id": 1, "title": "x", "status": "completed"} for i in (7, 8, 9)
    ]
    _answer_by_id(monkeypatch, {"7": 404, "8": 200, "9": 200})
    asyncio.run(entity.async_delete_todo_items(["7", "8", "9"]))
    assert [c[1][-1] for c in _FakeClient.calls] == ["7", "8", "9"]
    assert entity.refreshed == [True]


def test_delete_that_fails_halfway_refreshes_and_raises(entity, monkeypatch):
    _answer_by_id(monkeypatch, {"7": 204, "8": 500})
    with pytest.raises(HomeAssistantError, match="500"):
        asyncio.run(entity.async_delete_todo_items(["7", "8"]))
    assert entity.refreshed == [True]


def test_delete_connection_error_raises(entity):
    _FakeClient.raises = httpx.ConnectError("boom")
    with pytest.raises(HomeAssistantError, match="boom"):
        asyncio.run(entity.async_delete_todo_items(["7"]))


def test_delete_success_refreshes(entity):
    _FakeClient.response = _response(200)
    asyncio.run(entity.async_delete_todo_items(["7", "8"]))
    assert [c[1] for c in _FakeClient.calls] == [
        f"{ADDON_URL}/api/items/7",
        f"{ADDON_URL}/api/items/8",
    ]
    assert entity.refreshed == [True]


def test_delete_completed_item_archives_it(entity):
    """HA's 'Clear completed' must not delete the item from Lists for good."""
    entity.coordinator.data["todo_items"].append(
        {"id": 8, "list_id": 1, "title": "Eggs", "status": "completed"}
    )
    _FakeClient.response = _response(200)
    asyncio.run(entity.async_delete_todo_items(["8"]))
    assert _FakeClient.calls == [("PATCH", f"{ADDON_URL}/api/items/8", {"status": "archived"})]
    assert entity.refreshed == [True]


def test_delete_open_item_still_deletes(entity):
    _FakeClient.response = _response(204)
    asyncio.run(entity.async_delete_todo_items(["7"]))
    assert _FakeClient.calls == [("DELETE", f"{ADDON_URL}/api/items/7", None)]


# --- create ------------------------------------------------------------------


def test_create_refused_raises_with_reason(entity):
    _FakeClient.response = _response(500)
    item = TodoItem(summary="Bread")
    with pytest.raises(HomeAssistantError, match="Failed to add 'Bread' to Lists Shopping: .*500"):
        asyncio.run(entity.async_create_todo_item(item))
    assert _FakeClient.calls[0][:2] == ("POST", f"{ADDON_URL}/api/items/")
    assert entity.refreshed == []


def test_create_connection_error_raises(entity):
    _FakeClient.raises = httpx.ConnectError("boom")
    with pytest.raises(HomeAssistantError, match="boom"):
        asyncio.run(entity.async_create_todo_item(TodoItem(summary="Bread")))


def test_create_success_refreshes(entity):
    _FakeClient.response = _response(201)
    asyncio.run(entity.async_create_todo_item(TodoItem(summary="Bread")))
    assert _FakeClient.calls[0][2]["title"] == "Bread"
    assert entity.refreshed == [True]
