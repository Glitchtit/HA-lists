"""HA-lists — the chat's tools for tasks, folders, boards and tables."""

from __future__ import annotations

import json

import pytest

from .test_ai_chat import claude, send, text, tools, wait  # noqa: F401 (claude is a fixture)


CARD = {"kind": "card", "title": "", "body": "", "x": 0, "y": 0, "width": 240, "height": 160}


def run(c, start, *calls, **body):
    """One message in which the AI makes ``calls``: (turn, results, undo)."""
    fake = start(tools(*calls), text("ok"))
    chat = wait(c, send(c, "x", **body))
    turn = chat["turns"][-1]
    assert (turn["status"], turn["error"]) == ("done", None)

    def undo(**data):
        r = c.post(f"/api/ai/chats/{chat['id']}/turns/{turn['id']}/undo", json=data)
        return r.json()["results"]
    return turn, fake.requests[-1]["messages"][-1]["content"], undo


@pytest.fixture
def person(claude, tmp_db):  # noqa: F811
    tmp_db.execute("INSERT INTO persons (entity_id, name, ha_user_id) VALUES ('person.anna', 'Anna', 'u1')")
    tmp_db.commit()


def make_list(c, name="Packing", **more):
    return c.post("/api/lists/", json={"name": name, **more}).json()["id"]


def titles(c, list_id):
    return [t["title"] for t in c.get(f"/api/items/?list_id={list_id}").json()]


def test_adds_changes_and_deletes_tasks_and_undoes_it_all(claude, person):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    old = c.post("/api/items/", json={"list_id": lid, "title": "Tent", "due_at": "2026-01-01"}).json()["id"]
    turn, results, undo = run(
        c, start,
        ("add_tasks", {"list_id": lid, "tasks": [
            {"title": "Socks", "assigned_to": "person.anna", "due_at": "2026-06-01T17:00", "priority": 3,
             "tags": ["#clothes"], "subtasks": ["Wool", "Thin"]},
            {"title": "Map"},
        ]}),
        ("update_tasks", {"tasks": [{"id": old, "status": "completed", "due_at": None}]}),
        ("delete_tasks", {"ids": [old]}),
    )
    assert not any(r["is_error"] for r in results), results
    socks, _ = c.get(f"/api/items/?list_id={lid}").json()
    assert (socks["assigned_to"], socks["due_at"], socks["priority"], socks["tags"]) == (
        "person.anna", "2026-06-01T17:00", 3, ["clothes"])
    assert [s["title"] for s in c.get(f"/api/subtasks/?item_id={socks['id']}").json()] == ["Wool", "Thin"]
    assert [x["op"] for x in turn["changes"]] == ["create", "edit", "delete"]
    assert turn["changes"][0]["open"] == {"kind": "list", "id": lid, "task_id": None}

    assert {r["status"] for r in undo()} == {"undone"}
    (tent,) = c.get(f"/api/items/?list_id={lid}").json()
    assert (tent["title"], tent["status"], tent["due_at"]) == ("Tent", "open", "2026-01-01")


def test_a_call_that_fails_halfway_changes_nothing(claude):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    turn, results, _ = run(c, start, ("add_tasks", {"list_id": lid, "tasks": [
        {"title": "Fine"}, {"title": "Wrong", "assigned_to": "person.nobody"},
    ]}))
    assert results[0]["is_error"] and "known person" in results[0]["content"]
    assert titles(c, lid) == [] and turn["changes"] == []


def test_a_task_changed_later_is_not_overwritten_by_undo(claude):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    tid = c.post("/api/items/", json={"list_id": lid, "title": "Tent"}).json()["id"]
    _, _, undo = run(c, start, ("update_tasks", {"tasks": [{"id": tid, "title": "Big tent"}]}))
    c.patch(f"/api/items/{tid}", json={"title": "Mine"})
    (result,) = undo()
    assert result["status"] == "failed" and "changed since" in result["message"]
    assert titles(c, lid) == ["Mine"]


def test_reads_tasks_by_person_and_day_but_not_from_archived_lists(claude, person):  # noqa: F811
    c, start = claude
    lid, old = make_list(c), make_list(c, "Old")
    for list_id, title, due, who in [
        (lid, "Late", "2026-01-01", "person.anna"), (lid, "Today", "2026-01-05T18:00", "person.anna"),
        (lid, "Later", "2026-01-06", "person.anna"), (lid, "Not hers", "2026-01-01", None),
        (old, "Hidden", "2026-01-01", "person.anna"),
    ]:
        c.post("/api/items/", json={"list_id": list_id, "title": title, "due_at": due, "assigned_to": who})
    c.patch(f"/api/lists/{old}", json={"archived": True})
    _, (result,), _ = run(c, start, ("list_tasks", {"assigned_to": "person.anna", "due_until": "2026-01-05"}))
    assert [json.loads(line)["title"] for line in result["content"].splitlines()] == ["Late", "Today"]


