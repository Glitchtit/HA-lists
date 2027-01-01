"""Undo: every kind of change goes away and comes back exactly, and nobody
else's later work is lost."""

import gzip
import itertools
import os
import pathlib
import sqlite3
import threading
import time

import pytest

import database
import undo

_ids = itertools.count()


def tables(conn, *, stamps=False):
    """Everything the user can see, derived tables included."""
    out = {}
    for t in (*undo.TABLES, "note_links", "search_index", "persons"):
        rows = [dict(r) for r in conn.execute(f"SELECT * FROM {t}")]
        for r in rows:
            if not stamps:
                r.pop("updated_at", None)
        out[t] = sorted(rows, key=repr)
    return out


def check(conn):
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    assert not conn.in_transaction


class Page:
    """An open page: every action gets an id, like the frontend does it."""

    def __init__(self, client):
        self.client = client

    def do(self, method, url, step=None, ok=True, **kwargs):
        step = step or f"page-step-{next(_ids):010}"
        r = self.client.request(method, f"/api{url}", headers={undo.HEADER: step}, **kwargs)
        assert not ok or r.status_code < 300, r.text
        return r

    def undo(self, step, status=200):
        r = self.client.post(f"/api/undo/{step}")
        assert r.status_code == status, r.text
        return r.json()


@pytest.fixture
def page(client):
    return Page(client)


@pytest.fixture
def world(client, tmp_db):
    """Some of everything, linked together. Made without the header."""
    def post(url, **data):
        r = client.post(f"/api{url}", json=data)
        assert r.status_code < 300, r.text
        return r.json()

    w = {}
    tmp_db.execute("INSERT INTO persons (entity_id, name) VALUES ('person.a', 'A')")
    tmp_db.commit()
    w["folder"] = post("/folders/", name="Home")["id"]
    w["folder2"] = post("/folders/", name="Work")["id"]
    w["list"] = post("/lists/", name="Shopping", folder_id=w["folder"])["id"]
    w["list2"] = post("/lists/", name="Garden")["id"]
    w["item"] = post("/items/", list_id=w["list"], title="Milk", notes="2 l", assigned_to="person.a")["id"]
    w["item2"] = post("/items/", list_id=w["list"], title="Bread")["id"]
    post(f"/items/{w['item']}/tags/food")
    post(f"/items/{w['item2']}/tags/food")
    w["tag"] = client.get("/api/tags/").json()[0]["id"]
    w["subtask"] = post("/subtasks/", item_id=w["item"], title="Go to the shop")["id"]
    w["note"] = post("/notes/", title="Plan", body="See [[Other]] #idea", folder_id=w["folder"])["id"]
    w["note2"] = post("/notes/", title="Other", body="Back to [[Plan]] and ![[Plan]]")["id"]
    post(f"/notes/{w['note']}/aliases", alias="The plan")
    client.patch(f"/api/folders/{w['folder']}", json={"folder_note_id": w["note"]})
    w["table"] = post("/tables/", name="Budget", folder_id=w["folder"])["id"]
    w["board"] = post("/boards/", name="Trip", folder_id=w["folder"])["id"]
    nodes = f"/boards/{w['board']}/nodes"
    w["group"] = post(nodes, kind="group", title="Outer")["id"]
    w["inner"] = post(nodes, kind="group", title="Inner", parent_group_id=w["group"])["id"]
    w["card"] = post(nodes, kind="card", title="Tent", body="[[Plan]]", x=0.1 + 0.2,
                     y=123.45678901234567, parent_group_id=w["inner"])["id"]
    w["card2"] = post(nodes, kind="list", ref_id=w["list"])["id"]
    w["edge"] = post(f"/boards/{w['board']}/edges", source_node_id=w["card"],
                     target_node_id=w["card2"], label="needs")["id"]
    # Old, so a stamp that did not come back is noticed.
    for t in undo.TABLES:
        if any(c["name"] == "updated_at" for c in tmp_db.execute(f"PRAGMA table_info({t})")):
            tmp_db.execute(f"UPDATE {t} SET updated_at = '2026-01-01 00:00:00'")
    tmp_db.commit()
    return w


