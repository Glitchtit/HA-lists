"""due_at is stored as a date or a naive local datetime to the minute (WRE-579).

The UI reads it into <input type=datetime-local> and the HA integration
(_parse_due) reads a naive value as HA's local time, so a UTC value showed
hours off and free text such as "tomorrow" fell out of the calendar."""

from __future__ import annotations
import time

import pytest


@pytest.fixture
def helsinki(monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Helsinki")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


@pytest.fixture
def list_id(helsinki, client):
    return client.post("/api/lists/", json={"name": "L"}).json()["id"]


@pytest.mark.parametrize("given, stored", [
    ("2026-06-01T17:00:00Z", "2026-06-01T20:00"),       # UTC -> Helsinki summer time
    ("2026-01-15T17:00:00+00:00", "2026-01-15T19:00"),  # winter time
    ("2026-06-01T17:00:00+03:00", "2026-06-01T17:00"),
    ("2026-06-01T17:00", "2026-06-01T17:00"),           # what the UI sends
    ("2026-06-01T17:00:45", "2026-06-01T17:00"),
    ("2026-06-01 17:00", "2026-06-01T17:00"),
    ("2026-06-01", "2026-06-01"),                       # what HA's to-do date picker sends
])
def test_due_at_is_stored_as_date_or_local_minutes(client, list_id, given, stored):
    r = client.post("/api/items/", json={"list_id": list_id, "title": "T", "due_at": given})
    assert r.status_code == 201, r.text
    assert r.json()["due_at"] == stored

    item_id = r.json()["id"]
    r = client.patch(f"/api/items/{item_id}", json={"due_at": given})
    assert r.status_code == 200, r.text
    assert r.json()["due_at"] == stored


@pytest.mark.parametrize("given", ["tomorrow", "2026-13-01", "2026-06-01T25:00", "01.06.2026", "20260601"])
def test_due_at_that_is_not_a_date_is_refused(client, list_id, given):
    r = client.post("/api/items/", json={"list_id": list_id, "title": "T", "due_at": given})
    assert r.status_code == 422
    assert client.get("/api/items/", params={"list_id": list_id}).json() == []

    item_id = client.post("/api/items/", json={"list_id": list_id, "title": "T"}).json()["id"]
    assert client.patch(f"/api/items/{item_id}", json={"due_at": given}).status_code == 422


def test_due_at_can_be_cleared(client, list_id):
    item_id = client.post(
        "/api/items/", json={"list_id": list_id, "title": "T", "due_at": "2026-06-01"}
    ).json()["id"]
    assert client.patch(f"/api/items/{item_id}", json={"due_at": None}).json()["due_at"] is None
    client.patch(f"/api/items/{item_id}", json={"due_at": "2026-06-01"})
    assert client.patch(f"/api/items/{item_id}", json={"due_at": ""}).json()["due_at"] is None


def test_existing_free_text_due_at_is_still_readable(client, list_id, tmp_db):
    """No migration: rows written before validation are returned as they are."""
    item_id = client.post("/api/items/", json={"list_id": list_id, "title": "T"}).json()["id"]
    tmp_db.execute("UPDATE items SET due_at = 'tomorrow' WHERE id = ?", (item_id,))
    tmp_db.commit()
    r = client.get(f"/api/items/{item_id}")
    assert r.status_code == 200
    assert r.json()["due_at"] == "tomorrow"
