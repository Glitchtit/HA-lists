"""HA-lists — put a recorded step back (see undo.py for the recording).

Undoing is recorded as a step of its own, so redo is the same endpoint with the
id that undo answered.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
import time
from collections import namedtuple

from fastapi import APIRouter, HTTPException

import undo
from database import get_connection, write_lock
from routers.boards import _validate_parent_group
from routers.notes import _sync_links

router = APIRouter(prefix="/api/undo", tags=["undo"])

Change = namedtuple("Change", "table key was became")  # was, became: columns, or None for no row
Ref = namedtuple("Ref", "table column parent keep_null")  # a foreign key

_TYPES = {
    "folders": "folder", "notes": "note", "lists": "list", "boards": "board", "tables": "table",
    "items": "task", "subtasks": "subtask", "tags": "tag", "item_tags": "tag",
    "note_aliases": "alias", "board_nodes": "card", "board_edges": "link",
}
_PARENTS = {
    "folders": None, "notes": "folder_id", "lists": "folder_id", "boards": "folder_id",
    "tables": "folder_id", "items": "list_id", "subtasks": "item_id", "tags": None,
    "item_tags": "item_id", "note_aliases": "note_id", "board_nodes": "board_id",
    "board_edges": "board_id",
}
_PLACE = {"x", "y", "z", "sort_order", "parent_group_id", "list_id", "folder_id"}
_NAME = {"title", "name", "ai_generated"}


def _refs(conn: sqlite3.Connection) -> list[Ref]:
    return [
        Ref(t, r["from"], r["table"], r["on_delete"] == "SET NULL")
        for t in undo.TABLES for r in conn.execute(f"PRAGMA foreign_key_list({t})").fetchall()
    ]


class _Rows:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn
        self.keys = {
            t: " AND ".join(f"{c} = ?" for c in undo.primary_key(conn, t)) for t in undo.TABLES
        }

    def get(self, table: str, key) -> dict | None:
        row = self.conn.execute(f"SELECT * FROM {table} WHERE {self.keys[table]}", key).fetchone()
        return dict(row) if row else None

    def exists(self, table: str, value) -> bool:
        column = "entity_id" if table == "persons" else "id"
        return self.conn.execute(
            f"SELECT 1 FROM {table} WHERE {column} = ?", (value,)
        ).fetchone() is not None


def _name(conn: sqlite3.Connection, table: str, row: dict) -> str:
    if table == "item_tags":
        tag = conn.execute("SELECT name FROM tags WHERE id = ?", (row["tag_id"],)).fetchone()
        return tag["name"] if tag else ""
    name = row.get("title") or row.get("name") or row.get("alias") or row.get("label") or ""
    if not name and table == "board_nodes" and row.get("ref_id") and row["kind"] in ("list", "note", "board", "table"):
        column = "title" if row["kind"] == "note" else "name"
        ref = conn.execute(
            f"SELECT {column} FROM {row['kind']}s WHERE id = ?", (row["ref_id"],)
        ).fetchone()
        name = ref[0] if ref else ""
    return name


def _called(conn: sqlite3.Connection, table: str, row: dict) -> str:
    kind, name = _TYPES[table].capitalize(), _name(conn, table, row)
    return f"{kind} “{name}”" if name else f"The {_TYPES[table]}"


def _revert(conn: sqlite3.Connection, changes: list[Change]) -> None:
    """Take ``changes`` back, or raise a 409 and leave the rollback to the caller."""
    rows = _Rows(conn)
    refs = _refs(conn)
    restore = [c for c in changes if c.became is None]
    remove = [c for c in changes if c.was is None]
    back = {(c.table, c.key[0]) for c in restore}
    gone = {(c.table, c.key[0]) for c in remove}
    gone_rows = {(c.table, *c.key) for c in remove}

    def parent_ok(ref: Ref, value) -> bool:
        return value is None or (ref.parent, value) in back or rows.exists(ref.parent, value)

    def conflict(table: str, row: dict, what: str) -> HTTPException:
        return HTTPException(409, f"{_called(conn, table, row)} {what}")

    # Children first, so that restoring a board's cards doesn't restamp the board.
    for table in reversed(undo.TABLES):
        columns = {c["name"] for c in conn.execute(f"PRAGMA table_info({table})").fetchall()}
        mine = [r for r in refs if r.table == table]
        for c in (c for c in restore if c.table == table):
            if rows.get(table, c.key):
                continue
            row = {k: v for k, v in c.was.items() if k in columns}
            lost = [r for r in mine if not parent_ok(r, row[r.column])]
            if any(not r.keep_null for r in lost):
                if table in ("item_tags", "board_edges"):
                    continue  # one of the two things it joined was deleted later
                raise conflict(table, row, "can't come back: what it was in has been deleted")
            row.update((r.column, None) for r in lost)
            if table == "tags" and conn.execute(
                "SELECT 1 FROM tags WHERE name = ?", (row["name"],)
            ).fetchone():
                raise conflict(table, row, "can't come back: there is a new one with that name")
            conn.execute(
                f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})",
                list(row.values()),
            )

    for c in (c for c in changes if c.was is not None and c.became is not None):
        now = rows.get(c.table, c.key)
        mine = {r.column: r for r in refs if r.table == c.table}
        updates = {}
        for column, value in c.was.items():
            left = c.became.get(column)
            if value == left or column in undo.IGNORED:
                continue
            ref = mine.get(column)
            # It only changed because its folder or group came or went with this step.
            side_effect = ref and ref.keep_null and (
                (ref.parent, value) in back or (ref.parent, left) in gone
            )
            if now is None:
                if side_effect:
                    continue
                raise HTTPException(409, f"The {_TYPES[c.table]} has been deleted since")
            if column not in now or now[column] == value:
                continue
            if now[column] != left:
                if side_effect:
                    continue
                raise conflict(c.table, now, "has been changed since")
            if ref and not parent_ok(ref, value):
                if not ref.keep_null:
                    raise conflict(c.table, now, "can't go back: what it was in has been deleted")
                value = None
            updates[column] = value
        if updates:
            if "updated_at" in now:
                updates["updated_at"] = conn.execute("SELECT CURRENT_TIMESTAMP").fetchone()[0]
            conn.execute(
                f"UPDATE {c.table} SET {', '.join(f'{k} = ?' for k in updates)} WHERE {rows.keys[c.table]}",
                [*updates.values(), *c.key],
            )

    # Everything is checked before anything goes, because a delete cascades.
    doomed = []
    for c in remove:
        now = rows.get(c.table, c.key)
        if now is None:
            continue
        added = next((
            r for r in refs if r.parent == c.table and any(
                (r.table, *k) not in gone_rows
                for k in conn.execute(
                    f"SELECT {', '.join(undo.primary_key(conn, r.table))} FROM {r.table} WHERE {r.column} = ?",
                    (c.key[0],),
                )
            )
        ), None)
        if c.table == "tags" and added:
            continue  # other tasks have the tag by now
        if any(now[k] != v for k, v in c.became.items() if k in now and k not in undo.IGNORED):
            raise conflict(c.table, now, "has been changed since")
        if added:
            raise conflict(c.table, now, "has been added to since")
        doomed.append(c)
    for table in undo.TABLES:
        for c in (c for c in doomed if c.table == table):
            conn.execute(f"DELETE FROM {table} WHERE {rows.keys[table]}", c.key)

    for c in changes:
        if c.was is None:
            continue
        if c.table == "notes" and "body" in c.was:
            note = rows.get("notes", c.key)
            if note:
                _sync_links(conn, note["id"], note["body"])
        if c.table == "board_nodes" and c.was.get("parent_group_id"):
            node = rows.get("board_nodes", c.key)
            if node:
                try:
                    _validate_parent_group(
                        conn, node["board_id"], node["parent_group_id"], child_node_id=node["id"]
                    )
                except HTTPException as exc:
                    raise conflict("board_nodes", node, "can't go back into its group") from exc


def _describe(conn: sqlite3.Connection, changes: list[Change]) -> str:
    """What the step did, to go after "Undone: ", e.g. ``delete task “Milk”``."""
    kinds = {
        "add": [c for c in changes if c.was is None],
        "delete": [c for c in changes if c.became is None],
        "": changes,
    }
    verb, subset = next((v, cs) for v, cs in kinds.items() if cs)
    table = next(t for t in undo.TABLES if any(c.table == t for c in subset))
    picked = [c for c in subset if c.table == table]
    if not verb:  # renaming a note also edits the notes that link to it
        picked = [c for c in picked if "title" in c.was] or picked
    current = _Rows(conn)
    rows = [{**(current.get(table, c.key) or {}), **(c.became or c.was)} for c in picked]
    if not verb:
        touched = {k for c in picked for k, v in c.was.items() if c.became.get(k) != v}
        status = rows[0].get("status") if "status" in touched else None
        if touched <= _PLACE:
            verb = "move"
        elif touched <= _NAME:
            verb = "rename"
        elif status:
            verb = {"completed": "complete", "open": "reopen", "archived": "archive"}[status]
        elif touched == {"archived"}:
            verb = "archive" if rows[0]["archived"] else "unarchive"
        elif touched == {"locked"}:
            verb = "lock" if rows[0]["locked"] else "unlock"
        else:
            verb = "edit"
    noun = _TYPES[table]
    if table == "item_tags" and verb == "delete":
        verb = "remove"  # the tag itself is still there
    if table == "board_nodes" and all(r.get("kind") == "group" for r in rows):
        noun = "group"
    if len(rows) > 1:
        return f"{verb} {len(rows)} {noun}{'es' if noun == 'alias' else 's'}"
    name = _name(conn, table, rows[0])
    return f"{verb} {noun} “{name}”" if name else f"{verb} {noun}"


def _summary(conn: sqlite3.Connection, changes: list[Change]) -> list[dict]:
    """The topmost things that came back, went or changed, for the page to show."""
    keys = {
        kind: {(c.table, c.key[0]) for c in changes if (c.was is None, c.became is None) == kind}
        for kind in ((True, False), (False, True))
    }
    parents = {(r.table, r.column): r.parent for r in _refs(conn)}
    current = _Rows(conn)
    out = []
    for c in sorted(changes, key=lambda c: undo.TABLES.index(c.table)):
        row = c.became or c.was
        if c.was is not None and c.became is not None:
            row = {**(current.get(c.table, c.key) or {}), **row}
        column = _PARENTS[c.table]
        parent_id = row.get(column) if column else None
        same_kind = keys.get((c.was is None, c.became is None), ())
        if column and (parents[c.table, column], parent_id) in same_kind:
            continue
        out.append({
            "type": _TYPES[c.table],
            "id": c.key[-1] if c.table == "item_tags" else c.key[0],
            "name": _name(conn, c.table, row),
            "change": "restored" if c.was is None else "removed" if c.became is None else "changed",
            "parent_id": parent_id,
        })
    return out[:100]


def _load(conn: sqlite3.Connection, step: str) -> list[Change]:
    changes = [
        Change(r["tbl"], json.loads(r["key"]), json.loads(r["was"] or "null"), json.loads(r["became"] or "null"))
        for r in conn.execute("SELECT * FROM undo_log WHERE step = ? ORDER BY rowid", (step,))
    ]
    # Neither before nor after: the step made the row and deleted it again.
    return [c for c in changes if c.was is not None or c.became is not None]


@router.post("/{step_id}")
async def undo_step(step_id: str):
    """Undo a step, or redo one that was undone.

    The step is used up. The answer's ``step`` is the one that reverses this.
    409 means that somebody changed the same things later; nothing was done.
    """
    conn = get_connection()
    step = conn.execute(
        "SELECT label FROM undo_steps WHERE id = ? AND at >= ?", (step_id, time.time() - undo.MAX_AGE)
    ).fetchone()
    changes = _load(conn, step_id) if step else []
    if not changes:
        raise HTTPException(404, "This is too long ago to undo")
    label = step["label"] or _describe(conn, changes)

    reverse = secrets.token_urlsafe(16)
    token = undo.current.set(reverse)
    write_lock.acquire()
    try:
        if not conn.in_transaction:
            conn.execute("BEGIN")
        # Rows come back in any order; the commit checks that they fit together.
        conn.execute("PRAGMA defer_foreign_keys = ON")
        _revert(conn, changes)
        done = _load(conn, reverse)
        if not done:
            raise HTTPException(409, "There is nothing left to undo here")
        answer = {"step": reverse, "label": label, "changes": _summary(conn, done)}
        conn.execute("UPDATE undo_steps SET label = ? WHERE id = ?", (label, reverse))
        conn.execute("DELETE FROM undo_steps WHERE id = ?", (step_id,))
        conn.commit()
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(409, "This can't be undone any more") from exc
    except Exception:
        conn.rollback()
        raise
    finally:
        write_lock.release()
        undo.current.reset(token)
    return answer
