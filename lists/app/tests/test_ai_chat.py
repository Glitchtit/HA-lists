"""HA-lists — chat: agent loop, note tools, undo, stop and restart."""

from __future__ import annotations

import asyncio
import json
import time

import pytest
from fastapi.testclient import TestClient

anthropic = pytest.importorskip("anthropic")


class FakeClaude:
    """Stands in for the llama.cpp client; answers from a script of (stop_reason, content)."""

    def __init__(self, script):
        self.script, self.requests = list(script), []
        self.messages = self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def get(self, path, **_):
        return {"data": [
            {"id": "asleep", "status": {"value": "unloaded"}}, {"id": "qwen", "status": {"value": "loaded"}},
        ]}

    def stream(self, **params):
        self.requests.append(json.loads(json.dumps(params)))
        return FakeStream(self.script.pop(0))


class FakeStream:
    def __init__(self, step):
        self.step = step

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def __aiter__(self):
        from types import SimpleNamespace as NS
        if self.step == "hang":
            await asyncio.sleep(60)
        if isinstance(self.step, Exception):
            raise self.step
        for block in self.step[1]:
            if block["type"] == "text":
                yield NS(type="content_block_delta", delta=NS(type="text_delta", text=block["text"]))

    async def get_final_message(self):
        from anthropic.types import Message
        return Message.model_validate({
            "id": "msg", "type": "message", "role": "assistant", "model": "qwen",
            "stop_reason": self.step[0], "stop_sequence": None, "content": self.step[1],
            "usage": {"input_tokens": 10, "output_tokens": 5},
        })


def text(t):
    return ("end_turn", [{"type": "text", "text": t}])


def tools(*calls):
    return ("tool_use", [
        {"type": "tool_use", "id": f"toolu_{i}", "name": n, "input": a} for i, (n, a) in enumerate(calls)
    ])


@pytest.fixture
def claude(monkeypatch, tmp_db):
    """Gives (client, start(script) -> FakeClaude); one event loop for all requests."""
    from ai import chat, storage_client
    from main import app

    async def no_persons():
        return []
    monkeypatch.setattr("ha_client.get_persons", no_persons)
    monkeypatch.setattr(storage_client, "get_ai_config", lambda *a, **k: {
        "chat_url": "http://ai", "searxng_url": "http://search",
    })

    def start(*script):
        fake = FakeClaude(script)
        monkeypatch.setattr(chat, "_make_client", lambda key: fake)
        return fake

    with TestClient(app) as c:
        yield c, start


def send(c, prompt, **body):
    r = c.post("/api/ai/chats/", json={"prompt": prompt, **body})
    assert r.status_code == 202, r.text
    return r.json()["id"]


def wait(c, chat_id):
    for _ in range(200):
        chat = c.get(f"/api/ai/chats/{chat_id}").json()
        if not chat["running"]:
            return chat
        time.sleep(0.01)
    raise AssertionError("run did not finish")


def note(c, title="Trip", body="Buy milk\nBuy eggs"):
    return c.post("/api/notes/", json={"title": title, "body": body}).json()["id"]


def body(c, nid):
    return c.get(f"/api/notes/{nid}").json()["body"]


def test_edits_the_open_note_and_undoes_it(claude):
    c, start = claude
    nid = note(c)
    fake = start(
        tools(("read_note", {"id": nid})),
        tools(("edit_note", {"id": nid, "old_string": "milk", "new_string": "[[Oat milk]]"})),
        text("Done."),
    )
    chat = wait(c, send(c, "Swap milk", open_kind="note", open_id=nid, selection="Buy milk"))
    turn = chat["turns"][0]
    assert (turn["status"], turn["error"]) == ("done", None)
    assert body(c, nid) == "Buy [[Oat milk]]\nBuy eggs"
    assert [o["target_title"] for o in c.get(f"/api/notes/{nid}/outgoing").json()] == ["Oat milk"]

    first, last = fake.requests[0], fake.requests[-1]
    assert f"Open note: [{nid}] Trip" in first["messages"][0]["content"]
    assert "<selection>\nBuy milk" in first["messages"][0]["content"]
    assert first["model"] == turn["model"] == "qwen"  # the one that is loaded
    assert last["messages"][: len(first["messages"])] == first["messages"]  # append-only
    assert [m["role"] for m in last["messages"]] == ["user", "assistant", "user", "assistant", "user"]

    change = turn["changes"][0]
    assert (change["added"], change["removed"], "before" in change) == (1, 1, False)
    r = c.post(f"/api/ai/chats/{chat['id']}/turns/{turn['id']}/undo", json={}).json()
    assert [x["status"] for x in r["results"]] == ["undone"]
    assert body(c, nid) == "Buy milk\nBuy eggs"


