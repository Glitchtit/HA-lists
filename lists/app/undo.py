"""HA-lists — the undo log: what each step changed, row by row.

A request that carries an ``X-Undo-Step`` header (a random id the page made up)
gets everything it changes recorded under that id; requests with the same id
are one step. routers/undo.py puts a step back.

The recording is done by TEMP triggers. They see cascades as well, exist only
in this process's connection (an older version of the add-on never meets them)
and are made anew at every start, so a migration that rebuilds a table can't
lose them.
"""

from __future__ import annotations

import contextvars
import json
import re
import sqlite3
import time

HEADER = "X-Undo-Step"
# Long enough that nobody hits another page's step by accident.
VALID_ID = re.compile(r"[A-Za-z0-9_-]{16,64}")

MAX_AGE = 24 * 3600
MAX_STEPS = 300
MAX_BYTES = 50 * 1024 * 1024

# Parents before children. note_links is not here: it follows from the note text.
TABLES = (
    "folders", "notes", "lists", "boards", "tables", "items", "subtasks",
    "tags", "item_tags", "note_aliases", "board_nodes", "board_edges",
)
# Changing only these is not something to undo.
IGNORED = {"updated_at", "viewport"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS undo_steps (
    id     TEXT    PRIMARY KEY,
    at     INTEGER NOT NULL,
    size   INTEGER NOT NULL DEFAULT 0,
    label  TEXT
);
-- One row per row a step touched. was: before the step, NULL if it made the
-- row. became: after it, NULL if it deleted the row. An update holds only the
-- changed columns.
CREATE TABLE IF NOT EXISTS undo_log (
    step    TEXT NOT NULL REFERENCES undo_steps(id) ON DELETE CASCADE,
    tbl     TEXT NOT NULL,
    key     TEXT NOT NULL,
    was     TEXT,
    became  TEXT,
    media   TEXT,
    PRIMARY KEY (step, tbl, key)
);
CREATE INDEX IF NOT EXISTS idx_undo_log_media ON undo_log(media) WHERE media IS NOT NULL;
"""

# The step that changes made right now belong to. None: they are not recorded.
current: contextvars.ContextVar[str | None] = contextvars.ContextVar("undo_step", default=None)


def _dump(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def _merge_was(was: str, became: str | None, newer: str) -> str:
    """The step touches a row again. Its first ``was`` stays, except for what
    somebody else changed in between: that must survive an undo."""
    first, left, now = json.loads(was), json.loads(became or "{}"), json.loads(newer)
    return _dump({**now, **{
        c: v for c, v in first.items() if c not in now or c not in left or now[c] == left[c]
    }})


def primary_key(conn: sqlite3.Connection, table: str) -> list[str]:
    return [c["name"] for c in conn.execute(f"PRAGMA table_info({table})") if c["pk"]]


def install(conn: sqlite3.Connection) -> None:
    """Create the log and its triggers. Safe to repeat."""
    conn.executescript(SCHEMA)
    columns: dict[str, list[str]] = {}

    def image(table: str, *values) -> str:
        """The row as JSON or, given two rows, the first one where they differ."""
        cols = columns[table]
        row = zip(cols, values, strict=False)
        if len(values) > len(cols):
            other = values[len(cols):]
            row = [(c, v) for (c, v), w in zip(row, other) if v != w and c not in IGNORED]
        return _dump(dict(row))

    # Not SQLite's own JSON functions: those round a card's position.
    conn.create_function("undo_step", 0, current.get)
    conn.create_function("undo_key", -1, lambda *v: _dump(v))
    conn.create_function("undo_image", -1, image)
    conn.create_function("undo_merge_was", 3, _merge_was)
    conn.create_function("undo_merge_became", 2, lambda a, b: _dump(json.loads(a) | json.loads(b)))

    for table in TABLES:
        cols = [c["name"] for c in conn.execute(f"PRAGMA table_info({table})")]
        columns[table] = cols
        old, new = (", ".join(f"{row}.{c}" for c in cols) for row in ("OLD", "NEW"))
        differs = " OR ".join(f"OLD.{c} IS NOT NEW.{c}" for c in cols if c not in IGNORED)
        for event, was, became, when in (
            ("INSERT", "NULL", f"undo_image('{table}', {new})", ""),
            (
                "UPDATE", f"undo_image('{table}', {old}, {new})",
                f"undo_image('{table}', {new}, {old})", f"AND ({differs})",
            ),
            ("DELETE", f"undo_image('{table}', {old})", "NULL", ""),
        ):
            row = "NEW" if event == "INSERT" else "OLD"
            key = f"undo_key({', '.join(f'{row}.{c}' for c in primary_key(conn, table))})"
            media = f"{row}.board_id || '/' || {row}.media_filename" if table == "board_nodes" else "NULL"
            name = f"undo_{table}_{event.lower()}"
            size = f"""(SELECT COALESCE(length(was), 0) + COALESCE(length(became), 0) FROM undo_log
                         WHERE step = undo_step() AND tbl = '{table}' AND key = {key})"""
            conn.executescript(f"""
                DROP TRIGGER IF EXISTS temp.{name};
                CREATE TEMP TRIGGER {name} AFTER {event} ON main.{table}
                WHEN undo_step() IS NOT NULL {when} BEGIN
                    INSERT INTO undo_steps (id, at) VALUES (undo_step(), unixepoch())
                        ON CONFLICT (id) DO UPDATE SET at = excluded.at;
                    UPDATE undo_steps SET size = size - COALESCE({size}, 0) WHERE id = undo_step();
                    INSERT INTO undo_log (step, tbl, key, was, became, media)
                        VALUES (undo_step(), '{table}', {key}, {was}, {became}, {media})
                        ON CONFLICT (step, tbl, key) DO UPDATE SET
                            was = CASE WHEN was IS NULL OR excluded.was IS NULL THEN was
                                  ELSE undo_merge_was(was, became, excluded.was) END,
                            became = CASE WHEN became IS NULL OR excluded.became IS NULL THEN excluded.became
                                     ELSE undo_merge_became(became, excluded.became) END;
                    UPDATE undo_steps SET size = size + {size} WHERE id = undo_step();
                END;
            """)
    conn.commit()


def recorded(conn: sqlite3.Connection, step: str) -> bool:
    return conn.execute("SELECT 1 FROM undo_steps WHERE id = ?", (step,)).fetchone() is not None


def prune(conn: sqlite3.Connection) -> bool:
    """Drop steps that are too old or too many, never the newest because of its
    size. True if files on disk may have lost their last use with them."""
    drop, total = [], 0
    oldest = time.time() - MAX_AGE
    for i, s in enumerate(conn.execute(
        "SELECT id, at, size FROM undo_steps ORDER BY at DESC, rowid DESC"
    )):
        total += s["size"]
        if s["at"] < oldest or i >= MAX_STEPS or (i and total > MAX_BYTES):
            drop.append((s["id"],))
    if not drop:
        return False
    had_media = any(conn.execute(
        "SELECT 1 FROM undo_log WHERE step = ? AND media IS NOT NULL", step
    ).fetchone() for step in drop)
    conn.executemany("DELETE FROM undo_steps WHERE id = ?", drop)
    conn.commit()
    return had_media