ACTIONS = {
    "add folder": ("POST", "/folders/", {"name": "New"}),
    "rename folder": ("PATCH", "/folders/{folder}", {"name": "House"}),
    "delete folder “Home”": ("DELETE", "/folders/{folder}", None),
    "duplicate folder": ("POST", "/folders/{folder}/duplicate", None),
    "add list": ("POST", "/lists/", {"name": "New", "folder_id": 1}),
    "move list “Shopping”": ("PATCH", "/lists/{list}", {"folder_id": 2}),
    "archive list “Shopping”": ("PATCH", "/lists/{list}", {"archived": True}),
    "delete list “Shopping”": ("DELETE", "/lists/{list}", None),
    "add list “Shopping (copy)”": ("POST", "/lists/{list}/duplicate", None),
    "add task": ("POST", "/items/", {"list_id": 1, "title": "Eggs"}),
    "edit task": ("PATCH", "/items/{item}", {"notes": "3 l", "due_at": "2027-01-01", "priority": 2}),
    "complete task “Milk”": ("POST", "/items/{item}/complete?completed_by=person.a", None),
    "move task “Milk”": ("PATCH", "/items/{item}", {"list_id": 2}),
    "delete task “Milk”": ("DELETE", "/items/{item}", None),
    "add task “Milk (copy)”": ("POST", "/items/{item}/duplicate", None),
    "add tag “new”": ("POST", "/items/{item}/tags/new", None),
    "remove tag “food”": ("DELETE", "/items/{item}/tags/food", None),
    "rename tag": ("PATCH", "/tags/{tag}", {"name": "groceries"}),
    "delete tag": ("DELETE", "/tags/{tag}", None),
    "add subtask": ("POST", "/subtasks/", {"item_id": 1, "title": "Pay"}),
    "complete subtask": ("POST", "/subtasks/{subtask}/toggle", None),
    "rename subtask": ("PATCH", "/subtasks/{subtask}", {"title": "Drive"}),
    "delete subtask “Go to the shop”": ("DELETE", "/subtasks/{subtask}", None),
    "add note": ("POST", "/notes/", {"title": "New", "body": "[[Plan]]"}),
    "rename note “Big plan”": ("PATCH", "/notes/{note}", {"title": "Big plan"}),
    "rename to a title no link can hold": ("PATCH", "/notes/{note}", {"title": "A|B"}),
    "edit note": ("PATCH", "/notes/{note}", {"body": "Now [[Plan]]"}),
    "delete note “Plan”": ("DELETE", "/notes/{note}", None),
    "duplicate note": ("POST", "/notes/{note}/duplicate", None),
    "add alias “Second”": ("POST", "/notes/{note}/aliases", {"alias": "Second"}),
    "delete alias “The plan”": ("DELETE", "/notes/{note}/aliases/The%20plan", None),
    "rename note tag": ("POST", "/notes/tags/rename", {"old": "idea", "new": "thought"}),
    "add table": ("POST", "/tables/", {"name": "New"}),
    "rename table": ("PATCH", "/tables/{table}", {"name": "Costs"}),
    "delete table “Budget”": ("DELETE", "/tables/{table}", None),
    "duplicate table": ("POST", "/tables/{table}/duplicate", None),
    "add board": ("POST", "/boards/", {"name": "New"}),
    "rename board": ("PATCH", "/boards/{board}", {"name": "Journey"}),
    "delete board “Trip”": ("DELETE", "/boards/{board}", None),
    "duplicate board": ("POST", "/boards/{board}/duplicate", None),
    "add card": ("POST", "/boards/{board}/nodes", {"kind": "card", "x": 1.1}),
    "edit card": ("PATCH", "/boards/{board}/nodes/{card}", {"color": "red", "width": 300.7}),
    "lock card “Tent”": ("PATCH", "/boards/{board}/nodes/{card}", {"locked": True}),
    "delete card “Tent”": ("DELETE", "/boards/{board}/nodes/{card}", None),
    "delete card “Shopping”": ("DELETE", "/boards/{board}/nodes/{card2}", None),
    "delete group “Outer”": ("DELETE", "/boards/{board}/nodes/{group}", None),
    "delete group “Inner”": ("DELETE", "/boards/{board}/nodes/{inner}", None),
    "move 3 cards": ("POST", "/boards/{board}/nodes/{group}/translate", {"dx": 0.1, "dy": 7}),
    "move 2 cards": ("POST", "/boards/{board}/nodes/bulk-positions",
                     {"positions": [{"id": 3, "x": 1 / 3, "y": 2}, {"id": 4, "x": 5, "y": 6}]}),
    "add link": ("POST", "/boards/{board}/edges", {"source_node_id": 4, "target_node_id": 3}),
    "edit link": ("PATCH", "/boards/{board}/edges/{edge}", {"label": "wants"}),
    "delete link “needs”": ("DELETE", "/boards/{board}/edges/{edge}", None),
}