def test_undo_does_not_overwrite_a_later_edit_unless_forced(claude):
    c, start = claude
    nid = note(c)
    start(tools(("read_note", {"id": nid}), ("rewrite_note", {"id": nid, "body": "AI"})), text("ok"))
    chat = wait(c, send(c, "x"))
    c.patch(f"/api/notes/{nid}", json={"body": "mine"})
    url = f"/api/ai/chats/{chat['id']}/turns/{chat['turns'][0]['id']}/undo"
    assert c.post(url, json={}).json()["results"][0]["status"] == "conflict"
    assert body(c, nid) == "mine"
    assert c.post(url, json={"force": True}).json()["results"][0]["status"] == "undone"
    assert body(c, nid) == "Buy milk\nBuy eggs"


def test_create_move_delete_and_undo_all(claude):
    c, start = claude
    nid = note(c)
    c.post("/api/folders/", json={"name": "Matkat"})
    start(
        tools(
            ("create_note", {"title": "Packing", "body": "- socks", "folder": "matkat"}),
            ("move_note", {"id": nid, "title": "Journey", "folder": "Matkat"}),
            ("delete_note", {"id": nid}),
        ),
        text("ok"),
    )
    chat = wait(c, send(c, "x"))
    notes = {n["title"]: n for n in c.get("/api/notes/").json()}
    assert list(notes) == ["Packing"] and notes["Packing"]["folder_id"]
    url = f"/api/ai/chats/{chat['id']}/turns/{chat['turns'][0]['id']}/undo"
    assert {x["status"] for x in c.post(url, json={}).json()["results"]} == {"undone"}
    (left,) = c.get("/api/notes/").json()
    assert (left["id"], left["title"], left["folder_id"]) == (nid, "Trip", None)


@pytest.mark.parametrize("calls, message", [
    ([("edit_note", {"id": 1, "old_string": "a", "new_string": "b"})], "not read this note"),
    ([("read_note", {"id": 1}), ("edit_note", {"id": 1, "old_string": "Buy", "new_string": "b"})], "occurs 2 times"),
    ([("read_note", {"id": 99})], "No note with id 99"),
    ([("rewrite_note", {"id": 1})], '"body" is required'),
    ([("rewrite_note", {"id": "1", "body": "x"})], "must be of type integer"),
    ([("create_note", {"title": "TRIP", "body": ""})], "already exists"),
    ([("create_note", {"title": "New", "body": "", "folder": "Nope"})], "No folder named"),
    ([("nope", {})], "Unknown tool"),
])
def test_tool_mistakes_go_back_to_claude_and_change_nothing(claude, calls, message):
    c, start = claude
    assert note(c) == 1
    fake = start(tools(*calls), text("sorry"))
    turn = wait(c, send(c, "x"))["turns"][0]
    result = fake.requests[-1]["messages"][-1]["content"][-1]
    assert result["is_error"] and message in result["content"]
    assert (turn["status"], turn["changes"], body(c, 1)) == ("done", [], "Buy milk\nBuy eggs")