def test_the_message_says_who_asks_when_and_what_is_open(claude, person):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    tid = c.post("/api/items/", json={"list_id": lid, "title": "Tent"}).json()["id"]
    fake = start(text("ok"))
    r = c.post(
        "/api/ai/chats/", headers={"X-Remote-User-Id": "u1"},
        json={"prompt": "x", "open_kind": "list", "open_id": lid, "task_id": tid},
    )
    assert wait(c, r.json()["id"])["turns"][0]["open_title"] == "📋 Packing › Tent"
    said = fake.requests[0]["messages"][0]["content"]
    for part in ("Time: ", "User: Anna (person.anna)", f"Open list: [{lid}] Packing", f"Open task: [{tid}] Tent"):
        assert part in said


def test_new_folder_with_a_list_and_a_note_can_be_undone(claude):  # noqa: F811
    c, start = claude
    turn, results, undo = run(
        c, start,
        ("create_entry", {"kind": "folder", "name": "Trip"}),
        ("create_entry", {"kind": "list", "name": "Packing", "folder": "trip", "icon": "🎒"}),
        ("create_note", {"title": "Plan", "body": "x", "folder": "Trip"}),
        ("create_entry", {"kind": "table", "name": "Budget", "folder": "Trip"}),
        ("overview", {}),
    )
    assert [x for x in results[-1]["content"].splitlines()[1:4]] == ["  list [1] Packing (0 open)", "  note [1] Plan", "  table [1] Budget"]
    assert {r["status"] for r in undo()} == {"undone"}
    assert c.get("/api/folders/").json() == c.get("/api/lists/").json() == c.get("/api/notes/").json() == []


def test_deleting_a_list_archives_it(claude):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    turn, _, undo = run(c, start, ("change_entry", {"kind": "list", "id": lid, "archived": True}))
    assert turn["changes"][0]["op"] == "delete" and c.get("/api/lists/").json() == []
    undo()
    assert [x["id"] for x in c.get("/api/lists/").json()] == [lid]


def test_builds_a_board_in_one_call_and_moves_a_group_with_its_cards(claude):  # noqa: F811
    c, start = claude
    lid = make_list(c)
    bid = c.post("/api/boards/", json={"name": "Plan"}).json()["id"]
    _, (r,), undo = run(c, start, ("edit_board", {
        "board_id": bid,
        "add": [
            {**CARD, "key": "a", "title": "A", "x": 40, "y": 60, "group": "g", "color": "green"},
            {**CARD, "key": "g", "kind": "group", "title": "G", "x": 0, "y": 0, "width": 400, "height": 400},
            {**CARD, "key": "l", "kind": "list", "ref_id": lid, "x": 500, "y": 0},
        ],
        "add_links": [{"source": "A", "target": "l", "label": "see"}],
    }))
    assert not r["is_error"], r
    board = c.get(f"/api/boards/{bid}").json()
    nodes = {n["title"] or n["kind"]: n for n in board["nodes"]}
    assert nodes["A"]["parent_group_id"] == nodes["G"]["id"] and nodes["A"]["color"] == "var(--success)"
    assert board["edges"][0]["label"] == "see"

    run(c, start, ("edit_board", {"board_id": bid, "update": [{"id": nodes["G"]["id"], "x": 100}]}))
    assert c.get(f"/api/boards/{bid}").json()["nodes"][1]["x"] in (100, 140)
    assert {n["title"]: n["x"] for n in c.get(f"/api/boards/{bid}").json()["nodes"]}["A"] == 140

    c.patch(f"/api/boards/{bid}/nodes/{nodes['A']['id']}", json={"locked": True})
    for change in ({"update": [{"id": nodes["A"]["id"], "x": 1}]}, {"delete": [nodes["A"]["id"]]}):
        _, (r,), _ = run(c, start, ("edit_board", {"board_id": bid, **change}))
        assert r["is_error"] and "locked" in r["content"]


def test_undoing_a_board_edit_takes_its_cards_away(claude):  # noqa: F811
    c, start = claude
    bid = c.post("/api/boards/", json={"name": "Plan"}).json()["id"]
    _, _, undo = run(c, start, ("edit_board", {"board_id": bid, "add": [{**CARD, "title": "A"}]}))
    assert undo()[0]["status"] == "undone"
    assert c.get(f"/api/boards/{bid}").json()["nodes"] == []


