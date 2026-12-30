"""HA-lists — the note chat's tools, and undo for what they change.

Every change goes through the same functions as the notes API, so links and
search stay in step. Nothing is deleted: "delete" archives the note.

The tools never wait on anything, so each one runs in one go on the event
loop, like the async note endpoints, and can't interleave with a user's save.
"""

from __future__ import annotations

import difflib
import hashlib
import logging
import secrets
from typing import Any

from fastapi import HTTPException

from database import get_connection
from models import NoteCreate, NoteUpdate
from routers import notes, search

logger = logging.getLogger(__name__)

_MAX_DIFF_LINES = 400


class ToolError(Exception):
    """The message goes back to Claude, which can correct itself."""


def _tool(name: str, description: str, properties: dict, required: list[str]) -> dict:
    return {
        "name": name,
        "description": description,
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
    }


_ID = {"type": "integer", "description": "Note id, as given by list_notes or search_notes."}
_FOLDER = {"type": "string", "description": 'Folder name. "" means no folder.'}

TOOL_DEFS: list[dict] = [
    _tool("list_notes", "List every folder and the notes in it, with note ids.", {}, []),
    _tool(
        "search_notes",
        "Full-text search over note titles and bodies (prefix match, all words must occur). Best match first.",
        {"query": {"type": "string"}},
        ["query"],
    ),
    _tool(
        "read_note",
        "Read a note's full text, folder and backlinks. Required before changing it.",
        {"id": _ID},
        ["id"],
    ),
    _tool(
        "create_note",
        "Create a note.",
        {"title": {"type": "string"}, "body": {"type": "string"}, "folder": _FOLDER},
        ["title", "body"],
    ),
    _tool(
        "edit_note",
        "Replace exact text in a note. old_string must match the body exactly (including whitespace) "
        "and occur exactly once unless replace_all is true. Read the note first.",
        {
            "id": _ID,
            "old_string": {"type": "string"},
            "new_string": {"type": "string"},
            "replace_all": {"type": "boolean"},
        },
        ["id", "old_string", "new_string"],
    ),
    _tool(
        "rewrite_note",
        "Replace a note's whole body. Prefer edit_note for partial changes. Read the note first.",
        {"id": _ID, "body": {"type": "string"}},
        ["id", "body"],
    ),
    _tool(
        "move_note",
        "Rename a note and/or move it to another folder. [[Links]] to it in other notes follow a rename.",
        {"id": _ID, "title": {"type": "string"}, "folder": _FOLDER},
        ["id"],
    ),
    _tool("delete_note", "Delete a note (it is archived, so the user can get it back).", {"id": _ID}, ["id"]),
]

_PY_TYPES = {"string": str, "integer": int, "boolean": bool}


def _validate(name: str, args: Any) -> dict:
    """Tool input is streamed unchecked, so it can be cut short or malformed."""
    tool = next((t for t in TOOL_DEFS if t["name"] == name), None)
    if tool is None:
        raise ToolError(f"Unknown tool: {name}")
    if not isinstance(args, dict):
        raise ToolError("Invalid input: expected an object")
    schema = tool["input_schema"]
    for key in schema["required"]:
        if key not in args:
            raise ToolError(f'Invalid input: "{key}" is required')
    for key, value in args.items():
        prop = schema["properties"].get(key)
        if prop is None:
            raise ToolError(f'Invalid input: unknown field "{key}"')
        if type(value) is not _PY_TYPES[prop["type"]]:
            raise ToolError(f'Invalid input: "{key}" must be of type {prop["type"]}')
    return args


def _hash(body: str) -> str:
    return hashlib.sha256(body.encode()).hexdigest()


def _note(note_id: int) -> dict:
    row = get_connection().execute(
        "SELECT * FROM notes WHERE id = ? AND archived = 0", (note_id,)
    ).fetchone()
    if row is None:
        raise ToolError(f"No note with id {note_id}")
    return dict(row)


def _note_for_change(note_id: int, seen: dict[str, str]) -> dict:
    note = _note(note_id)
    known = seen.get(str(note_id))
    if known is None:
        raise ToolError("You have not read this note yet. Read it before changing it.")
    if known != _hash(note["body"]):
        raise ToolError("The note has changed since you last read it. Read it again before changing it.")
    return note