@pytest.mark.parametrize("name", ACTIONS)
def test_round_trip(page, world, tmp_db, name):
    method, url, body = ACTIONS[name]
    before, before_stamps = tables(tmp_db), tables(tmp_db, stamps=True)
    r = page.do(method, url.format(**world), json=body)
    after = tables(tmp_db)
    assert after != before
    version = page.client.get("/api/changes").json()

    answer = page.undo(r.headers[undo.HEADER])
    assert tables(tmp_db) == before
    check(tmp_db)
    if name.startswith("delete") and "card" not in name and "group" not in name and "link" not in name:
        for t in ("lists", "items", "notes", "boards", "tables", "board_nodes"):
            if name != "delete folder “Home”":  # its contents are updated, not restored
                assert tables(tmp_db, stamps=True)[t] == before_stamps[t]
    assert page.client.get("/api/changes").json() != version
    if "“" in name or name.startswith("move"):
        assert answer["label"] == name
    assert answer["changes"]

    redo = page.undo(answer["step"])
    assert redo["label"] == answer["label"]
    assert tables(tmp_db) == after
    check(tmp_db)
    page.undo(redo["step"])
    assert tables(tmp_db) == before
    check(tmp_db)
    assert tmp_db.execute("SELECT count(*) FROM undo_steps").fetchone()[0] == 1


def test_all_actions_in_a_row_undone_and_redone(page, world, tmp_db):
    states, steps = [tables(tmp_db)], []
    deletes_last = sorted(reversed(ACTIONS.values()), key=lambda a: a[0] == "DELETE")
    for method, url, body in deletes_last:
        r = page.do(method, url.format(**world), json=body, ok=False)
        if undo.HEADER in r.headers:
            steps.append(r.headers[undo.HEADER])
            states.append(tables(tmp_db))
    assert len(steps) > 45
    redo = []
    for i in reversed(range(len(steps))):
        redo.append(page.undo(steps[i])["step"])
        assert tables(tmp_db) == states[i]
        check(tmp_db)
    for i, step in enumerate(reversed(redo)):
        page.undo(step)
        assert tables(tmp_db) == states[i + 1]
        check(tmp_db)


def test_cascade_is_recorded(page, world, tmp_db):
    step = page.do("DELETE", f"/lists/{world['list']}").headers[undo.HEADER]
    rows = {r["tbl"] for r in tmp_db.execute("SELECT tbl FROM undo_log WHERE step = ?", (step,))}
    assert rows == {"lists", "items", "subtasks", "item_tags"}
    step = page.do("DELETE", f"/folders/{world['folder']}").headers[undo.HEADER]
    rows = {r["tbl"] for r in tmp_db.execute("SELECT tbl FROM undo_log WHERE step = ?", (step,))}
    assert rows == {"folders", "notes", "boards", "tables"}  # SET NULL
    changes = page.undo(step)["changes"]
    assert changes[0] == {
        "type": "folder", "id": world["folder"], "name": "Home", "change": "restored", "parent_id": None,
    }


def test_one_action_of_several_requests_is_one_step(page, world, tmp_db):
    before = tables(tmp_db)
    nodes, step = f"/boards/{world['board']}/nodes", "one-action-of-many"
    for n in ("card", "card2", "group"):
        page.do("DELETE", f"{nodes}/{world[n]}", step)
    group = page.do("POST", nodes, step, json={"kind": "group"}).json()["id"]
    page.do("PATCH", f"{nodes}/{world['inner']}", step, json={"parent_group_id": group})
    a = page.do("POST", nodes, step, json={"kind": "card", "title": "a", "parent_group_id": group}).json()["id"]
    b = page.do("POST", nodes, step, json={"kind": "card", "title": "b"}).json()["id"]
    page.do("POST", f"/boards/{world['board']}/edges", step, json={"source_node_id": a, "target_node_id": b})
    page.do("PATCH", f"{nodes}/{a}", step, json={"x": 9})
    page.do("DELETE", f"{nodes}/{b}", step)  # made and deleted again
    page.do("DELETE", f"/notes/{world['note']}/aliases/The%20plan", step)
    page.do("POST", f"/notes/{world['note']}/aliases", step, json={"alias": "The plan"})
    after = tables(tmp_db)
    redo = page.undo(step)["step"]
    assert tables(tmp_db) == before
    page.undo(redo)
    assert tables(tmp_db) == after
    check(tmp_db)


def test_folder_and_its_note_deleted_in_one_action(page, world, tmp_db):
    before = tables(tmp_db)
    page.do("DELETE", f"/folders/{world['folder']}", "folder-and-its-note")
    page.do("DELETE", f"/notes/{world['note']}", "folder-and-its-note")
    page.undo("folder-and-its-note")
    assert tables(tmp_db) == before


