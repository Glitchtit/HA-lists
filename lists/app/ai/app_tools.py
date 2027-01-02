"""HA-lists — the chat's tools for everything but note text (see note_tools.py).

Every change goes through the same functions as the API. A tool call is one
step in the undo log (see undo.py), so it can be undone for as long as the log
keeps it. Table cells are not in that log: their change holds the cells.

As in note_tools.py no change here waits, so a call can't interleave with a save.
"""

from __future__ import annotations

import json
import logging
import re
import secrets
import sqlite3
from datetime import date
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

import undo as undo_log
from database import get_connection
from models import (
    TABLE_MAX_COLS, TABLE_MAX_ROWS,
    BoardCreate, BoardEdgeCreate, BoardNodeCreate, BoardNodeTranslate, BoardNodeUpdate, BoardUpdate,
    FolderCreate, FolderUpdate, ItemCreate, ItemUpdate, ListCreate, ListUpdate,
    SubtaskCreate, SubtaskUpdate, TableCreate, TableData, TableUpdate,
)
from routers import boards, folders, items, lists, search, subtasks, tables
from routers import undo as undo_router

from . import note_tools, storage_client
from .note_tools import ToolError

logger = logging.getLogger(__name__)

_MAX_TASKS = 300
_MAX_TABLE_ROWS = 300
_MAX_WEB_RESULTS = 10
_COL_WIDTH = 110

# ── Input ───────────────────────────────────────────────────────────────────

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Coord = Annotated[float, Field(ge=-1e6, le=1e6, allow_inf_nan=False)]
Size = Annotated[float, Field(ge=40, le=5000, allow_inf_nan=False)]
Color = Literal["gray", "blue", "green", "amber", "red", "purple", "orange"]
Kind = Literal["folder", "list", "board", "table"]
_DUE = 'Local time: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM".'
_PRIORITY = "0 none, 1 low, 2 medium, 3 high"


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Overview(_Input):
    """List all folders with the lists, notes, boards and tables in them (with ids), the people tasks can be assigned to, and the task tags."""
    include_archived: bool = False


class Search(_Input):
    """Full-text search over names and contents (prefix match, all words must occur). Best match first."""
    query: str
    type: Literal["list", "item", "note", "board", "card", "table"] | None = Field(None, description='"item" is a task, "card" a card on a board.')


class WebSearch(_Input):
    """Search the web. Gives the title, address and a short excerpt of each result, not the whole page."""
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]


class ListTasks(_Input):
    """Read tasks with all their fields and subtasks. Without list_id or ids: from every list that is not archived."""
    list_id: int | None = None
    ids: list[int] | None = None
    status: Literal["open", "completed", "archived", "all"] = Field("open", description="Default open. Ignored with ids. Archived tasks are completed ones that were cleared away.")
    assigned_to: str | None = Field(None, description="A person id.")
    tag: str | None = None
    due_until: date | None = Field(None, description="Only tasks due on or before this day, overdue ones included.")


class NewTask(_Input):
    title: Name
    notes: str = ""
    assigned_to: str | None = Field(None, description="A person id.")
    due_at: str | None = Field(None, description=_DUE)
    priority: int = Field(0, ge=0, le=3, description=_PRIORITY)
    estimate_min: int | None = Field(None, ge=0, description="Minutes.")
    estimate_max: int | None = Field(None, ge=0, description="Minutes.")
    tags: list[Name] = []
    subtasks: list[Name] = []


class AddTasks(_Input):
    """Add tasks to the end of a list."""
    list_id: int
    tasks: Annotated[list[NewTask], Field(min_length=1, max_length=200)]


class TaskPatch(_Input):
    id: int
    title: Name = None
    notes: str = None
    status: Literal["open", "completed"] = None
    list_id: int = Field(None, description="Moves the task to this list.")
    assigned_to: str | None = Field(None, description="A person id, or null for nobody.")
    due_at: str | None = Field(None, description=f"{_DUE} null removes it.")
    priority: int = Field(None, ge=0, le=3, description=_PRIORITY)
    estimate_min: int | None = Field(None, ge=0)
    estimate_max: int | None = Field(None, ge=0)
    sort_order: int = Field(None, description="Position in the list, lowest first.")
    add_tags: list[Name] = []
    remove_tags: list[Name] = []


