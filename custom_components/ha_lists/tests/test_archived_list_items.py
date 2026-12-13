"""Open items of an archived list must not reach HA's sensors, calendar or person to-dos.

/api/lists/ hides an archived list but /api/items/?status=open still returns
its items; the coordinator drops them.
"""
import asyncio
import httpx
import test_due_local_time as t

coordinator = t.coordinator

LISTS = [{"id": 1, "name": "Home", "archived": False}]          # list 2 "Old trip" archived -> hidden
ITEMS = [
    {"id": 7, "list_id": 1, "title": "Milk", "due_at": None, "assigned_to": "person.thomas"},
    {"id": 8, "list_id": 2, "title": "Book hotel", "due_at": "2026-01-01", "assigned_to": "person.thomas"},
]


def test_archived_list_items_not_counted(monkeypatch):
    def handler(req):
        p = req.url.path
        if p == "/api/health":
            return httpx.Response(200, json={})
        if p == "/api/persons/":
            return httpx.Response(200, json=[])
        if p == "/api/lists/":
            return httpx.Response(200, json=LISTS)
        return httpx.Response(200, json=ITEMS)
    real = httpx.AsyncClient
    monkeypatch.setattr(coordinator.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler)))
    c = coordinator.ListsCoordinator.__new__(coordinator.ListsCoordinator)
    c.addon_url = "http://addon"
    data = asyncio.run(c._async_update_data())
    assert data["open_count"] == 1
    assert data["overdue_count"] == 0