def test_no_step_without_header_or_change(client, page, world, tmp_db):
    r = client.delete(f"/api/lists/{world['list']}")
    assert undo.HEADER not in r.headers
    for method, url, body in (
        ("GET", "/lists/", None),
        ("POST", "/notes/query", {}),
        ("PATCH", f"/boards/{world['board']}/viewport", {"x": 1, "y": 2, "zoom": 3}),
        ("PATCH", f"/folders/{world['folder']}", {"name": "Home"}),
        ("PATCH", f"/notes/{world['note']}", {"body": "typing", "base_body": "See [[Other]] #idea"}),
        ("PUT", f"/tables/{world['table']}/data", {"rev": 1, "cells": [["1"]], "col_widths": [90]}),
    ):
        assert undo.HEADER not in page.do(method, url, json=body).headers
    assert undo.HEADER not in page.do("PATCH", "/lists/999", json={"name": "x"}, ok=False).headers
    assert tmp_db.execute("SELECT count(*) FROM undo_log").fetchone()[0] == 0
    assert client.post("/api/folders/", json={"name": "x"}, headers={undo.HEADER: "7"}).status_code == 400
    assert client.post("/api/undo/1").status_code == 404


def test_note_chat_has_its_own_undo(page, monkeypatch, tmp_db):
    from ai import chat, note_tools, storage_client
    monkeypatch.setattr(storage_client, "get_ai_config", lambda: {"chat_url": "http://ai", "searxng_url": ""})

    async def run(_chat, turn, _key):
        await note_tools.run_tool("create_note", {"title": "By Claude", "body": "x"}, {})
        turn["status"] = "done"

    monkeypatch.setattr(chat, "_run", run)
    r = page.client.post("/ingress/x/api/ai/chats/", json={"prompt": "hi"}, headers={
        undo.HEADER: "a-chat-message-step", "X-Ingress-Path": "/ingress/x"})
    while page.client.get(f"/api/ai/chats/{r.json()['id']}").json()["running"]:
        time.sleep(0.01)
    assert [n["title"] for n in page.client.get("/api/notes/").json()] == ["By Claude"]
    assert undo.HEADER not in r.headers
    assert tmp_db.execute("SELECT count(*) FROM undo_log").fetchone()[0] == 0


def test_ai_breakdown_is_one_step(page, world, tmp_db, monkeypatch):
    from ai import jobs, provider, storage_client
    monkeypatch.setattr(storage_client, "get_ai_config", lambda: {})
    monkeypatch.setattr(provider, "call_ai_json", lambda *a, **k: {"subtasks": ["a", "b"]})
    before = tables(tmp_db)
    task = page.do("POST", "/ai/breakdown", "ai-breakdown-step", json={"item_id": world["item"]}).json()["task_id"]
    for _ in range(200):
        if jobs.get_task(task)["status"] != "running":
            break
        time.sleep(0.01)
    assert tables(tmp_db) != before
    assert page.undo("ai-breakdown-step")["label"] == "add 2 subtasks"
    assert tables(tmp_db) == before


# ── Other people ──────────────────────────────────────────────────────────


def refused(page, tmp_db, step, text):
    before = tables(tmp_db, stamps=True), tmp_db.execute("SELECT count(*) FROM undo_log").fetchone()[0]
    assert text in page.undo(step, 409)["detail"]
    assert (tables(tmp_db, stamps=True), tmp_db.execute("SELECT count(*) FROM undo_log").fetchone()[0]) == before
    check(tmp_db)


def test_only_my_columns_go_back(client, page, world, tmp_db):
    url = f"/items/{world['item']}"
    step = page.do("PATCH", url, json={"title": "Oat milk"}).headers[undo.HEADER]
    client.patch(f"/api{url}", json={"notes": "theirs"})
    page.undo(step)
    item = client.get(f"/api{url}").json()
    assert (item["title"], item["notes"]) == ("Milk", "theirs")


def test_someone_changed_the_same_column(client, page, world, tmp_db):
    url = f"/items/{world['item']}"
    step = page.do("PATCH", url, json={"title": "Oat milk"}).headers[undo.HEADER]
    client.patch(f"/api{url}", json={"title": "Soy milk"})
    refused(page, tmp_db, step, "Task “Soy milk” has been changed since")
    client.delete(f"/api{url}")
    refused(page, tmp_db, step, "The task has been deleted since")