def test_search_finds_the_note_despite_60_matching_cards(claude):
    """The 50 slots are the bug: the cards rank above the note and fill them all."""
    c, start = claude
    bid = c.post("/api/boards/", json={"name": "Groceries"}).json()["id"]
    for i in range(60):
        c.post(
            f"/api/boards/{bid}/nodes",
            json={"kind": "card", "title": f"milk {i}", "body": "milk milk milk milk milk"},
        )
    nid = note(c, title="Milk", body="Buy milk")
    fake = start(
        tools(("search", {"query": "milk", "type": "note"})),
        text("ok"),
    )
    wait(c, send(c, "x"))
    result = fake.requests[1]["messages"][-1]["content"][-1]
    assert "No matches." not in result["content"]
    assert f"[{nid}] Milk" in result["content"]


def test_overview_shows_a_note_in_an_archived_folder_under_that_folder(claude):
    """The folder query hides archived folders, so the note lands under (no folder)."""
    c, start = claude
    fid = c.post("/api/folders/", json={"name": "Old trips"}).json()["id"]
    nid = c.post("/api/notes/", json={"title": "Rome 2019", "body": "x", "folder_id": fid}).json()["id"]
    c.patch(f"/api/folders/{fid}", json={"archived": True})
    fake = start(tools(("overview", {})), text("ok"))
    wait(c, send(c, "x"))
    result = fake.requests[1]["messages"][-1]["content"][-1]["content"]
    assert f"folder [{fid}] Old trips (archived)\n  note [{nid}] Rome 2019" in result
    assert f"(no folder)\n  note [{nid}] Rome 2019" not in result
    # archiving the folder leaves the note itself alone
    assert c.get(f"/api/notes/{nid}").json()["archived"] is False


def test_cut_off_answer_runs_no_tools(claude):
    c, start = claude
    nid = note(c)
    start(("max_tokens", tools(("delete_note", {"id": nid}))[1]))
    turn = wait(c, send(c, "x"))["turns"][0]
    assert turn["status"] == "error" and turn["changes"] == []


def test_stop_then_continue_the_same_chat(claude):
    c, start = claude
    start("hang")
    chat_id = send(c, "first")
    assert c.post("/api/ai/chats/", json={"prompt": "y", "chat_id": chat_id}).status_code == 409
    assert c.delete(f"/api/ai/chats/{chat_id}").status_code == 409
    c.post(f"/api/ai/chats/{chat_id}/stop")
    assert wait(c, chat_id)["turns"][0]["status"] == "stopped"
    start(text("hello"))
    send(c, "second", chat_id=chat_id)
    assert [t["status"] for t in wait(c, chat_id)["turns"]] == ["stopped", "done"]
    assert c.delete(f"/api/ai/chats/{chat_id}").status_code == 204
    assert c.get(f"/api/ai/chats/{chat_id}").status_code == 404


def test_unparseable_tool_input_is_asked_again(claude):
    c, start = claude
    start(ValueError("bad json"), text("fine"))
    turn = wait(c, send(c, "x"))["turns"][0]
    assert turn["status"] == "done" and [i["text"] for i in turn["items"]] == ["fine"]


def test_restart_mid_run_leaves_a_history_that_can_continue():
    from ai.chat import _repair

    call = {"type": "tool_use", "id": "t1", "name": "read_note", "input": {}}
    user = {"role": "user", "content": "x"}

    messages = [user, {"role": "assistant", "content": [call]}]
    _repair(messages)
    assert messages[-1]["content"][0]["tool_use_id"] == "t1"

    answered = [dict(b) for b in messages]
    _repair(messages)
    assert messages == answered


@pytest.fixture
def slow_search(monkeypatch):
    """web_search fails or hangs as told; every other tool runs as usual."""
    from ai import app_tools

    real, how = app_tools.run_tool, {}

    async def run_tool(name, args, seen):
        if name != "web_search":
            return await real(name, args, seen)
        if how["search"] == "hang":
            await asyncio.sleep(60)
        raise how["search"]

    monkeypatch.setattr(app_tools, "run_tool", run_tool)
    return how


def _stored(chat_id):
    from ai import chat
    return chat._load(chat_id)["messages"]


