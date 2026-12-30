"""HA-lists — the live connection of every open page.

One WebSocket per page, everything in memory. It tells pages that something was
saved, so they reload, and passes pointers and cards being dragged on to others
who look at the same board. What is on the cards never travels here.
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
import zlib
from contextlib import suppress
from contextvars import ContextVar

from fastapi import APIRouter, WebSocket

import database
from routers.health import change_version

logger = logging.getLogger(__name__)

router = APIRouter()

CHANGE_GAP = 0.3  # seconds between two "something changed"
MAX_TEXT = 64 * 1024
MAX_NODES = 500
MAX_COORD = 1e7
RATE, BURST = 100, 200  # messages per second; a page sends about 50
SEND_TIMEOUT = 10
SILENCE = 60  # pages ping every 20 s

# The page whose request is being handled: it reloads less eagerly for its own saves.
source: ContextVar[str | None] = ContextVar("live_source", default=None)


class Client:
    def __init__(self, ws: WebSocket):
        self.ws = ws
        self.id = secrets.token_hex(8)
        self.name, self.color = _person(ws.headers, self.id)
        self.board: int | None = None
        # Unsent messages. A newer one replaces an older one of its kind, so a
        # slow page skips steps instead of falling behind.
        self.pending: dict = {}
        self.wake = asyncio.Event()

    def put(self, key, msg: dict) -> None:
        self.pending[key] = msg
        self.wake.set()

    async def send_loop(self) -> None:
        while True:
            await self.wake.wait()
            self.wake.clear()
            while self.pending:
                msg = self.pending.pop(next(iter(self.pending)))
                await asyncio.wait_for(self.ws.send_text(json.dumps(msg)), SEND_TIMEOUT)

    async def receive_loop(self) -> None:
        allowance, then = BURST, time.monotonic()
        while True:
            event = await asyncio.wait_for(self.ws.receive(), SILENCE)
            if event["type"] == "websocket.disconnect":
                return
            text = event.get("text")
            if text is None or len(text) > MAX_TEXT:
                return
            now = time.monotonic()
            allowance = min(BURST, allowance + (now - then) * RATE) - 1
            then = now
            if allowance < 0:
                await asyncio.sleep(-allowance / RATE)
            hub.handle(self, text)


class Hub:
    def __init__(self):
        self.clients: list[Client] = []
        self.loop: asyncio.AbstractEventLoop | None = None
        self.timer = None
        self.told_at = 0.0
        self.told = None
        self.sources: set = set()

    # ── Something was saved ───────────────────────────────────────────────
    def committed(self) -> None:
        """Called after every commit, in whatever thread it happened."""
        if self.clients:
            with suppress(RuntimeError):  # the loop is closing
                self.loop.call_soon_threadsafe(self._changed, source.get())

    def _changed(self, by: str | None) -> None:
        self.sources.add(by)
        if self.timer is None:
            wait = self.told_at + CHANGE_GAP - self.loop.time()
            self.timer = self.loop.call_later(max(0, wait), self._tell)

    def _tell(self) -> None:
        self.timer = None
        self.told_at = self.loop.time()
        sources, self.sources = self.sources, set()
        if not self.clients:
            return
        version = change_version()
        if version == self.told:  # a commit that changed nothing
            return
        self.told = version
        for c in self.clients:
            own = sources == {c.id} and c.pending.get("changed", {}).get("own", True)
            c.put("changed", {"t": "changed", "v": version, "own": own})

    # ── Boards ────────────────────────────────────────────────────────────
    def room(self, board: int | None) -> list[Client]:
        return [c for c in self.clients if board is not None and c.board == board]

    def join(self, client: Client, board: int | None) -> None:
        left, client.board = client.board, board
        client.pending = {k: m for k, m in client.pending.items() if isinstance(k, str)}
        for b in {left, board}:
            room = self.room(b)
            people = [{"id": c.id, "name": c.name, "color": c.color} for c in room]
            for c in room:
                c.put("people", {"t": "people", "people": people})

    def handle(self, client: Client, text: str) -> None:
        """Act on one message; anything malformed is ignored."""
        try:
            msg = json.loads(text)
        except (ValueError, RecursionError):
            return
        if not isinstance(msg, dict):
            return
        kind, out = msg.get("t"), None
        if kind == "ping":
            client.put("pong", {"t": "pong"})
        elif kind == "board":
            board = msg.get("id")
            if board is None or (type(board) is int and 0 < board < 2**53):
                self.join(client, board)
        elif kind == "cursor":
            at = msg.get("at")
            if at is None or _numbers(at, (2,)):
                out = {"at": at}
        elif kind == "move":
            if _nodes_ok(msg.get("nodes")):
                out = {"nodes": msg["nodes"], "end": msg.get("end") is True}
        if out:
            for c in self.room(client.board):
                if c is not client:
                    c.put((kind, client.id), {"t": kind, "from": client.id, **out})


def _numbers(value, sizes: tuple[int, ...]) -> bool:
    return isinstance(value, list) and len(value) in sizes and all(
        type(n) in (int, float) and -MAX_COORD <= n <= MAX_COORD for n in value
    )


def _nodes_ok(nodes) -> bool:
    """Card id → [x, y] or [x, y, width, height]."""
    return isinstance(nodes, dict) and 0 < len(nodes) <= MAX_NODES and all(
        len(k) <= 16 and k.isascii() and k.isdigit() and _numbers(at, (2, 4)) for k, at in nodes.items()
    )


def _person(headers, client_id: str) -> tuple[str, int]:
    """Name and colour number, only from what the ingress says about the user."""
    def header(name: str) -> str:
        value = headers.get(f"X-Remote-User-{name}", "")
        try:
            return value.encode("latin-1").decode("utf-8")  # headers arrive as latin-1
        except UnicodeError:
            return value

    user = header("Id")
    row = user and database.get_connection().execute(
        "SELECT rowid, name FROM persons WHERE ha_user_id = ?", (user,)
    ).fetchone()
    if row:
        return row["name"][:60], row["rowid"]
    name = header("Display-Name") or header("Name") or "Guest"
    return name[:60], zlib.crc32((user or client_id).encode())


hub = Hub()
database.on_commit = hub.committed


# No Origin check: another site can't know the ingress token in the path nor send
# its SameSite cookie, and behind proxies Origin and Host need not agree.
@router.websocket("/api/live")
async def live(ws: WebSocket) -> None:
    await ws.accept()
    client = Client(ws)
    hub.loop = asyncio.get_running_loop()
    hub.clients.append(client)  # before reading the version, so no change falls in between
    client.put("hello", {"t": "hello", "id": client.id, "v": change_version()})
    tasks = [asyncio.create_task(client.send_loop()), asyncio.create_task(client.receive_loop())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        hub.clients.remove(client)
        hub.join(client, None)
        for task in tasks:
            task.cancel()
        for result in await asyncio.gather(*tasks, return_exceptions=True):
            if isinstance(result, Exception):
                logger.debug("Live connection ended: %r", result)
        with suppress(Exception):  # usually closed already
            await asyncio.wait_for(ws.close(), 2)
