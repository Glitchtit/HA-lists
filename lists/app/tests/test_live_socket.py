"""The live connection (live.py): change notices, pointers and dragged cards."""

from __future__ import annotations

import json
import time

import pytest

import live


@pytest.fixture
def page(client, monkeypatch):
    """Open a page's connection; answers once it was greeted."""
    live.hub.__init__()
    opened = []

    def connect(board=None, **headers):
        ws = client.websocket_connect("/api/live", headers={k.replace("_", "-").encode(): v for k, v in headers.items()})
        ws.__enter__()
        opened.append(ws)
        ws.me = ws.receive_json()
        assert ws.me["t"] == "hello"
        if board is not None:
            ws.send_json({"t": "board", "id": board})
            ws.people = until(ws, "people")["people"]
        return ws

    yield connect
    for ws in opened:
        try:
            ws.__exit__(None, None, None)
        except Exception:
            pass


def until(ws, kind):
    while True:
        msg = ws.receive_json()
        if msg["t"] == kind:
            return msg


def silent(ws):
    """Nothing but the answer to a ping is waiting."""
    ws.send_json({"t": "ping"})
    return ws.receive_json()["t"] == "pong"


def user(id, name="", display=b""):
    return {"X_Remote_User_Id": id.encode(), "X_Remote_User_Name": name.encode(), "X_Remote_User_Display_Name": display}


def test_every_write_is_told_and_reads_are_not(client, page):
    ws = page()
    client.get("/api/lists/")
    assert silent(ws)
    client.post("/api/lists/", json={"name": "L"})
    first = until(ws, "changed")
    assert first["v"] == client.get("/api/changes").json()["version"] and first["own"] is False
    client.post("/api/notes/", json={"title": "N"}, headers={"X-Live-Id": ws.me["id"]})
    assert until(ws, "changed")["own"] is True
    # The AI jobs write in a thread, with ``with conn:``.
    import threading

    import database

    def job():
        with database.get_connection() as conn:
            conn.execute("UPDATE lists SET name = 'M'")
    threading.Thread(target=job).start()
    assert until(ws, "changed")["own"] is False


def test_own_and_other_changes_in_one_burst_count_as_other(client, page):
    ws = page()
    client.post("/api/lists/", json={"name": "0"})
    until(ws, "changed")
    client.post("/api/lists/", json={"name": "1"}, headers={"X-Live-Id": ws.me["id"]})
    client.post("/api/lists/", json={"name": "2"})
    assert until(ws, "changed")["own"] is False


def test_bursts_are_told_a_few_times_a_second(client, page):
    ws = page()
    start = time.monotonic()
    for i in range(60):
        client.post("/api/lists/", json={"name": str(i)})
    final = client.get("/api/changes").json()["version"]
    told = 1
    while until(ws, "changed")["v"] != final:
        told += 1
    assert told <= 2 + (time.monotonic() - start) / live.CHANGE_GAP


def test_names_come_from_the_ingress(client, page, tmp_db):
    tmp_db.execute("INSERT INTO persons (entity_id, name, ha_user_id) VALUES ('person.a', 'Anna Berg', 'u1')")
    tmp_db.commit()
    page(7, **user("u1", "anna"))
    page(7, **user("u2", "bo", "Bo Mäki".encode()))
    ws = page(7)
    assert sorted(p["name"] for p in ws.people) == ["Anna Berg", "Bo Mäki", "Guest"]
    assert all(set(p) == {"id", "name", "color"} for p in ws.people)
    # The ingress path is a header only; the socket's own path has no prefix.
    assert page(7, X_Ingress_Path=b"/api/hassio_ingress/abc").people


def test_pointers_and_drags_reach_only_the_same_board(page):
    a, b, other = page(1), page(1), page(2)
    until(a, "people")
    a.send_json({"t": "cursor", "at": [1.5, -2], "text": "secret"})
    assert b.receive_json() == {"t": "cursor", "from": a.me["id"], "at": [1.5, -2]}
    a.send_json({"t": "move", "nodes": {"5": [1, 2], "6": [1, 2, 30, 40]}, "end": True, "body": "secret"})
    assert b.receive_json() == {
        "t": "move", "from": a.me["id"], "nodes": {"5": [1, 2], "6": [1, 2, 30, 40]}, "end": True}
    assert silent(other) and silent(a)
    a.send_json({"t": "board", "id": None})
    assert [p["id"] for p in until(b, "people")["people"]] == [b.me["id"]]
    a.send_json({"t": "cursor", "at": [1, 1]})
    assert silent(a) and silent(b)