def test_writes_table_cells_grows_the_table_and_undoes_it(claude):  # noqa: F811
    c, start = claude
    tid = c.post("/api/tables/", json={"name": "Budget"}).json()["id"]
    before = c.get(f"/api/tables/{tid}").json()
    block = {"table_id": tid, "start": "F20", "rows": [["Food", 12.5], [None, "=SUM(G20:G20)"]]}
    _, (unread,), _ = run(c, start, ("set_cells", block))
    assert unread["is_error"] and "not read this table" in unread["content"]

    _, results, undo = run(c, start, ("read_table", {"id": tid}), ("set_cells", block), ("read_table", {"id": tid}))
    assert '{"F20": "Food", "G20": "12.5"}\n{"G21": "=SUM(G20:G20)"}' in results[-1]["content"]
    after = c.get(f"/api/tables/{tid}").json()
    assert (len(after["cells"]), len(after["col_widths"])) == (21, 7)
    assert all(len(row) == 7 for row in after["cells"])

    c.put(f"/api/tables/{tid}/data", json={
        "rev": after["rev"], "cells": [["mine"] + after["cells"][0][1:], *after["cells"][1:]], "col_widths": after["col_widths"],
    })
    assert undo()[0]["status"] == "conflict"
    assert undo(force=True)[0]["status"] == "undone"
    assert c.get(f"/api/tables/{tid}").json()["cells"] == before["cells"]


@pytest.mark.parametrize("call, message", [
    (("add_tasks", {"list_id": 99, "tasks": [{"title": "x"}]}), "list_id does not exist"),
    (("add_tasks", {"list_id": 1, "tasks": [{"title": " "}]}), "tasks.0.title"),
    (("update_tasks", {"tasks": [{"id": 99, "title": "x"}]}), "No task with id 99"),
    (("update_tasks", {"tasks": [{"id": 99, "nope": 1}]}), "nope"),
    (("list_tasks", "cut off"), "Invalid input"),
    (("create_entry", {"kind": "folder", "name": "a", "folder": "b"}), "can't be put in folders"),
    (("edit_board", {"board_id": 99, "add": [CARD]}), "No board with id 99"),
    (("read_table", {"id": 99}), "Table not found"),
])
def test_mistakes_go_back_to_the_ai(claude, call, message):  # noqa: F811
    c, start = claude
    make_list(c)
    if call[1] == "cut off":
        from ai import app_tools
        import asyncio
        result = asyncio.run(app_tools.run_tool(*call, {}))
    else:
        turn, (result,), _ = run(c, start, call)
        assert turn["changes"] == []
    assert result["is_error"] and message in result["content"]


def test_schemas_have_no_null_defaults():
    from ai import app_tools
    names = [t["name"] for t in app_tools.TOOL_DEFS]
    assert len(names) == len(set(names))
    for t in app_tools.TOOL_DEFS:
        assert '"default"' not in json.dumps(t["input_schema"])
    patch = next(t for t in app_tools.TOOL_DEFS if t["name"] == "update_tasks")["input_schema"]["$defs"]["TaskPatch"]
    assert "title" in patch["properties"] and patch["required"] == ["id"]


def test_web_search_is_offered_only_with_a_server(monkeypatch):
    from ai import chat, storage_client
    for url in ("http://search", ""):
        monkeypatch.setattr(storage_client, "get_ai_config", lambda url=url: {"searxng_url": url})
        params = chat._params({"messages": []}, {"model": "qwen", "effort": "low"})
        assert ("web_search" in [t["name"] for t in params["tools"]]) == bool(url)
        assert ("can't reach the internet" in params["system"]) == (not url) and "{web}" not in params["system"]


@pytest.mark.parametrize("status, answer, expected, is_error", [
    (200, {"results": [
        {"url": "http:///url?q=broken", "title": "No host"},
        {"url": "http://[broken/page", "title": "Bad address"},
        {"url": "https://a.example/x", "title": "Pasta", "content": "With eggs"},
        {"url": "https://b.example", "title": "Bare", "content": None},
    ]}, "Pasta\nhttps://a.example/x\nWith eggs\n\nBare\nhttps://b.example", False),
    (200, {"results": []}, "No results.", False),
    (200, {"results": [], "unresponsive_engines": [["google", "Suspended"]]},
     "The search engines refuse to answer right now, so this says nothing about what exists. Don't search again; tell the user to try later", True),
    (403, {}, "The search server answered with an error (403)", True),
    (200, "not what was asked", "The search server can't be reached or gave no usable answer", True),
])
def test_web_search(claude, monkeypatch, status, answer, expected, is_error):  # noqa: F811
    import httpx
    from ai import app_tools

    asked = []

    def answer_with(request):
        asked.append(str(request.url))
        return httpx.Response(status, json=answer if isinstance(answer, dict) else None, text=None if isinstance(answer, dict) else answer)
    real = httpx.AsyncClient
    monkeypatch.setattr(app_tools.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(answer_with), **k))
    c, start = claude
    turn, (result,), _ = run(c, start, ("web_search", {"query": "pasta & egg"}))
    assert (result["content"], result["is_error"]) == (expected, is_error)
    assert asked == ["http://search/search?q=pasta+%26+egg&format=json"] and turn["changes"] == []
