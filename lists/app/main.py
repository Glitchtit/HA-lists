"""HA-lists — FastAPI application entry point."""

from __future__ import annotations
import asyncio
import json
import logging
import os
import sys
from contextlib import asynccontextmanager
from datetime import datetime
from zoneinfo import ZoneInfo

import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import database
import live
import undo
from ha_client import get_ha_timezone

logger = logging.getLogger("lists")

VERSION = "0.0.0"
CONFIG_PATH = os.environ.get("CONFIG_PATH", "/config.json")
try:
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH) as f:
            VERSION = json.load(f).get("version", VERSION)
except Exception:
    pass


async def resolve_timezone(env=os.environ, options_path=None) -> str | None:
    """Determine the timezone: add-on option first, then TZ, then the HA API.

    The Supervisor always sets TZ in add-on containers, so the documented
    ``timezone`` option must win over it.
    """
    if options_path is None:
        options_path = env.get("OPTIONS_PATH", "/data/options.json")
    try:
        with open(options_path) as f:
            tz = (json.load(f).get("timezone") or "").strip()
    except Exception:
        tz = ""
    if tz:
        try:
            ZoneInfo(tz)
            return tz
        except Exception:
            logger.warning(
                "Ignoring timezone option %r: not a known timezone "
                "(names are case-sensitive, e.g. Europe/Helsinki)", tz
            )
    tz = env.get("TZ")
    if tz:
        return tz
    try:
        return await get_ha_timezone()
    except Exception:
        return None


@asynccontextmanager
async def lifespan(app: FastAPI):
    logging.basicConfig(
        level=logging.DEBUG if os.environ.get("DEBUG") == "1" else logging.INFO,
        format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
    )
    logger.info("Lists API v%s starting...", VERSION)

    import time as _time
    tz = await resolve_timezone()
    if tz:
        os.environ["TZ"] = tz
        _time.tzset()
        logger.info("Timezone set to %s", tz)

    db_tables = database.initialize()
    logger.info("Database ready (%d tables)", db_tables)

    undo.prune(database.get_connection())
    boards.sweep_media(database.get_connection())

    from ai import chat
    from routers.persons import sync_persons_from_ha
    try:
        persons = await sync_persons_from_ha()
        logger.info("Synced %d persons from HA", len(persons))
    except Exception as e:
        logger.warning("Could not sync persons on startup: %s", e)

    sync_task = asyncio.create_task(_person_sync_loop())

    yield

    sync_task.cancel()
    await chat.shutdown()
    database.close_connection()
    logger.info("Lists API shutdown")


async def _person_sync_loop() -> None:
    """Re-sync persons from HA every 6 hours."""
    from routers.persons import sync_persons_from_ha

    last_sync_hour = -1
    while True:
        try:
            await asyncio.sleep(60 * 15)  # check every 15 min, sync every 6h
            now = datetime.now()
            if now.hour % 6 == 0 and now.hour != last_sync_hour:
                last_sync_hour = now.hour
                try:
                    await sync_persons_from_ha()
                    logger.debug("Periodic person re-sync completed")
                except Exception as e:
                    logger.warning("Periodic person re-sync failed: %s", e)
        except asyncio.CancelledError:
            break


app = FastAPI(title="Lists", version=VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def record_undo(request: Request, call_next):
    """Record what a request changes if it asks for that; see undo.py."""
    step = request.headers.get(undo.HEADER)
    # The note chat has an undo of its own.
    if not step or request.method == "GET" or request.url.path.startswith(("/api/undo", "/api/ai/chats")):
        return await call_next(request)
    if not undo.VALID_ID.fullmatch(step):
        return JSONResponse(status_code=400, content={"detail": f"{undo.HEADER} must be 16-64 letters, digits, - or _"})
    undo.current.set(step)
    response = await call_next(request)
    conn = database.get_connection()
    if undo.recorded(conn, step):
        response.headers[undo.HEADER] = step
        if undo.prune(conn):
            boards.sweep_media(conn)
    return response


# Added after record_undo, so it runs first and the path above has no prefix.
@app.middleware("http")
async def ingress_strip(request: Request, call_next):
    """Strip the HA ingress path prefix so routes match regardless of ingress token."""
    ingress_path = request.headers.get("X-Ingress-Path", "")
    if ingress_path and request.url.path.startswith(ingress_path):
        request.scope["path"] = request.url.path[len(ingress_path):]
    live.source.set(request.headers.get("X-Live-Id"))
    return await call_next(request)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error("Unhandled error: %s %s → %s", request.method, request.url.path, exc)
    return JSONResponse(status_code=500, content={"detail": str(exc)})


from routers import folders, health, items, lists as lists_router, notes, persons, subtasks, tags
from routers import ai as ai_router
from routers import ai_chat
from routers import boards
from routers import search as search_router
from routers import tables
from routers import undo as undo_router
from routers import board_templates
from routers import note_templates

app.include_router(health.router)
app.include_router(live.router)
app.include_router(folders.router)
app.include_router(lists_router.router)
app.include_router(items.router)
app.include_router(subtasks.router)
app.include_router(tags.router)
app.include_router(persons.router)
app.include_router(ai_router.router)
app.include_router(notes.router)
app.include_router(ai_chat.router)
app.include_router(boards.router)
app.include_router(tables.router)
app.include_router(search_router.router)
app.include_router(board_templates.router)
app.include_router(note_templates.router)
app.include_router(undo_router.router)


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8100, log_level="info", ws_max_size=live.MAX_TEXT,
                timeout_graceful_shutdown=5)