def test_leaving_in_the_middle_is_told(page):
    a, b = page(1), page(1)
    a.close()
    assert [p["id"] for p in until(b, "people")["people"]] == [b.me["id"]]
    assert len(live.hub.clients) == 1


@pytest.mark.parametrize("text", [
    "", "null", "[]", "{", "1", '"x"', "[" * 60000, "{}", '{"t": {}}', '{"t": []}',
    '{"t": "board", "id": "1"}', '{"t": "board", "id": true}', '{"t": "board", "id": -1}', '{"t": "board", "id": 1e400}',
    '{"t": "cursor", "at": [1]}', '{"t": "cursor", "at": [NaN, 1]}', '{"t": "cursor", "at": [Infinity, 1]}',
    '{"t": "cursor", "at": ["1", 1]}', '{"t": "cursor", "at": [true, 1]}', '{"t": "cursor", "at": {"0": 1}}',
    '{"t": "cursor", "at": [1' + "0" * 400 + ', 1]}',
    '{"t": "move"}', '{"t": "move", "nodes": {}}', '{"t": "move", "nodes": {"a": [1, 2]}}',
    '{"t": "move", "nodes": {"1": [1, 2, 3]}}', '{"t": "move", "nodes": {"1": null}}',
    json.dumps({"t": "move", "nodes": {str(i): [1, 2] for i in range(501)}}),
])
def test_malformed_messages_are_ignored(page, text):
    a, b = page(1), page(1)
    until(a, "people")
    a.send_text(text)
    assert silent(a) and silent(b)


@pytest.mark.parametrize("send", [lambda ws: ws.send_text("x" * 70000), lambda ws: ws.send_bytes(b"x")])
def test_too_large_or_binary_ends_the_connection(page, send):
    a, b = page(1), page(1)
    send(a)
    assert len(until(b, "people")["people"]) == 1


def test_a_slow_page_skips_steps_and_a_stuck_one_is_dropped(monkeypatch):
    import asyncio
    monkeypatch.setattr(live, "SEND_TIMEOUT", 0.2)
    monkeypatch.setattr(live, "_person", lambda headers, client_id: ("X", 1))
    monkeypatch.setattr(live, "change_version", lambda: "1")
    live.hub.__init__()

    class Socket:
        headers = {}

        def __init__(self, stuck):
            self.got, self.inbox, self.stuck = [], asyncio.Queue(), stuck

        async def accept(self): ...
        async def close(self): ...
        async def receive(self):
            return {"type": "websocket.receive", "text": await self.inbox.get()}

        async def send_text(self, text):
            await asyncio.sleep(60 if self.stuck and len(self.got) == 2 else 0.01)
            self.got.append(json.loads(text))

    async def scene():
        a, slow, stuck = Socket(False), Socket(False), Socket(True)
        tasks = [asyncio.create_task(live.live(s)) for s in (a, slow, stuck)]
        for s in (a, slow, stuck):
            s.inbox.put_nowait('{"t": "board", "id": 1}')
        await asyncio.sleep(0.1)
        for i in range(150):
            a.inbox.put_nowait(json.dumps({"t": "cursor", "at": [i, i]}))
        await asyncio.sleep(0.05)
        assert all(len(c.pending) < 5 for c in live.hub.clients)
        await asyncio.sleep(0.4)
        moves = [m["at"][0] for m in slow.got if m["t"] == "cursor"]
        assert moves[-1] == 149 and len(moves) < 60
        assert tasks[2].done() and len(live.hub.clients) == 2
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        assert not live.hub.clients

    asyncio.run(scene())


def test_a_flood_is_slowed_down(page):
    a = page(1)
    start = time.monotonic()
    for _ in range(live.BURST + 50):
        a.send_json({"t": "cursor", "at": None})
    a.send_json({"t": "ping"})
    until(a, "pong")
    assert time.monotonic() - start > 0.3