class UpdateTasks(_Input):
    """Change, complete, reopen or move tasks. Give only the fields to change."""
    tasks: Annotated[list[TaskPatch], Field(min_length=1, max_length=200)]


class DeleteTasks(_Input):
    """Delete tasks with their subtasks. To tick tasks off use update_tasks instead."""
    ids: Annotated[list[int], Field(min_length=1)]


class SubtaskPatch(_Input):
    id: int
    title: Name = None
    status: Literal["open", "completed"] = None


class EditSubtasks(_Input):
    """Add, change, complete and delete subtasks of one task."""
    task_id: int
    add: list[Name] = []
    update: list[SubtaskPatch] = []
    delete: list[int] = []


class CreateEntry(_Input):
    """Create an empty folder, list, board or table."""
    kind: Kind
    name: Name
    folder: str = Field("", description='Name of the folder to put it in. "" means no folder. Folders can\'t be nested.')
    icon: str | None = Field(None, max_length=16, description="One emoji.")


class ChangeEntry(_Input):
    """Rename, move, archive or unarchive a folder, list, board or table. Archive when asked to delete one: nothing is lost that way."""
    kind: Kind
    id: int
    name: Name = None
    folder: str = Field(None, description='Name of the folder to move it to. "" means no folder.')
    icon: str = Field(None, min_length=1, max_length=16, description="One emoji.")
    archived: bool = None


class ReadBoard(_Input):
    """Read a board: its cards, groups and links with their ids, positions and sizes."""
    id: int


class NewCard(_Input):
    # llama.cpp has the model write the required fields first and the others
    # after them, each in this order: an optional kind was skipped every time.
    kind: Literal["card", "group", "list", "note", "table", "board"] = Field(description="A text card, a group around other cards, or an existing list, note, table or board shown on this board.")
    title: str
    body: str = Field(description='Markdown, for a card. "" for the other kinds.')
    x: Coord
    y: Coord
    width: Size = Field(description="Usually 240 for a card.")
    height: Size = Field(description="Usually 160 for a card.")
    key: str | None = Field(None, description="A name you make up (or leave out and use the title), to use this card as group, source or target in the same call.")
    group: int | str | None = Field(None, description="Id or key of the group it is in.")
    color: Color | None = None
    ref_id: int | None = Field(None, description="Id of the list, note, table or board to show.")


class CardPatch(_Input):
    id: int
    title: str = None
    body: str = None
    color: Color | None = None
    x: Coord = None
    y: Coord = None
    width: Size = None
    height: Size = None
    locked: bool = None
    group: int | str | None = None


class NewLink(_Input):
    source: int | str = Field(description="Card id or key.")
    target: int | str = Field(description="Card id or key.")
    label: str = ""


class EditBoard(_Input):
    """Add, change, move and delete cards, groups and links on a board. Read the board first to see what is where.
    x and y are the top left corner, y grows downwards, and positions never depend on the group. Leave about 40 between cards, and make a group large enough to surround its cards with 40 on each side and 60 on top. Moving a group moves everything in it."""
    board_id: int
    add: Annotated[list[NewCard], Field(max_length=200)] = []
    update: list[CardPatch] = []
    delete: list[int] = []
    add_links: list[NewLink] = []
    delete_links: list[int] = []


class ReadTable(_Input):
    """Read a table's cells as they were typed. Required before changing them. Formulas start with = and are shown as such, not as their result."""
    id: int
    first_row: int = Field(1, ge=1)


class SetCells(_Input):
    """Write a block of table cells. The table grows when the block sticks out. Values are text, numbers or formulas such as =SUM(B2:B9) or =Budget!C4*2. Read the table first."""
    table_id: int
    start: str = Field(pattern=r"^[A-Za-z]{1,2}[1-9]\d{0,3}$", description='Top left cell of the block, such as "B2".')
    rows: Annotated[list[list[str | int | float | None]], Field(min_length=1)] = Field(description='Rows of cells. null leaves a cell as it is, "" empties it.')


