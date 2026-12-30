"""HA-lists — Health check endpoint."""

from __future__ import annotations
import json
import os
import time

from fastapi import APIRouter

from database import get_connection
from models import HealthResponse

router = APIRouter(prefix="/api", tags=["health"])

_STARTED = time.time_ns()  # total_changes starts over when the add-on restarts


@router.get("/changes")
async def changes() -> dict[str, str]:
    """A value that differs whenever anything in the database changed.

    Open pages poll it to know when to reload. All writes go through the one
    shared connection, so its change counter sees every one of them.
    """
    return {"version": f"{_STARTED}-{get_connection().total_changes}"}


@router.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    version = "0.0.0"
    try:
        cfg_path = os.environ.get("CONFIG_PATH", "/config.json")
        if os.path.exists(cfg_path):
            with open(cfg_path) as f:
                version = json.load(f).get("version", version)
    except Exception:
        pass

    db_tables = 0
    try:
        conn = get_connection()
        db_tables = conn.execute(
            "SELECT count(*) FROM sqlite_master WHERE type='table'"
        ).fetchone()[0]
    except Exception:
        pass

    return HealthResponse(status="ok", version=version, db_tables=db_tables)
