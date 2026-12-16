"""Items ticked off in HA stay in HA's to-do lists for a week, so a tick can be undone there.

The coordinator used to ask the add-on for open items only, so a completed item
vanished from the to-do entities and the reopen branch of async_update_todo_item
could never run. Counts, overdue and the calendar still use open items only.
"""
import asyncio
import datetime as dt

import httpx
import pytest

import test_due_local_time as t        # first: real coordinator stubs
import test_todo_errors as tt           # loads todo.py with stubs

coordinator = t.coordinator
todo_mod = tt.todo_mod


def _utc(days_ago: float) -> str:
    """completed_at as the add-on stores it: SQLite CURRENT_TIMESTAMP, UTC."""
    when = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days_ago)
    return when.strftime("%Y-%m-%d %H:%M:%S")


ITEMS = [
    {"id": 7, "list_id": 1, "title": "Milk", "status": "open", "due_at": None},
    {"id": 8, "list_id": 1, "title": "Bread", "status": "completed", "due_at": "2026-01-01",
     "completed_at": _utc(1), "assigned_to": "person.thomas"},
    {"id": 9, "list_id": 1, "title": "Old eggs", "status": "completed", "due_at": None,
     "completed_at": _utc(8)},
    {"id": 10, "list_id": 1, "title": "No stamp", "status": "completed", "due_at": None,
     "completed_at": None},
    {"id": 11, "list_id": 1, "title": "Shelved", "status": "archived", "due_at": None},
    {"id": 12, "list_id": 2, "title": "Archived list", "status": "completed", "due_at": None,
     "completed_at": _utc(1)},
]


def _fetch(monkeypatch):
    seen = []

    def handler(req):
        p = req.url.path
        if p == "/api/items/":
            seen.append(dict(req.url.params))
            st = req.url.params.get("status")
            return httpx.Response(200, json=[i for i in ITEMS if not st or i["status"] == st])
        if p == "/api/lists/":
            return httpx.Response(200, json=[{"id": 1, "name": "Home", "archived": False}])
        return httpx.Response(200, json=[] if p == "/api/persons/" else {})

    real = httpx.AsyncClient
    monkeypatch.setattr(coordinator.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler)))
    c = coordinator.ListsCoordinator.__new__(coordinator.ListsCoordinator)
    c.addon_url = "http://addon"
    return asyncio.run(c._async_update_data()), seen


def test_completed_items_reach_the_todo_lists(monkeypatch):
    # The mock ignores completed_since, like an add-on older than 1.4.30: the
    # coordinator's own 7-day filter still drops "Old eggs".
    data, _ = _fetch(monkeypatch)
    assert [i["title"] for i in data["todo_items"]] == ["Milk", "Bread"]


def test_asks_only_for_open_and_recently_completed_items(monkeypatch):
    """Not every item ever made: open ones, and those completed in the last 7 days."""
    before = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=7)
    _, seen = _fetch(monkeypatch)
    after = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=7)
    assert sorted(p["status"] for p in seen) == ["completed", "open"]
    assert next(p for p in seen if p["status"] == "open") == {"status": "open"}
    done = next(p for p in seen if p["status"] == "completed")
    assert set(done) == {"status", "completed_since"}
    since = dt.datetime.strptime(done["completed_since"], "%Y-%m-%d %H:%M:%S").replace(
        tzinfo=dt.timezone.utc)
    assert before.replace(microsecond=0) <= since <= after


def test_counts_and_calendar_items_stay_open_only(monkeypatch):
    data, _ = _fetch(monkeypatch)
    assert [i["title"] for i in data["items"]] == ["Milk"]
    assert data["open_count"] == 1
    assert data["overdue_count"] == 0   # Bread is overdue but done


def test_completed_item_shows_completed_and_can_be_unticked(monkeypatch):
    data, _ = _fetch(monkeypatch)
    for it in data["todo_items"]:
        it["due_at"] = None   # todo.py is loaded with _parse_due stubbed to None
    calls = []

    class Client:
        def __init__(self, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, json=None):
            calls.append(url)
            return httpx.Response(200, request=httpx.Request("POST", url))

        async def patch(self, url, json=None):
            calls.append(url)
            return httpx.Response(200, request=httpx.Request("PATCH", url))

    monkeypatch.setattr(todo_mod.httpx, "AsyncClient", Client)

    async def _refresh():
        pass

    ent = todo_mod.ListsListTodo.__new__(todo_mod.ListsListTodo)
    ent._list_id = 1
    ent.coordinator = type("C", (), {"data": data, "addon_url": "http://addon",
                                     "async_refresh": staticmethod(_refresh)})()
    bread = next(i for i in ent.todo_items if i.summary == "Bread")
    assert bread.status == todo_mod.TodoItemStatus.COMPLETED

    bread.status = todo_mod.TodoItemStatus.NEEDS_ACTION
    asyncio.run(ent.async_update_todo_item(bread))
    assert calls == ["http://addon/api/items/8/reopen"]
