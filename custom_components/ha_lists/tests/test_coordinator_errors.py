"""A 500 from the add-on fails the update instead of reading as empty data (WRE-577).

When the Lists add-on answers 500 on /api/persons/, /api/lists/ or /api/items/,
_async_update_data used to swallow it as an empty list, so HA showed
"Lists Open = 0" and empty to-do lists while the entities stayed available.
Each of those three responses now goes through raise_for_status(), which the
coordinator's except clause turns into UpdateFailed (entities unavailable).
/api/health stays tolerant: {} on non-200.

Reuses the coordinator module that test_due_local_time.py loads with stubbed
HA imports.
"""

from __future__ import annotations

import asyncio

import httpx
import pytest

import test_due_local_time as t

coordinator = t.coordinator

PERSONS = [{"id": 1, "name": "Alice"}]
LISTS = [{"id": 1, "name": "Home"}]
ITEMS = [{"id": 7, "list_id": 1, "title": "Milk", "due_at": None}]


def _coordinator():
    """A ListsCoordinator without __init__ (no HA event loop in these tests)."""
    c = coordinator.ListsCoordinator.__new__(coordinator.ListsCoordinator)
    c.addon_url = "http://addon"
    return c


def _client(monkeypatch, failing_path: str):
    """Serve /api/{persons,lists,items} with 200 JSON, /api/health too, except failing_path -> 500."""

    def handler(req):
        path = req.url.path
        if path == failing_path:
            return httpx.Response(500, json={"detail": "Internal Server Error"})
        if path == "/api/health":
            return httpx.Response(200, json={"status": "ok"})
        if path == "/api/persons/":
            return httpx.Response(200, json=PERSONS)
        if path == "/api/lists/":
            return httpx.Response(200, json=LISTS)
        return httpx.Response(200, json=ITEMS)

    real = httpx.AsyncClient
    monkeypatch.setattr(coordinator.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler)))


@pytest.mark.parametrize("path", ["/api/persons/", "/api/lists/", "/api/items/"])
def test_error_response_raises_update_failed(monkeypatch, path):
    _client(monkeypatch, path)
    with pytest.raises(coordinator.UpdateFailed):
        asyncio.run(_coordinator()._async_update_data())


def test_health_error_still_returns_data(monkeypatch):
    _client(monkeypatch, "/api/health")
    data = asyncio.run(_coordinator()._async_update_data())
    assert data["health"] == {}
    assert data["persons"] == PERSONS
    assert data["lists"] == LISTS
    assert data["items"] == ITEMS