def test_all_or_nothing(client, page, world, tmp_db):
    nodes = f"/boards/{world['board']}/nodes"
    step = page.do("POST", f"{nodes}/bulk-positions", json={"positions": [
        {"id": world["card"], "x": 1, "y": 1}, {"id": world["card2"], "x": 1, "y": 1}]}).headers[undo.HEADER]
    client.patch(f"/api{nodes}/{world['card2']}", json={"x": 50})
    refused(page, tmp_db, step, "has been changed since")


def test_later_save_of_a_merged_step_keeps_what_others_did(client, page, world):
    url = f"/items/{world['item']}"
    page.do("PATCH", url, "typing-in-one-field", json={"notes": "a"})
    page.do("PATCH", url, "typing-in-one-field", json={"notes": "ab"})
    client.patch(f"/api{url}", json={"notes": "ab, theirs"})
    page.do("PATCH", url, "typing-in-one-field", json={"notes": "abc, theirs"})
    page.undo("typing-in-one-field")
    assert client.get(f"/api{url}").json()["notes"] == "ab, theirs"


def test_undoing_a_creation_keeps_what_others_added(client, page, world, tmp_db):
    def made(url, **data):
        r = page.do("POST", url, json=data)
        return r.headers[undo.HEADER], r.json()["id"]

    step, i = made("/lists/", name="Mine")
    client.post("/api/items/", json={"list_id": i, "title": "theirs"})
    refused(page, tmp_db, step, "List “Mine” has been added to since")
    step, i = made("/items/", list_id=i, title="Mine")
    client.post(f"/api/items/{i}/tags/food")
    refused(page, tmp_db, step, "added to since")
    step, i = made("/folders/", name="Mine")
    client.patch(f"/api/lists/{world['list']}", json={"folder_id": i})
    refused(page, tmp_db, step, "added to since")
    step, i = made("/notes/", title="Mine")
    client.patch(f"/api/notes/{i}", json={"body": "text", "base_body": ""})
    refused(page, tmp_db, step, "Note “Mine” has been changed since")
    step, i = made(f"/boards/{world['board']}/nodes", kind="group", title="Mine")
    client.patch(f"/api/boards/{world['board']}/nodes/{world['card']}", json={"parent_group_id": i})
    refused(page, tmp_db, step, "added to since")


def test_a_new_tag_that_others_use_by_now_stays(client, page, world, tmp_db):
    step = page.do("POST", f"/items/{world['item']}/tags/new").headers[undo.HEADER]
    client.post(f"/api/items/{world['item2']}/tags/new")
    page.undo(step)
    assert client.get(f"/api/items/{world['item']}").json()["tags"] == ["food"]
    assert client.get(f"/api/items/{world['item2']}").json()["tags"] == ["food", "new"]


def test_restore_when_the_parent_is_gone(client, page, world, tmp_db):
    board = f"/boards/{world['board']}"
    steps = {
        "item": page.do("DELETE", f"/items/{world['item2']}"),
        "list": page.do("DELETE", f"/lists/{world['list']}"),
        "edge": page.do("DELETE", f"{board}/edges/{world['edge']}"),
        "card": page.do("DELETE", f"{board}/nodes/{world['card']}"),
        "alias": page.do("DELETE", f"/notes/{world['note']}/aliases/The%20plan"),
    }
    steps = {k: r.headers[undo.HEADER] for k, r in steps.items()}
    client.delete(f"/api/folders/{world['folder']}")
    client.delete(f"/api/tags/{world['tag']}")
    client.delete(f"/api/notes/{world['note']}")
    client.delete(f"/api{board}/nodes/{world['inner']}")
    refused(page, tmp_db, steps["item"], "what it was in has been deleted")
    refused(page, tmp_db, steps["alias"], "what it was in has been deleted")
    refused(page, tmp_db, steps["edge"], "nothing left")
    page.undo(steps["card"])  # out of the group that is gone
    assert tmp_db.execute("SELECT parent_group_id FROM board_nodes WHERE id = ?", (world["card"],)).fetchone()[0] is None
    page.undo(steps["list"])  # unfiled, and its tasks without the tag that is gone
    assert client.get(f"/api/lists/{world['list']}").json()["folder_id"] is None
    assert client.get(f"/api/items/{world['item']}").json()["tags"] == []
    page.undo(steps["item"])  # its list is back
    page.undo(steps["edge"])
    check(tmp_db)
    last = page.do("DELETE", f"{board}/nodes/{world['card']}").headers[undo.HEADER]
    client.delete(f"/api{board}")
    refused(page, tmp_db, last, "what it was in has been deleted")