def _folder_id(name: str) -> int | None:
    if not name.strip():
        return None
    rows = get_connection().execute(
        "SELECT id, name FROM folders WHERE archived = 0 ORDER BY id"
    ).fetchall()
    for r in rows:
        if r["name"].lower() == name.strip().lower():
            return r["id"]
    raise ToolError(f"No folder named {name!r}. Folders: {', '.join(r['name'] for r in rows) or '(none)'}")


def _require_free_title(title: str, *, except_id: int | None = None) -> str:
    title = title.strip()
    if not title:
        raise ToolError("title must not be empty")
    row = get_connection().execute(
        "SELECT id FROM notes WHERE ulower(title) = ulower(?) AND archived = 0 AND id IS NOT ?",
        (title, except_id),
    ).fetchone()
    if row:
        raise ToolError(f"A note titled {title!r} already exists (id {row['id']})")
    return title


def _diff(before: str, after: str) -> dict[str, Any]:
    lines = list(difflib.unified_diff(before.splitlines(), after.splitlines(), n=2, lineterm=""))[2:]
    out = {
        "added": sum(line.startswith("+") for line in lines),
        "removed": sum(line.startswith("-") for line in lines),
    }
    if len(lines) > _MAX_DIFF_LINES:
        lines = lines[:_MAX_DIFF_LINES] + [f"… {len(lines) - _MAX_DIFF_LINES} more lines"]
    return {**out, "detail": "\n".join(lines)}


def _change(op: str, note_id: int, title: str, before: dict, after: dict, diff: dict | None = None) -> dict:
    """What undo needs: the fields the change set, as they were and as it left them."""
    return {
        "id": secrets.token_urlsafe(6),
        "op": op,
        "note_id": note_id,
        "title": title,
        "before": before,
        "after": after,
        "added": diff["added"] if diff else 0,
        "removed": diff["removed"] if diff else 0,
        "undone": False,
    }


async def _set_body(note: dict, body: str, seen: dict[str, str]) -> dict:
    await notes.update_note(note["id"], NoteUpdate(body=body))
    seen[str(note["id"])] = _hash(body)
    diff = _diff(note["body"], body)
    return {
        "content": f"Changed note {note['id']}",
        "summary": f"Edited {note['title']} (+{diff['added']} −{diff['removed']})",
        "detail": diff["detail"],
        "change": _change("edit", note["id"], note["title"], {"body": note["body"]}, {"body": body}, diff),
    }