_INPUTS: dict[str, type[_Input]] = {
    "overview": Overview, "search": Search, "list_tasks": ListTasks, "add_tasks": AddTasks,
    "update_tasks": UpdateTasks, "delete_tasks": DeleteTasks, "edit_subtasks": EditSubtasks,
    "create_entry": CreateEntry, "change_entry": ChangeEntry, "read_board": ReadBoard,
    "edit_board": EditBoard, "read_table": ReadTable, "set_cells": SetCells, "web_search": WebSearch,
}


def _clean(schema: Any) -> Any:
    """Without pydantic's titles and defaults: an optional field here has the
    default null, which its type does not allow."""
    if isinstance(schema, list):
        return [_clean(s) for s in schema]
    if not isinstance(schema, dict):
        return schema
    return {
        k: _clean(v) for k, v in schema.items()
        if k != "default" and not (k == "title" and isinstance(v, str))
    }


def _tool(name: str, model: type[_Input]) -> dict:
    schema = _clean(model.model_json_schema())
    schema.pop("description")
    return {"name": name, "description": " ".join(model.__doc__.split()), "input_schema": schema}


TOOL_DEFS: list[dict] = [
    *(_tool(name, model) for name, model in _INPUTS.items()),
    *note_tools.TOOL_DEFS,
]


# ── Helpers ─────────────────────────────────────────────────────────────────

_ENTRIES = {
    "folder": (folders.create_folder, FolderCreate, folders.update_folder, FolderUpdate),
    "list": (lists.create_list, ListCreate, lists.update_list, ListUpdate),
    "board": (boards.create_board, BoardCreate, boards.update_board, BoardUpdate),
    "table": (tables.create_table, TableCreate, tables.update_table, TableUpdate),
}
# The colours the board's own menus offer.
_COLORS = {
    "gray": "var(--bg-3)", "blue": "var(--brand-cobalt)", "green": "var(--success)",
    "amber": "var(--warning)", "red": "var(--danger)", "purple": "#7C3AED", "orange": "var(--brand-orange)",
}
_COLOR_NAMES = {v: k for k, v in _COLORS.items()}


def _line(row: dict) -> str:
    return json.dumps({k: v for k, v in row.items() if v not in (None, "", [])}, ensure_ascii=False)


def _some(names: list[str], word: str) -> str:
    return f"“{names[0]}”" if len(names) == 1 else f"{len(names)} {word}s"


def _require(table: str, row_id: int, word: str) -> dict:
    row = get_connection().execute(f"SELECT * FROM {table} WHERE id = ?", (row_id,)).fetchone()
    if row is None:
        raise ToolError(f"No {word} with id {row_id}")
    return dict(row)


def _change(op: str, title: str, open_: dict | None, **undo_data) -> dict:
    return {
        "id": secrets.token_urlsafe(6), "op": op, "title": title, "open": open_,
        "added": 0, "removed": 0, "undone": False, **undo_data,
    }


def _in_lists(tasks: list[dict]) -> tuple[str, dict]:
    """Where the tasks are, and what to open to see them."""
    first = tasks[0]
    where = {t["list_id"] for t in tasks}
    name = _require("lists", first["list_id"], "list")["name"] if len(where) == 1 else f"{len(where)} lists"
    return name, {"kind": "list", "id": first["list_id"], "task_id": first["id"] if len(tasks) == 1 else None}


# ── Reading ─────────────────────────────────────────────────────────────────