def test_deleted_folder_comes_back_although_a_list_moved_on(client, page, world, tmp_db):
    step = page.do("DELETE", f"/folders/{world['folder']}").headers[undo.HEADER]
    client.patch(f"/api/lists/{world['list']}", json={"folder_id": world["folder2"]})
    client.delete(f"/api/boards/{world['board']}")
    page.undo(step)
    assert client.get(f"/api/lists/{world['list']}").json()["folder_id"] == world["folder2"]
    assert client.get(f"/api/notes/{world['note']}").json()["folder_id"] == world["folder"]
    check(tmp_db)


def test_groups_never_end_up_inside_each_other(client, page, world, tmp_db):
    nodes = f"/boards/{world['board']}/nodes"
    step = page.do("PATCH", f"{nodes}/{world['inner']}", json={"parent_group_id": None}).headers[undo.HEADER]
    client.patch(f"/api{nodes}/{world['group']}", json={"parent_group_id": world["inner"]})
    refused(page, tmp_db, step, "can't go back into its group")


def test_tag_name_taken_since(client, page, world, tmp_db):
    step = page.do("DELETE", f"/tags/{world['tag']}").headers[undo.HEADER]
    client.post("/api/tags/", json={"name": "food"})
    refused(page, tmp_db, step, "there is a new one with that name")


def test_failure_halfway_changes_nothing(client, page, world, tmp_db, monkeypatch):
    from routers import undo as router
    step = page.do("DELETE", f"/notes/{world['note']}").headers[undo.HEADER]
    before = tables(tmp_db, stamps=True)

    def fail(*_):
        raise sqlite3.OperationalError("disk full")

    with monkeypatch.context() as m:
        m.setattr(router, "_sync_links", fail)
        with pytest.raises(sqlite3.OperationalError):
            client.post(f"/api/undo/{step}")
    assert tables(tmp_db, stamps=True) == before
    check(tmp_db)
    page.undo(step)
    page.undo(step, 404)  # used up


def test_text_put_back_in_the_same_step_and_deleted_since(client, page, world, tmp_db):
    for body in ("x", "See [[Other]] #idea"):
        page.do("PATCH", f"/notes/{world['note']}", "there-and-back-again", json={"body": body})
    client.delete(f"/api/notes/{world['note']}")
    refused(page, tmp_db, "there-and-back-again", "nothing left")


def test_ai_answer_during_an_undo(client, page, world, tmp_db, monkeypatch):
    """The answer comes on a thread of its own, but on the same connection."""
    from ai import jobs, provider, storage_client
    from routers import undo as router
    answer = threading.Event()
    monkeypatch.setattr(storage_client, "get_ai_config", lambda: {})
    monkeypatch.setattr(provider, "call_ai_json", lambda *a, **k: answer.wait(5) and {"items": ["by the AI"]})
    step = page.do("DELETE", f"/notes/{world['note']}").headers[undo.HEADER]
    before = tables(tmp_db)
    task = client.post("/api/ai/compile", json={"list_id": world["list"], "brain_dump": "x"}).json()["task_id"]

    def fail(*_):
        answer.set()
        time.sleep(0.3)
        raise sqlite3.OperationalError("disk full")

    monkeypatch.setattr(router, "_sync_links", fail)
    with pytest.raises(sqlite3.OperationalError):
        client.post(f"/api/undo/{step}")
    for _ in range(200):
        if jobs.get_task(task)["status"] != "running":
            break
        time.sleep(0.01)
    assert tables(tmp_db)["notes"] == before["notes"]
    assert [i["title"] for i in client.get(f"/api/items/?list_id={world['list']}").json()][-1] == "by the AI"


def test_failed_request_leaves_no_step(page, tmp_db, world):
    tmp_db.execute("CREATE TEMP TRIGGER boom BEFORE UPDATE ON main.board_nodes WHEN NEW.id = 4"
                   " BEGIN SELECT RAISE(ABORT, 'boom'); END")
    with pytest.raises(sqlite3.IntegrityError):
        page.do("POST", f"/boards/{world['board']}/nodes/bulk-positions", "failing-request-1", json={
            "positions": [{"id": 3, "x": 1, "y": 1}, {"id": 4, "x": 1, "y": 1}]})
    assert not undo.recorded(tmp_db, "failing-request-1")


# ── Files ─────────────────────────────────────────────────────────────────


@pytest.fixture
def image(client, world, tmp_path):
    """A picture shown by two cards of the board."""
    board = world["board"]
    meta = client.post(f"/api/boards/{board}/attachments", files={"file": ("a.png", b"png", "image/png")}).json()
    data = {"kind": "image", "media_filename": meta["filename"]}
    cards = [client.post(f"/api/boards/{board}/nodes", json=data).json()["id"] for _ in range(2)]
    path = tmp_path / "board_media" / str(board) / meta["filename"]
    return {"cards": cards, "path": path, "data": data, "url": f"/api/boards/{board}/attachments/{meta['filename']}"}