async def _run(name: str, a: dict, seen: dict[str, str]) -> dict:
    conn = get_connection()

    if name == "list_notes":
        folders = conn.execute(
            "SELECT id, name, archived FROM folders ORDER BY sort_order, id"
        ).fetchall()
        rows = conn.execute(
            "SELECT id, title, folder_id FROM notes WHERE archived = 0 ORDER BY title"
        ).fetchall()
        known = {f["id"] for f in folders}
        lines = []
        for fid, label, archived in [
            *((f["id"], f["name"], f["archived"]) for f in folders), (None, "(no folder)", 0)
        ]:
            inside = [
                r for r in rows
                if (r["folder_id"] if r["folder_id"] in known else None) == fid
            ]
            if archived and not inside:
                continue  # an archived folder with no active notes stays out
            lines.append(f"{label}{' (archived)' if archived else ''}/")
            lines += [f"  [{r['id']}] {r['title']}" for r in inside]
        text = "\n".join(lines)
        return {"content": text, "summary": f"Listed {len(rows)} notes", "detail": text}

    if name == "search_notes":
        found = await search.search(q=a["query"], limit=50, entity_type="note")
        hits = [r for r in found["results"] if r["type"] == "note"]
        text = "\n".join(f"[{h['id']}] {h['title']}: {h['snippet']}" for h in hits) or "No matches."
        return {"content": text, "summary": f"Searched “{a['query']}” ({len(hits)} found)", "detail": text}

    if name == "read_note":
        note = _note(a["id"])
        seen[str(note["id"])] = _hash(note["body"])
        folder = conn.execute("SELECT name FROM folders WHERE id = ?", (note["folder_id"],)).fetchone()
        backlinks = await notes.get_backlinks(note["id"])
        head = (
            f"Title: {note['title']}\nFolder: {folder['name'] if folder else '(none)'}\n"
            f"Backlinks: {', '.join(f'[{b.note_id}] {b.title}' for b in backlinks) or '(none)'}"
        )
        return {
            "content": f"{head}\n<body>\n{note['body']}\n</body>",
            "summary": f"Read {note['title']}",
        }

    if name == "create_note":
        title = _require_free_title(a["title"])
        folder_id = _folder_id(a.get("folder", ""))
        note = await notes.create_note(NoteCreate(title=title, body=a["body"], folder_id=folder_id))
        seen[str(note["id"])] = _hash(a["body"])
        diff = _diff("", a["body"])
        return {
            "content": f"Created note {note['id']}",
            "summary": f"Created {title} (+{diff['added']})",
            "detail": diff["detail"],
            "change": _change(
                "create", note["id"], title,
                {"archived": True}, {"archived": False, "title": title, "body": a["body"]}, diff,
            ),
        }

    if name == "edit_note":
        note = _note_for_change(a["id"], seen)
        old, new = a["old_string"], a["new_string"]
        if not old:
            raise ToolError("old_string must not be empty; use rewrite_note to fill an empty note")
        if old == new:
            raise ToolError("old_string and new_string are identical")
        count = note["body"].count(old)
        if count == 0:
            raise ToolError("old_string not found in the note")
        if count > 1 and not a.get("replace_all"):
            raise ToolError(f"old_string occurs {count} times; include more surrounding text or set replace_all")
        return await _set_body(note, note["body"].replace(old, new), seen)

    if name == "rewrite_note":
        note = _note_for_change(a["id"], seen)
        return await _set_body(note, a["body"], seen)

    if name == "move_note":
        note = _note(a["id"])
        after: dict[str, Any] = {}
        if "title" in a:
            after["title"] = _require_free_title(a["title"], except_id=note["id"])
        if "folder" in a:
            after["folder_id"] = _folder_id(a["folder"])
        after = {k: v for k, v in after.items() if v != note[k]}
        if not after:
            raise ToolError("Nothing to change: give a new title and/or folder")
        await notes.update_note(note["id"], NoteUpdate(**after))
        title = after.get("title", note["title"])
        what = f"Renamed {note['title']} to {title}" if "title" in after else f"Moved {title}"
        if "folder_id" in after:
            what += f" ({a['folder'].strip() or 'no folder'})"
        return {
            "content": what,
            "summary": what,
            "change": _change("move", note["id"], title, {k: note[k] for k in after}, after),
        }

    # delete_note
    note = _note(a["id"])
    await notes.update_note(note["id"], NoteUpdate(archived=True))
    return {
        "content": f"Archived note {note['id']}",
        "summary": f"Archived {note['title']}",
        "change": _change("delete", note["id"], note["title"], {"archived": False}, {"archived": True}),
    }


async def run_tool(name: str, args: Any, seen: dict[str, str]) -> dict:
    """Run one tool. ``seen`` maps note id → hash of the body Claude last saw."""
    try:
        return {"is_error": False, **await _run(name, _validate(name, args), seen)}
    except ToolError as exc:
        return {"is_error": True, "content": str(exc), "summary": f"{name}: {exc}"}


async def undo(changes: list[dict], *, only: str | None, force: bool) -> list[dict]:
    """Undo ``changes`` (or just the one with id ``only``), newest first.

    A note that was changed since is reported as a conflict and left alone
    unless ``force`` is set. One that cannot be undone is reported as failed
    and does not stop the others. Undone changes are marked in place.
    """
    results = []
    for c in reversed(changes):
        if c["undone"] or (only and c["id"] != only):
            continue
        row = get_connection().execute("SELECT * FROM notes WHERE id = ?", (c["note_id"],)).fetchone()
        if row is None:
            results.append({"id": c["id"], "status": "failed", "message": "The note no longer exists"})
            continue
        if not force and any(row[k] != v for k, v in c["after"].items()):
            results.append({"id": c["id"], "status": "conflict", "message": "The note was changed later. Undoing now also drops those later changes"})
            continue
        try:
            await notes.update_note(c["note_id"], NoteUpdate(**c["before"]))
        except Exception as exc:
            get_connection().rollback()
            logger.warning("Could not undo change %s: %s", c["id"], exc)
            reason = exc.detail if isinstance(exc, HTTPException) else exc
            results.append({"id": c["id"], "status": "failed", "message": f"Could not undo this change: {reason}"})
            continue
        c["undone"] = True
        results.append({"id": c["id"], "status": "undone"})
    return results