@pytest.mark.parametrize("search", [RuntimeError("search broke"), "hang"])
def test_a_later_call_failing_keeps_the_result_of_the_one_that_ran(claude, slow_search, search):
    c, start = claude
    slow_search["search"] = search
    start(tools(("create_note", {"title": "Milk", "body": "Buy milk"}), ("web_search", {"query": "milk"})))
    chat_id = send(c, "x")
    if search == "hang":
        for _ in range(200):  # the note is made, the search is waiting
            if c.get("/api/notes/").json():
                break
            time.sleep(0.01)
        c.post(f"/api/ai/chats/{chat_id}/stop")
    turn = wait(c, chat_id)["turns"][0]
    assert turn["status"] == ("stopped" if search == "hang" else "error")
    assert [n["title"] for n in c.get("/api/notes/").json()] == ["Milk"] and len(turn["changes"]) == 1

    messages = _stored(chat_id)
    assert [m["role"] for m in messages] == ["user", "assistant", "user"]
    t0, t1 = messages[-1]["content"]
    assert (t0["tool_use_id"], t0["is_error"]) == ("toolu_0", False) and t0["content"] != "Interrupted"
    assert (t1["tool_use_id"], t1["content"], t1["is_error"]) == ("toolu_1", "Interrupted", True)


def test_repair_answers_only_the_calls_without_a_result():
    from ai.chat import _repair

    calls = [{"type": "tool_use", "id": f"t{i}", "name": "read_note", "input": {}} for i in range(2)]
    done = {"type": "tool_result", "tool_use_id": "t0", "content": "Made it", "is_error": False}
    messages = [{"role": "user", "content": "x"}, {"role": "assistant", "content": calls},
                {"role": "user", "content": [done]}]
    _repair(messages)
    assert len(messages) == 3
    assert [(b["tool_use_id"], b["content"]) for b in messages[-1]["content"]] == [("t0", "Made it"), ("t1", "Interrupted")]


def test_without_an_ai_server_the_chat_is_off(client, monkeypatch):
    from ai import storage_client
    monkeypatch.setattr(storage_client, "get_ai_config", lambda *a, **k: {"chat_url": ""})
    assert client.get("/api/ai/chats/").json()["enabled"] is False
    assert client.post("/api/ai/chats/", json={"prompt": "x"}).status_code == 503


@pytest.mark.parametrize("error, message", [
    (anthropic.APIConnectionError(request=None), "Can't reach"),
    (RuntimeError("odd"), "AI server error: odd"),
])
def test_server_trouble_is_told(claude, error, message):
    c, start = claude
    start(error)
    turn = wait(c, send(c, "x"))["turns"][0]
    assert turn["status"] == "error" and message in turn["error"]


def test_no_model_loaded_is_told_and_none_is_asked_for(claude):
    c, start = claude
    fake = start(text("never"))

    async def asleep(*_, **__):
        return {"data": [{"id": "qwen", "status": {"value": "unloaded"}}]}
    fake.get = asleep
    turn = wait(c, send(c, "x"))["turns"][0]
    assert "no model loaded" in turn["error"] and fake.requests == []


def test_a_chat_once_held_with_claude_can_go_on():
    from ai import chat

    messages = [
        {"role": "user", "content": "x"},
        {"role": "assistant", "content": [{"type": "server_tool_use", "id": "s", "name": "web_search", "input": {}}]},
        {"role": "assistant", "content": [{"type": "compaction", "content": "…"}, {"type": "text", "text": "hi"}]},
    ]
    sent = chat._params({"messages": messages}, {"model": "qwen", "effort": "low"})["messages"]
    assert sent == [messages[0], {"role": "assistant", "content": [{"type": "text", "text": "hi"}]}]


def test_request_is_valid_for_the_sdk():
    """Every parameter is one the SDK's stream() takes."""
    import inspect
    from anthropic.resources.messages import AsyncMessages
    from ai import chat

    params = chat._params({"messages": []}, {"model": "qwen", "effort": "low"})
    assert set(params) <= set(inspect.signature(AsyncMessages.stream).parameters)