def expire(conn):
    conn.execute("UPDATE undo_steps SET at = at - 90000")
    conn.commit()


def test_file_survives_as_long_as_a_step_needs_it(client, page, world, image, tmp_db):
    nodes = f"/boards/{world['board']}/nodes"
    steps = [page.do("DELETE", f"{nodes}/{i}").headers[undo.HEADER] for i in image["cards"]]
    assert image["path"].exists() and client.get(image["url"]).status_code == 404
    page.undo(steps[1])
    assert client.get(image["url"]).content == b"png"
    client.delete(f"/api{nodes}/{image['cards'][1]}")  # nobody can undo this one, but the other
    assert image["path"].exists()
    os.utime(image["path"], (1, 1))
    expire(tmp_db)
    page.undo(steps[0], 404)
    page.do("POST", "/folders/", json={"name": "x"})  # prunes
    assert not image["path"].exists()


@pytest.mark.parametrize("header", [True, False])
def test_board_with_files(client, page, world, image, tmp_db, header):
    url = f"/boards/{world['board']}"
    if not header:
        client.delete(f"/api{url}")
        assert not image["path"].parent.exists()
        return
    before = tables(tmp_db)
    step = page.do("DELETE", url).headers[undo.HEADER]
    redo = page.undo(step)["step"]
    assert tables(tmp_db) == before and client.get(image["url"]).content == b"png"
    page.undo(redo)
    os.utime(image["path"], (1, 1))
    from routers.boards import sweep_media
    sweep_media(tmp_db)
    assert image["path"].exists()
    expire(tmp_db)
    from fastapi.testclient import TestClient
    from main import app
    client.__exit__(None, None, None)
    with TestClient(app):  # restarted a day later
        assert not image["path"].parent.exists()


def test_sweep_keeps_used_and_new_files(client, world, image, tmp_db):
    from routers.boards import sweep_media
    waiting, junk = image["path"].with_name("new.png"), image["path"].with_name("junk.png")
    waiting.write_bytes(b"")
    junk.write_bytes(b"")
    os.utime(junk, (1, 1))
    os.utime(image["path"], (1, 1))
    sweep_media(tmp_db)
    assert image["path"].exists() and waiting.exists() and not junk.exists()


def test_cut_picture_pasted_on_another_board(client, page, world, image, tmp_db):
    for i in image["cards"]:
        page.do("DELETE", f"/boards/{world['board']}/nodes/{i}", "cut-two-pictures")
    other = client.post("/api/boards/", json={"name": "Other"}).json()["id"]
    assert client.post(f"/api/boards/{other}/nodes", json=image["data"]).status_code == 400
    data = {**image["data"], "media_board_id": world["board"]}
    page.do("POST", f"/boards/{other}/nodes", json=data)
    name = image["data"]["media_filename"]
    assert client.get(f"/api/boards/{other}/attachments/{name}").content == b"png"


# ── Limits, upgrades ──────────────────────────────────────────────────────


def test_pruned_by_count_size_and_age(page, tmp_db, monkeypatch):
    def steps():
        return [r["id"] for r in tmp_db.execute("SELECT id FROM undo_steps ORDER BY rowid")]

    monkeypatch.setattr(undo, "MAX_STEPS", 3)
    made = [page.do("POST", "/folders/", json={"name": str(i)}).headers[undo.HEADER] for i in range(5)]
    assert steps() == made[-3:]
    page.undo(made[0], 404)
    monkeypatch.setattr(undo, "MAX_BYTES", 5000)
    big = page.do("POST", "/notes/", json={"title": "n", "body": "x" * 9000}).headers[undo.HEADER]
    assert steps() == [big]
    expire(tmp_db)
    page.undo(big, 404)
    undo.prune(tmp_db)
    assert steps() == []
    assert tmp_db.execute("SELECT count(*) FROM undo_log").fetchone()[0] == 0


def test_typing_in_one_field_keeps_two_texts(page, world, tmp_db):
    for i in range(50):
        page.do("PATCH", f"/items/{world['item']}", "typing-in-one-field", json={"notes": "x" * i})
    row = tmp_db.execute("SELECT was, became FROM undo_log").fetchall()
    assert [tuple(r) for r in row] == [('{"notes": "2 l"}', '{"notes": "%s"}' % ("x" * 49))]
    assert tmp_db.execute("SELECT size FROM undo_steps").fetchone()[0] == sum(map(len, row[0]))