async def _overview(a: Overview) -> dict:
    conn = get_connection()
    entries: dict[int | None, list[str]] = {}
    known = conn.execute("SELECT id, name, archived FROM folders ORDER BY sort_order, id").fetchall()
    ids = {f["id"] for f in known}
    count = 0
    for kind, name in (("list", "name"), ("note", "title"), ("board", "name"), ("table", "name")):
        extra = ", (SELECT COUNT(*) FROM items WHERE list_id = t.id AND status = 'open') AS open" if kind == "list" else ""
        for r in conn.execute(
            f"SELECT id, {name} AS name, folder_id, archived{extra} FROM {kind}s t WHERE archived = 0 OR ? ORDER BY name",
            (a.include_archived,),
        ):
            count += 1
            entries.setdefault(r["folder_id"] if r["folder_id"] in ids else None, []).append(
                f"  {kind} [{r['id']}] {r['name']}"
                + (f" ({r['open']} open)" if kind == "list" else "") + (" (archived)" if r["archived"] else "")
            )
    lines = []
    for f in known:
        if f["archived"] and not a.include_archived and f["id"] not in entries:
            continue
        lines += [f"folder [{f['id']}] {f['name']}{' (archived)' if f['archived'] else ''}", *entries.get(f["id"], [])]
    lines += ["(no folder)", *entries.get(None, [])]
    people = conn.execute("SELECT entity_id, name FROM persons WHERE active = 1 ORDER BY name").fetchall()
    tags = conn.execute("SELECT name FROM tags ORDER BY name").fetchall()
    lines += [
        "", f"People: {', '.join(f'''{p['name']} ({p['entity_id']})''' for p in people) or '(none)'}",
        f"Task tags: {', '.join(t['name'] for t in tags) or '(none)'}",
    ]
    text = "\n".join(lines)
    return {"content": text, "summary": f"Looked at the overview ({count} entries)", "detail": text}


async def _search(a: Search) -> dict:
    hits = (await search.search(q=a.query, limit=50, entity_type=a.type))["results"]
    text = "\n".join(
        f"{'task' if h['type'] == 'item' else h['type']} [{h['id']}] {h['title']}"
        + (f" (in list {h['list_id']})" if h["type"] == "item" else "")
        + (f" (on board {h['board_id']})" if h["type"] == "card" else "")
        + (f": {h['snippet']}" if h["snippet"] else "")
        for h in hits
    ) or "No matches."
    return {"content": text, "summary": f"Searched “{a.query}” ({len(hits)} found)", "detail": text}


def _host(url: str) -> str | None:
    """The address's host, or None when it has none or can't be read."""
    try:
        return urlsplit(url).hostname
    except ValueError:
        return None


async def _web_search(a: WebSearch) -> dict:
    url = storage_client.get_ai_config()["searxng_url"]
    if not url:
        raise ToolError("Web search is not set up")
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.get(f"{url}/search", params={"q": a.query, "format": "json"})
        resp.raise_for_status()
        answer = resp.json()
        found = answer["results"]
    except httpx.HTTPStatusError as exc:
        # SearXNG answers 403 when its settings don't allow the json format.
        raise ToolError(f"The search server answered with an error ({exc.response.status_code})") from exc
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise ToolError("The search server can't be reached or gave no usable answer") from exc
    # Some engines give addresses without a host, such as "http:///url?q=…", or a
    # malformed one such as "http://[broken/page".
    hits = [r for r in found if r.get("url") and _host(r["url"])][:_MAX_WEB_RESULTS]
    if not hits and answer.get("unresponsive_engines"):
        # Engines block a server that asks too much, and more searches prolong it.
        raise ToolError("The search engines refuse to answer right now, so this says nothing about what exists. Don't search again; tell the user to try later")
    text = "\n\n".join(
        f"{r.get('title') or ''}\n{r['url']}\n{r.get('content') or ''}".strip() for r in hits
    ) or "No results."
    return {"content": text, "summary": f"Searched the web for “{a.query}” ({len(hits)} found)", "detail": text}


async def _list_tasks(a: ListTasks) -> dict:
    where = _require("lists", a.list_id, "list")["name"] if a.list_id is not None else "all lists"
    found = await items.list_items(
        list_id=a.list_id, assigned_to=a.assigned_to, tag=a.tag, completed_since=None,
        status=None if a.status == "all" or a.ids else a.status,
    )
    if a.ids:
        found = [t for t in found if t["id"] in a.ids]
    elif a.list_id is None:
        live = {r["id"] for r in await lists.list_lists()}
        found = [t for t in found if t["list_id"] in live]
    if a.due_until:
        found = [t for t in found if t["due_at"] and t["due_at"][:10] <= a.due_until.isoformat()]
    lines = []
    for t in found[:_MAX_TASKS]:
        shown = ("id", "list_id", "title", "notes", "status", "assigned_to", "due_at", "estimate_min", "estimate_max", "tags")
        lines.append(_line({
            **{k: t[k] for k in shown},
            "priority": t["priority"] or None,
            "subtasks": [{k: s[k] for k in ("id", "title", "status")} for s in await subtasks.list_subtasks(t["id"])],
        }))
    if len(found) > _MAX_TASKS:
        lines.append(f"… {len(found) - _MAX_TASKS} more tasks. Narrow it down to see them.")
    text = "\n".join(lines) or "No tasks."
    return {"content": text, "summary": f"Read {len(found)} task{'' if len(found) == 1 else 's'} in {where}", "detail": text}