def test_big_list_is_quick(page, world, tmp_db):
    tmp_db.executemany("INSERT INTO items (list_id, title) VALUES (?, ?)", [(world["list"], f"t{i}") for i in range(500)])
    tmp_db.commit()
    before = tables(tmp_db)
    start = time.monotonic()
    step = page.do("DELETE", f"/lists/{world['list']}").headers[undo.HEADER]
    step = page.undo(step)["step"]
    assert tables(tmp_db) == before
    page.undo(step)
    assert time.monotonic() - start < 5


def test_database_from_1_7_1(tmp_path, monkeypatch):
    path = tmp_path / "lists.db"
    path.write_bytes(gzip.decompress(pathlib.Path(__file__).with_name("lists-1.7.1.db.gz").read_bytes()))
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr(database, "DB_PATH", str(path))

    async def nobody():
        return []

    monkeypatch.setattr("ha_client.get_persons", nobody)
    old = sqlite3.connect(path)
    old.row_factory = sqlite3.Row
    before = tables(old)
    old_schema = {tuple(r) for r in old.execute("SELECT type, name, sql FROM sqlite_master")}
    old.close()
    before["persons"][0]["active"] = 0  # the sync at start-up
    for node in before["board_nodes"]:
        node["locked"] = 0  # new in 1.9.0
    for table in before["tables"]:
        table["formats"] = "{}"  # new in 1.11.0
    database.close_connection()
    from fastapi.testclient import TestClient
    from main import app
    for _ in range(2):  # starting again changes nothing
        with TestClient(app) as client:
            conn = database.get_connection()
            assert tables(conn) == before
            added = {"board_nodes": ", locked INTEGER NOT NULL DEFAULT 0",
                     "tables": ", formats TEXT NOT NULL DEFAULT '{}'"}
            schema = {(t, n, sql.replace(added[n], "") if n in added else sql)
                      for t, n, sql in conn.execute("SELECT type, name, sql FROM sqlite_master")}
            # What an older version finds is only two tables it does not know,
            # and nothing in them that runs when it writes.
            assert old_schema <= schema
            assert {(t, n) for t, n, _ in schema - old_schema if not n.startswith("sqlite_")} == {
                ("table", "undo_steps"), ("table", "undo_log"), ("index", "idx_undo_log_media")}
            page = Page(client)
            for url in ("/folders/1", "/boards/1", "/notes/1", "/lists/1"):
                page.undo(page.do("DELETE", url).headers[undo.HEADER])
            assert tables(conn) == before
            kept = page.do("DELETE", "/lists/1").headers[undo.HEADER]
        with TestClient(app) as client:  # a step outlives a restart
            Page(client).undo(kept)
            assert tables(database.get_connection()) == before


def test_database_from_1_6_4(tmp_path, monkeypatch):
    # Before 1.7.0 there is no tables table, and the migrations that run
    # before the schema must not expect one.
    path = tmp_path / "lists.db"
    path.write_bytes(gzip.decompress(pathlib.Path(__file__).with_name("lists-1.6.4.db.gz").read_bytes()))
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr(database, "DB_PATH", str(path))

    async def nobody():
        return []

    monkeypatch.setattr("ha_client.get_persons", nobody)
    database.close_connection()
    from fastapi.testclient import TestClient
    from main import app
    for _ in range(2):  # starting again changes nothing
        with TestClient(app) as client:
            conn = database.get_connection()
            assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            check(conn)
            assert [i["title"] for i in client.get("/api/items/", params={"list_id": 1}).json()] == ["Milk"]
            assert client.get("/api/lists/1").json()["name"] == "Groceries"
            assert client.get("/api/notes/1").json()["body"] == "hello [[Groceries]]"
            board = client.get("/api/boards/1").json()
            assert board["board"]["name"] == "Plan"
            nodes = {n["kind"]: n for n in board["nodes"]}
            assert nodes["card"]["title"] == "Card"
            assert nodes["card"]["parent_group_id"] == nodes["group"]["id"]
            assert client.post("/api/tables/", json={"name": "T"}).json()["formats"] == {}


def test_rebuilt_table_is_recorded_again(tmp_db):
    tmp_db.executescript("DROP TABLE board_edges")  # takes its triggers along
    database.initialize()
    database.initialize()
    names = [r[0] for r in tmp_db.execute("SELECT name FROM sqlite_temp_master WHERE type = 'trigger'")]
    assert len(names) == len(set(names)) == 3 * len(undo.TABLES)