async def _read_board(a: ReadBoard) -> dict:
    board = await boards.get_board(a.id)
    lines = [f"Board: {board['board']['name']}", "Cards:"]
    for n in board["nodes"]:
        ref = n["ref_summary"] or {}
        lines.append(_line({
            "id": n["id"], "kind": n["kind"], "title": n["title"], "body": n["body"], "ref_id": n["ref_id"],
            "shows": ref.get("name") or ref.get("title"),
            **{k: round(n[k]) for k in ("x", "y", "width", "height")},
            "color": _COLOR_NAMES.get(n["color"], n["color"]), "group": n["parent_group_id"],
            "locked": bool(n["locked"]) or None,
        }))
    lines.append("Links:")
    lines += [_line({"id": e["id"], "source": e["source_node_id"], "target": e["target_node_id"], "label": e["label"]}) for e in board["edges"]]
    return {"content": "\n".join(lines), "summary": f"Read board {board['board']['name']}"}


def _col(index: int) -> str:
    return chr(65 + index) if index < 26 else chr(64 + index // 26) + chr(65 + index % 26)


async def _read_table(a: ReadTable, seen: dict) -> dict:
    table = await tables.get_table(a.id)
    rows = table["cells"]
    used = max((i for i, r in enumerate(rows, 1) if any(r)), default=0)
    lines = [
        f"Table: {table['name']}, {len(rows)} rows, columns A to {_col(len(table['col_widths']) - 1)}. Rows below {used} are empty."
    ]
    last = min(used, a.first_row + _MAX_TABLE_ROWS - 1)
    for i in range(a.first_row, last + 1):
        cells = {f"{_col(c)}{i}": v for c, v in enumerate(rows[i - 1]) if v}
        if cells:
            lines.append(json.dumps(cells, ensure_ascii=False))
    if last < used:
        lines.append(f"… continue with first_row {last + 1}")
    seen[f"table:{a.id}"] = table["rev"]
    return {"content": "\n".join(lines), "summary": f"Read table {table['name']}"}


# ── Changing ────────────────────────────────────────────────────────────────
# Each of these answers (what the AI reads, op, title, what to open).


async def _set_tags(task_id: int, add: list[str], remove: list[str] = ()) -> None:
    for tag in add:
        await items.attach_tag(task_id, tag.lstrip("#"))
    for tag in remove:
        await items.detach_tag(task_id, tag.lstrip("#"))


async def _add_tasks(a: AddTasks) -> tuple:
    made = []
    for t in a.tasks:
        fields = t.model_dump(exclude={"tags", "subtasks"})
        task = await items.create_item(ItemCreate(list_id=a.list_id, **fields))
        await _set_tags(task["id"], t.tags)
        for title in t.subtasks:
            await subtasks.create_subtask(SubtaskCreate(item_id=task["id"], title=title))
        made.append(task)
    name, open_ = _in_lists(made)
    text = "\n".join(f"Added [{t['id']}] {t['title']}" for t in made)
    return text, "create", f"{_some([t['title'] for t in made], 'task')} in {name}", open_


async def _update_tasks(a: UpdateTasks) -> tuple:
    done = []
    moved = False
    for t in a.tasks:
        before = _require("items", t.id, "task")
        fields = t.model_dump(exclude_unset=True, exclude={"id", "add_tags", "remove_tags"})
        if not fields and not t.add_tags and not t.remove_tags:
            raise ToolError(f"Nothing to change in task {t.id}")
        after = await items.update_item(t.id, ItemUpdate(**fields))
        await _set_tags(t.id, t.add_tags, t.remove_tags)
        moved = moved or after["list_id"] != before["list_id"]
        done.append(after)
    name, open_ = _in_lists(done)
    return f"Changed {len(done)} tasks", "move" if moved else "edit", f"{_some([t['title'] for t in done], 'task')} in {name}", open_


async def _delete_tasks(a: DeleteTasks) -> tuple:
    gone = [_require("items", i, "task") for i in a.ids]
    name, open_ = _in_lists(gone)
    for t in gone:
        await items.delete_item(t["id"])
    return f"Deleted {len(gone)} tasks", "delete", f"{_some([t['title'] for t in gone], 'task')} in {name}", {**open_, "task_id": None}


async def _edit_subtasks(a: EditSubtasks) -> tuple:
    task = _require("items", a.task_id, "task")
    for sub_id in [*(s.id for s in a.update), *a.delete]:
        if _require("subtasks", sub_id, "subtask")["item_id"] != a.task_id:
            raise ToolError(f"Subtask {sub_id} belongs to another task")
    made = [await subtasks.create_subtask(SubtaskCreate(item_id=a.task_id, title=t)) for t in a.add]
    for s in a.update:
        await subtasks.update_subtask(s.id, SubtaskUpdate(**s.model_dump(exclude_unset=True, exclude={"id"})))
    for sub_id in a.delete:
        await subtasks.delete_subtask(sub_id)
    text = "\n".join([*(f"Added [{s['id']}] {s['title']}" for s in made), "Saved"])
    return text, "edit", f"Subtasks of “{task['title']}”", _in_lists([task])[1]


def _folder(kind: str, name: str) -> dict:
    if kind != "folder":
        return {"folder_id": note_tools._folder_id(name)}
    if name.strip():
        raise ToolError("Folders can't be put in folders")
    return {}


async def _create_entry(a: CreateEntry) -> tuple:
    create, create_model, update, update_model = _ENTRIES[a.kind]
    row = await create(create_model(name=a.name, **_folder(a.kind, a.folder)))
    if a.icon:
        await update(row["id"], update_model(icon=a.icon))
    return f"Created {a.kind} [{row['id']}]", "create", f"{a.kind.capitalize()} “{a.name}”", _open_entry(a.kind, row["id"])


async def _change_entry(a: ChangeEntry) -> tuple:
    row = _require(f"{a.kind}s", a.id, a.kind)
    fields = a.model_dump(exclude_unset=True, exclude={"kind", "id", "folder"})
    if "folder" in a.model_fields_set:
        fields |= _folder(a.kind, a.folder)
    if not fields:
        raise ToolError("Nothing to change")
    _, _, update, update_model = _ENTRIES[a.kind]
    await update(a.id, update_model(**fields))
    op = "delete" if fields.get("archived") else "move" if "folder_id" in fields else "edit"
    return f"Changed {a.kind} {a.id}", op, f"{a.kind.capitalize()} “{fields.get('name', row['name'])}”", _open_entry(a.kind, a.id)


def _open_entry(kind: str, entry_id: int) -> dict | None:
    return None if kind == "folder" else {"kind": kind, "id": entry_id}


async def _edit_board(a: EditBoard) -> tuple:
    board = _require("boards", a.board_id, "board")
    if not (a.add or a.update or a.delete or a.add_links or a.delete_links):
        raise ToolError("Nothing to change")
    conn = get_connection()
    keys: dict[str, int] = {}

    def node_id(ref: int | str | None) -> int | None:
        if isinstance(ref, str):
            if ref not in keys:
                raise ToolError(f"No card with key {ref!r} was added before this")
            return keys[ref]
        return ref

    lines = []
    for n in sorted(a.add, key=lambda n: n.kind != "group"):  # cards refer to their group
        node = await boards.create_node(a.board_id, BoardNodeCreate(
            **n.model_dump(exclude={"key", "group", "color"}),
            color=_COLORS[n.color] if n.color else "", parent_group_id=node_id(n.group),
        ))
        if n.title:
            keys.setdefault(n.title, node["id"])  # models tend to use the title
        if n.key:
            keys[n.key] = node["id"]
        lines.append(f"Added [{node['id']}] {n.key or n.title or n.kind}")

    for p in a.update:
        node = dict(boards._require_node(conn, a.board_id, p.id))
        fields = p.model_dump(exclude_unset=True, exclude={"id", "group"})
        if node["locked"] and fields.get("locked") is not False and {"x", "y", "width", "height"} & set(fields):
            raise ToolError(f"Card {p.id} is locked. Leave it where it is unless the user wants it unlocked")
        if fields.get("color"):
            fields["color"] = _COLORS[fields["color"]]
        if "height" in fields:
            fields["auto_height"] = False  # as when it is resized by hand
        if "group" in p.model_fields_set:
            fields["parent_group_id"] = node_id(p.group)
        if node["kind"] == "group" and {"x", "y"} & set(fields):
            await boards.translate_group(a.board_id, p.id, BoardNodeTranslate(
                dx=fields.pop("x", node["x"]) - node["x"], dy=fields.pop("y", node["y"]) - node["y"],
            ))
        await boards.update_node(a.board_id, p.id, BoardNodeUpdate(**fields))

    for link_id in a.delete_links:
        if not conn.execute("SELECT 1 FROM board_edges WHERE id = ? AND board_id = ?", (link_id, a.board_id)).fetchone():
            raise ToolError(f"No link with id {link_id} on this board")
        await boards.delete_edge(a.board_id, link_id)
    for card_id in a.delete:
        if boards._require_node(conn, a.board_id, card_id)["locked"]:
            raise ToolError(f"Card {card_id} is locked. Leave it unless the user wants it unlocked")
        await boards.delete_node(a.board_id, card_id)
    for link in a.add_links:
        edge = await boards.create_edge(a.board_id, BoardEdgeCreate(
            source_node_id=node_id(link.source), target_node_id=node_id(link.target), label=link.label,
        ))
        lines.append(f"Linked [{edge['id']}] {link.source} to {link.target}")
    return "\n".join([*lines, "Saved"]), "edit", f"Board “{board['name']}”", {"kind": "board", "id": a.board_id}


async def _set_cells(a: SetCells, seen: dict) -> dict:
    table = await tables.get_table(a.table_id)
    known = seen.get(f"table:{a.table_id}")
    if known is None:
        raise ToolError("You have not read this table yet. Read it before changing it.")
    if known != table["rev"]:
        raise ToolError("The table has changed since you last read it. Read it again before changing it.")
    letters, digits = re.fullmatch(r"([A-Z]+)(\d+)", a.start.upper()).groups()
    left = ord(letters[-1]) - 65 + (26 * (ord(letters[0]) - 64) if len(letters) == 2 else 0)
    top = int(digits) - 1
    height = max(len(table["cells"]), top + len(a.rows))
    width = max(len(table["col_widths"]), left + max(len(r) for r in a.rows))
    if height > TABLE_MAX_ROWS or width > TABLE_MAX_COLS:
        raise ToolError(f"A table has at most {TABLE_MAX_ROWS} rows and {TABLE_MAX_COLS} columns")

    cells = [r + [""] * (width - len(r)) for r in table["cells"]]
    cells += [[""] * width for _ in range(height - len(cells))]
    diff = []
    for r, row in enumerate(a.rows, top):
        for c, value in enumerate(row, left):
            value = cells[r][c] if value is None else str(value)
            if value != cells[r][c]:
                diff.append(f"{_col(c)}{r + 1}: {cells[r][c] or '(empty)'} → {value or '(empty)'}")
                cells[r][c] = value
    if not diff:
        raise ToolError("These cells already have these values")
    widths = table["col_widths"] + [_COL_WIDTH] * (width - len(table["col_widths"]))
    saved = await tables.save_table_data(a.table_id, TableData(rev=table["rev"], cells=cells, col_widths=widths))
    seen[f"table:{a.table_id}"] = saved["rev"]
    what = f"{len(diff)} cell{'' if len(diff) == 1 else 's'}"
    return {
        "content": f"Changed {what}",
        "summary": f"Changed {what} in {table['name']}",
        "detail": "\n".join(diff[:200] + ([f"… {len(diff) - 200} more"] if len(diff) > 200 else [])),
        "change": _change(
            "edit", f"Table “{table['name']}”: {what}", {"kind": "table", "id": a.table_id}, table_id=a.table_id,
            before={k: table[k] for k in ("cells", "col_widths")}, after={"cells": cells, "col_widths": widths},
        ),
    }


_READ = {"overview": _overview, "search": _search, "list_tasks": _list_tasks, "read_board": _read_board, "web_search": _web_search}
_TABLE = {"read_table": _read_table, "set_cells": _set_cells}
_CHANGE = {
    "add_tasks": _add_tasks, "update_tasks": _update_tasks, "delete_tasks": _delete_tasks,
    "edit_subtasks": _edit_subtasks, "create_entry": _create_entry, "change_entry": _change_entry,
    "edit_board": _edit_board,
}
_DONE = {"create": "Added", "edit": "Changed", "move": "Moved", "delete": "Removed"}


async def _recorded(name: str, args: _Input) -> dict:
    """Run a changing tool as one undo step: all of it, or nothing."""
    conn = get_connection()
    step = secrets.token_urlsafe(16)
    token = undo_log.current.set(step)
    try:
        content, op, title, open_ = await _CHANGE[name](args)
    except Exception:
        conn.rollback()
        if undo_log.recorded(conn, step):
            await undo_router.undo_step(step)
        raise
    finally:
        undo_log.current.reset(token)
    out = {"content": content, "summary": f"{_DONE[op]} {title[0].lower() + title[1:]}"}
    if undo_log.recorded(conn, step):  # not when everything already was as asked
        out["change"] = _change(op, title, open_, step=step)
        if undo_log.prune(conn):
            boards.sweep_media(conn)
    return out


def _problem(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "Invalid input: " + "; ".join(
            f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:5]
        )
    return str(exc.detail) if isinstance(exc, HTTPException) else str(exc)


async def run_tool(name: str, args: Any, seen: dict) -> dict:
    """Run one tool. ``seen`` holds what the AI last saw of notes and tables."""
    model = _INPUTS.get(name)
    if model is None:
        return await note_tools.run_tool(name, args, seen)
    try:
        a = model.model_validate(args)
        if name in _READ:
            out = await _READ[name](a)
        elif name in _TABLE:
            out = await _TABLE[name](a, seen)
        else:
            out = await _recorded(name, a)
        return {"is_error": False, **out}
    except (ToolError, HTTPException, ValidationError, sqlite3.Error, OverflowError) as exc:
        message = _problem(exc)
        return {"is_error": True, "content": message, "summary": f"{name}: {message}"}


# ── Undo ────────────────────────────────────────────────────────────────────


async def _undo_cells(change: dict, force: bool) -> tuple[str, str | None]:
    table = await tables.get_table(change["table_id"])
    if not force and any(table[k] != v for k, v in change["after"].items()):
        return "conflict", "The table was changed later. Undoing now also drops those later changes"
    await tables.save_table_data(
        change["table_id"], TableData(rev=table["rev"], formats=table["formats"], **change["before"]),
    )
    return "undone", None


async def undo(changes: list[dict], *, only: str | None, force: bool) -> list[dict]:
    """Undo ``changes`` (or just the one with id ``only``), newest first.

    One that was changed since is reported as a conflict and left alone unless
    ``force`` is set. One that cannot be undone is reported as failed and does
    not stop the others. Undone changes are marked in place.
    """
    results = []
    for c in reversed(changes):
        if c["undone"] or (only and c["id"] != only):
            continue
        try:
            if "step" in c:
                await undo_router.undo_step(c["step"])
                status, message = "undone", None
            elif "table_id" in c:
                status, message = await _undo_cells(c, force)
            else:
                status, message = await note_tools.undo_change(c, force)
        except Exception as exc:
            get_connection().rollback()
            logger.warning("Could not undo change %s: %s", c["id"], exc)
            status, message = "failed", f"Could not undo this change: {_problem(exc)}"
        c["undone"] = status == "undone"
        results.append({"id": c["id"], "status": status, **({"message": message} if message else {})})
    return results
