"""HA-lists — Notes CRUD + wikilink-powered backlinks."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Iterator
from datetime import date as date_cls, datetime

from fastapi import APIRouter, HTTPException

import undo
from database import get_connection
from models import BacklinkEntry, Note, NoteCreate, NoteUpdate
from routers._crud import apply_update, coerce_bool_cols
from routers._duplicate import duplicate_note as _duplicate_note
from routers._wikilinks import extract_wikilinks, is_linkable, mask_code, rename_links

router = APIRouter(prefix="/api/notes", tags=["notes"])


# ── Helpers ────────────────────────────────────────────────────────────────


def _row_to_note(row: sqlite3.Row) -> dict:
    return coerce_bool_cols(
        {k: row[k] for k in row.keys()},
        "pinned", "archived", "ai_generated",
    )


def _sync_links(conn: sqlite3.Connection, note_id: int, body: str) -> None:
    """Replace ``note_links`` rows for ``note_id`` with links parsed from ``body``.

    The caller owns the surrounding transaction — this helper never commits.
    """
    conn.execute("DELETE FROM note_links WHERE source_note_id = ?", (note_id,))
    seen: set[tuple[str, str]] = set()
    for target, kind in extract_wikilinks(body):
        key = (target.lower(), kind)
        if key in seen:
            continue
        seen.add(key)
        conn.execute(
            "INSERT OR IGNORE INTO note_links (source_note_id, target_title, link_type) "
            "VALUES (?, ?, ?)",
            (note_id, target, kind),
        )


def _link_names(conn: sqlite3.Connection, note_id: int) -> list[str]:
    """The names a link can reach this note by: its title, and its aliases
    except those another active note has as its title (the title wins)."""
    return [r[0] for r in conn.execute(
        """SELECT title FROM notes WHERE id = :id
           UNION
           SELECT alias FROM note_aliases a WHERE note_id = :id AND NOT EXISTS (
               SELECT 1 FROM notes n WHERE ulower(n.title) = ulower(a.alias)
                                  AND n.id != :id AND n.archived = 0)""",
        {"id": note_id},
    )]


def _resolve(conn: sqlite3.Connection, name: str) -> sqlite3.Row | None:
    """The note ``[[name]]`` opens: active before archived, then title before alias."""
    return conn.execute(
        """SELECT id, title, icon, COALESCE(archived, 0) AS archived, 0 AS by_alias
             FROM notes WHERE ulower(title) = ulower(:name)
           UNION ALL
           SELECT n.id, n.title, n.icon, COALESCE(n.archived, 0), 1
             FROM note_aliases a JOIN notes n ON n.id = a.note_id
            WHERE ulower(a.alias) = ulower(:name)
            ORDER BY archived, by_alias, id LIMIT 1""",
        {"name": name},
    ).fetchone()


def _snippet_for(body: str, target: str, max_len: int = 120) -> str:
    """Return up to ``max_len`` chars of ``body`` around the first link to ``target``."""
    body = body or ""
    if not body:
        return ""
    lowered = body.lower()
    needle_variants = [f"![[{target.lower()}", f"[[{target.lower()}"]
    idx = -1
    for needle in needle_variants:
        pos = lowered.find(needle)
        if pos != -1 and (idx == -1 or pos < idx):
            idx = pos
    if idx == -1:
        return body[:max_len].strip()
    start = max(0, idx - max_len // 2)
    end = min(len(body), start + max_len)
    start = max(0, end - max_len)
    return body[start:end].strip()


# ── Endpoints ──────────────────────────────────────────────────────────────


@router.get("/", response_model=list[Note])
async def list_notes(
    folder_id: int | None = None,
    archived: bool = False,
    pinned: bool | None = None,
    search: str | None = None,
):
    """List notes. ``archived=False`` hides archived rows (default)."""
    conn = get_connection()
    clauses: list[str] = []
    params: list = []
    if folder_id is not None:
        clauses.append("folder_id = ?")
        params.append(folder_id)
    if not archived:
        clauses.append("archived = 0")
    if pinned is not None:
        clauses.append("pinned = ?")
        params.append(1 if pinned else 0)
    if search:
        clauses.append("(title LIKE ? OR body LIKE ?)")
        like = f"%{search}%"
        params.extend([like, like])
    sql = "SELECT * FROM notes"
    if clauses:
        sql += " WHERE " + " AND ".join(clauses)
    sql += " ORDER BY pinned DESC, sort_order, updated_at DESC"
    rows = conn.execute(sql, params).fetchall()
    return [_row_to_note(r) for r in rows]


@router.get("/daily/calendar")
async def daily_calendar(year: int, month: int):
    """Return ``[YYYY-MM-DD]`` for every daily note within the given month.

    Title pattern is the same ``YYYY-MM-DD`` used by the daily-note endpoint.
    Useful for rendering a month-grid where each cell knows whether a note
    exists for that day.
    """
    if not (1 <= month <= 12) or not (1970 <= year <= 2999):
        raise HTTPException(400, "year/month out of range")
    conn = get_connection()
    prefix = f"{year:04d}-{month:02d}-"
    rows = conn.execute(
        "SELECT title FROM notes WHERE archived = 0 AND title LIKE ? || '%'",
        (prefix,),
    ).fetchall()
    out: list[str] = []
    for r in rows:
        t = r["title"] or ""
        try:
            date_cls.fromisoformat(t)
            out.append(t)
        except ValueError:
            continue
    return sorted(set(out))


@router.post("/daily", response_model=Note)
async def get_or_create_daily_note(date: str | None = None, folder_id: int | None = None):
    """Return today's daily note (or one for a given ISO date), creating it if missing.

    Title format is ``YYYY-MM-DD``. Matching is case-insensitive on the title so
    that an already-existing note for that day is reused. Body is empty on first
    create; clients are free to seed it via a follow-up PATCH.
    """
    if date is None:
        iso = datetime.now().strftime("%Y-%m-%d")
    else:
        try:
            iso = date_cls.fromisoformat(date).isoformat()
        except ValueError as exc:
            raise HTTPException(400, f"date must be YYYY-MM-DD: {exc}")

    conn = get_connection()
    row = conn.execute(
        "SELECT id, archived FROM notes WHERE ulower(title) = ulower(?)"
        " ORDER BY COALESCE(archived, 0), id LIMIT 1",
        (iso,),
    ).fetchone()
    if row:
        if row["archived"]:  # hidden everywhere: opening the day brings it back
            apply_update(conn, "notes", row["id"], {"archived": 0})
        return await get_note(row["id"])

    if folder_id is not None and not conn.execute(
        "SELECT 1 FROM folders WHERE id = ?", (folder_id,)
    ).fetchone():
        raise HTTPException(400, "folder_id does not exist")

    cursor = conn.execute(
        """INSERT INTO notes (folder_id, title, body, icon, color, pinned, sort_order)
           VALUES (?, ?, '', '📅', '', 0, 0)""",
        (folder_id, iso),
    )
    note_id = cursor.lastrowid
    conn.commit()
    return await get_note(note_id)


# Letters of any language, digits, _, - and /, but not only digits ("issue #12").
_TAG = r"(?!\d+(?![\w/-]))[^\W_][\w/-]*"
_INLINE_TAG_RE = re.compile(rf"(?<![\w/])#({_TAG})")
# Where a # is part of an address: [text](target), [[target and URLs.
_ADDRESS_RE = re.compile(
    r"\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\[\[[^\]|\n]*|\b\w+://\S+"
)
_FRONTMATTER_RE = re.compile(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?")


def _tag_spans(body: str) -> Iterator[tuple[int, int]]:
    """Where each tag's name stands in ``body``, in order.

    Finds inline ``#tags`` outside code and link addresses, and the values of
    the ``tags:`` frontmatter field (comma-separated, flow list or block list).
    """
    start = 0
    front = _FRONTMATTER_RE.match(body)
    if front:
        start = front.end()
        pos = front.start(1)
        in_list = False
        for line in front[1].splitlines(keepends=True):
            line_at, pos = pos, pos + len(line)
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            key = re.match(r"\s*tags?:", line)
            item = re.match(r"\s*-+", line) if in_list else None
            if not (key or item):
                in_list = False
                continue
            at = (key or item).end()
            value = re.split(r"\s#\s", line[at:], maxsplit=1)[0]  # drop a comment
            if key:
                in_list = not value.strip()
            for m in re.finditer(r"[^,\[\]]+", value):
                name = m[0].strip(" \t\r\n'\"").lstrip("#")
                if name:
                    i = line_at + at + m.start() + m[0].index(name)
                    yield i, i + len(name)
    text = _ADDRESS_RE.sub(lambda m: "\n" * len(m[0]), mask_code(body[start:]))
    for m in _INLINE_TAG_RE.finditer(text):
        yield start + m.start(1), start + m.end(1)


def _extract_tags_from_body(body: str) -> set[str]:
    return {body[i:j] for i, j in _tag_spans(body)}


@router.post("/tags/rename")
async def rename_tag(body: dict):
    """Bulk-rename ``#old`` → ``#new`` across every non-archived note body.

    Renames exactly what ``GET /tags`` lists. Returns ``{"updated": N}`` —
    number of notes touched.
    """
    old = str(body.get("old", "")).strip().lstrip("#")
    new = str(body.get("new", "")).strip().lstrip("#")
    if not old or not new:
        raise HTTPException(400, "old and new must be non-empty")
    if old == new:
        return {"updated": 0}
    if not re.fullmatch(_TAG, new):
        raise HTTPException(
            400, "new tag may only contain letters, digits, _, -, / and can't be just a number"
        )
    conn = get_connection()
    updated = 0
    for r in conn.execute(
        "SELECT id, body FROM notes WHERE archived = 0 AND body LIKE ?",
        (f"%{old}%",),
    ).fetchall():
        original = new_body = r["body"] or ""
        for i, j in reversed(list(_tag_spans(original))):
            if original[i:j] == old:
                new_body = new_body[:i] + new + new_body[j:]
        if new_body != original:
            conn.execute(
                "UPDATE notes SET body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (new_body, r["id"]),
            )
            _sync_links(conn, r["id"], new_body)
            updated += 1
    conn.commit()
    return {"updated": updated}


@router.get("/tags")
async def get_note_tags():
    """Aggregate Obsidian-style tags from all non-archived note bodies.

    Returns a list of ``{"tag": ..., "count": N, "note_ids": [...]}`` sorted
    by count descending, then tag ascending.
    """
    conn = get_connection()
    rows = conn.execute(
        "SELECT id, body FROM notes WHERE archived = 0"
    ).fetchall()
    buckets: dict[str, list[int]] = {}
    for r in rows:
        for tag in _extract_tags_from_body(r["body"] or ""):
            buckets.setdefault(tag, []).append(r["id"])
    out = [
        {"tag": t, "count": len(ids), "note_ids": ids}
        for t, ids in buckets.items()
    ]
    out.sort(key=lambda x: (-x["count"], x["tag"].lower()))
    return out


@router.post("/query")
async def query_notes(body: dict):
    """Minimal Dataview-style query over notes.

    Body keys:
    - ``tag``: filter to notes whose body contains this tag (inline or
      frontmatter), case-insensitive on tag name
    - ``folder_id``: filter to notes inside this folder (use ``null`` for
      Unfiled)
    - ``limit``: cap results (default 50, max 200)
    - ``sort``: ``title`` (default), ``updated``, ``created``

    Returns ``[{id, title, icon, folder_id, updated_at}]``.
    """
    conn = get_connection()
    tag = (body.get("tag") or "").strip().lstrip("#").lower() or None
    folder_id = body.get("folder_id", "__missing__")
    limit = min(200, max(1, int(body.get("limit") or 50)))
    sort = (body.get("sort") or "title").lower()
    order_clause = {
        "title": "title COLLATE NOCASE ASC",
        "updated": "updated_at DESC",
        "created": "created_at DESC",
    }.get(sort, "title COLLATE NOCASE ASC")

    clauses = ["archived = 0"]
    params: list = []
    if folder_id == "__missing__":
        pass
    elif folder_id is None:
        clauses.append("folder_id IS NULL")
    else:
        clauses.append("folder_id = ?")
        params.append(int(folder_id))

    sql = "SELECT id, title, icon, folder_id, updated_at, body FROM notes"
    if clauses:
        sql += " WHERE " + " AND ".join(clauses)
    sql += f" ORDER BY {order_clause} LIMIT ?"
    params.append(-1 if tag else limit)  # tags are only known after reading the body

    out = []
    for r in conn.execute(sql, params):
        if tag is not None:
            tags = {t.lower() for t in _extract_tags_from_body(r["body"] or "")}
            if tag not in tags:
                continue
        out.append({
            "id": r["id"],
            "title": r["title"],
            "icon": r["icon"] or "📄",
            "folder_id": r["folder_id"],
            "updated_at": r["updated_at"],
        })
        if len(out) >= limit:
            break
    return out


@router.get("/vault_stats")
async def get_vault_stats():
    """Aggregate counts across the whole notes vault.

    Returns total notes, archived count, total words and characters
    across non-archived bodies, distinct tags, total wikilinks, and
    total aliases — handy for an Obsidian-style Stats panel.
    """
    conn = get_connection()
    total = conn.execute("SELECT COUNT(*) AS c FROM notes").fetchone()["c"]
    archived = conn.execute(
        "SELECT COUNT(*) AS c FROM notes WHERE archived = 1"
    ).fetchone()["c"]
    words = 0
    chars = 0
    tag_set: set[str] = set()
    for r in conn.execute("SELECT body FROM notes WHERE archived = 0").fetchall():
        body = r["body"] or ""
        chars += len(body)
        # Strip code for a slightly fairer word count
        stripped = mask_code(body)
        words += sum(1 for _ in re.finditer(r"\S+", stripped))
        for t in _extract_tags_from_body(body):
            tag_set.add(t)
    links = conn.execute("SELECT COUNT(*) AS c FROM note_links").fetchone()["c"]
    aliases = conn.execute("SELECT COUNT(*) AS c FROM note_aliases").fetchone()["c"]
    folders = conn.execute("SELECT COUNT(*) AS c FROM folders WHERE archived = 0").fetchone()["c"]
    boards = conn.execute("SELECT COUNT(*) AS c FROM boards WHERE archived = 0").fetchone()["c"]
    lists_n = conn.execute("SELECT COUNT(*) AS c FROM lists WHERE archived = 0").fetchone()["c"]
    return {
        "notes_total": total,
        "notes_archived": archived,
        "notes_active": total - archived,
        "folders": folders,
        "boards": boards,
        "lists": lists_n,
        "words": words,
        "characters": chars,
        "tags": len(tag_set),
        "wikilinks": links,
        "aliases": aliases,
    }


@router.get("/graph")
async def get_note_graph():
    """Return the full note-link graph for visualization.

    Nodes are non-archived notes; edges are wikilink/embed references that
    resolve (case-insensitively, by title or alias) to another note.
    Self-loops and dangling links to unknown titles are dropped, so the
    payload is renderable as-is by a force-directed graph.
    """
    conn = get_connection()
    note_rows = conn.execute(
        "SELECT id, title, icon FROM notes WHERE archived = 0 ORDER BY id ASC"
    ).fetchall()
    by_title: dict[str, int] = {}
    nodes: list[dict] = []
    for r in note_rows:
        nid = r["id"]
        title = r["title"] or ""
        nodes.append({"id": nid, "title": title, "icon": r["icon"] or "📄"})
        by_title.setdefault(title.lower(), nid)

    for arow in conn.execute("SELECT note_id, alias FROM note_aliases").fetchall():
        by_title.setdefault((arow["alias"] or "").lower(), arow["note_id"])

    edges: list[dict] = []
    seen: set[tuple[int, int, str]] = set()
    for row in conn.execute(
        "SELECT source_note_id, target_title, link_type FROM note_links"
    ).fetchall():
        src = row["source_note_id"]
        target = (row["target_title"] or "").lower()
        tgt = by_title.get(target)
        if tgt is None or tgt == src:
            continue
        key = (src, tgt, row["link_type"])
        if key in seen:
            continue
        seen.add(key)
        edges.append({"source": src, "target": tgt, "link_type": row["link_type"]})

    return {"nodes": nodes, "edges": edges}


@router.get("/resolve")
async def resolve_note(title: str):
    """Case-insensitive title-or-alias lookup; returns ``{"note_id": …}`` or 404.

    Falls back to ``note_aliases`` if no active title matches, so wikilinks like
    ``[[Alt Name]]`` jump to the canonical note when registered as an alias.
    """
    conn = get_connection()
    row = _resolve(conn, title)
    if not row:
        raise HTTPException(404, "Note not found")
    return {"note_id": row["id"]}


@router.get("/{note_id}/aliases", response_model=list[str])
async def list_aliases(note_id: int):
    conn = get_connection()
    if not conn.execute("SELECT 1 FROM notes WHERE id = ?", (note_id,)).fetchone():
        raise HTTPException(404, "Note not found")
    rows = conn.execute(
        "SELECT alias FROM note_aliases WHERE note_id = ? ORDER BY alias",
        (note_id,),
    ).fetchall()
    return [r["alias"] for r in rows]


@router.post("/{note_id}/aliases", response_model=list[str], status_code=201)
async def add_alias(note_id: int, body: dict):
    alias = str(body.get("alias", "")).strip()
    if not alias:
        raise HTTPException(400, "alias must be non-empty")
    conn = get_connection()
    if not conn.execute("SELECT 1 FROM notes WHERE id = ?", (note_id,)).fetchone():
        raise HTTPException(404, "Note not found")
    existing = conn.execute(
        "SELECT id FROM notes WHERE ulower(title) = ulower(?) AND id != ?",
        (alias, note_id),
    ).fetchone()
    if existing:
        raise HTTPException(409, "alias conflicts with an existing note title")
    conn.execute(
        "INSERT OR IGNORE INTO note_aliases (note_id, alias) VALUES (?, ?)",
        (note_id, alias),
    )
    conn.commit()
    return await list_aliases(note_id)


@router.get("/{note_id}/outgoing")
async def get_outgoing_links(note_id: int):
    """List wikilinks/embeds **from** this note.

    Each entry resolves ``target_title`` to a note id via title-or-alias
    lookup; unresolved targets are returned with ``note_id: None`` so the
    UI can offer to create the missing note.
    """
    conn = get_connection()
    if not conn.execute("SELECT 1 FROM notes WHERE id = ?", (note_id,)).fetchone():
        raise HTTPException(404, "Note not found")
    rows = conn.execute(
        "SELECT target_title, link_type FROM note_links WHERE source_note_id = ?"
        " ORDER BY link_type, target_title",
        (note_id,),
    ).fetchall()
    out = []
    for r in rows:
        title = r["target_title"]
        match = _resolve(conn, title)
        out.append({
            "target_title": title,
            "link_type": r["link_type"],
            "note_id": match["id"] if match else None,
            "resolved_title": match["title"] if match else None,
            "resolved_icon": match["icon"] if match else None,
        })
    return out


@router.get("/{note_id}/unlinked_mentions", response_model=list[BacklinkEntry])
async def get_unlinked_mentions(note_id: int):
    """Notes whose body contains this note's title (or any alias) literally
    but does **not** also wikilink or embed it.

    Mirrors Obsidian's "Unlinked mentions" section under backlinks. Matching
    is case-insensitive on whole-word boundaries against the title/alias
    string; existing wikilinks are excluded so the user only sees text that
    *could* be linked.
    """
    conn = get_connection()
    titles = _link_names(conn, note_id)
    if not titles:
        raise HTTPException(404, "Note not found")

    names = {t.lower() for t in titles}
    linked = {
        row["source_note_id"]
        for row in conn.execute(
            "SELECT source_note_id, target_title FROM note_links"
        ).fetchall()
        if row["target_title"].lower() in names
    }

    out: list[BacklinkEntry] = []
    seen_source: set[int] = set()
    for row in conn.execute(
        "SELECT id, title, body FROM notes WHERE id != ? AND archived = 0",
        (note_id,),
    ).fetchall():
        if row["id"] in seen_source or row["id"] in linked:
            continue
        body = row["body"] or ""
        lowered = body.lower()
        # Filter out matches that fall inside a wikilink/embed bracketed range.
        bracket_ranges: list[tuple[int, int]] = []
        for m in re.finditer(r"!?\[\[([^\]]+)\]\]", body):
            bracket_ranges.append((m.start(), m.end()))
        def _in_bracket(idx: int) -> bool:
            return any(s <= idx < e for s, e in bracket_ranges)
        for t in titles:
            if not t:
                continue
            pat = re.compile(rf"\b{re.escape(t)}\b", re.IGNORECASE)
            hits = [m for m in pat.finditer(body) if not _in_bracket(m.start())]
            if not hits:
                continue
            idx = hits[0].start()
            start = max(0, idx - 60)
            end = min(len(body), idx + 60)
            snippet = body[start:end].strip()
            out.append(BacklinkEntry(
                note_id=row["id"],
                title=row["title"],
                snippet=snippet,
                link_type="unlinked",
            ))
            seen_source.add(row["id"])
            break
    out.sort(key=lambda b: b.note_id)
    return out


@router.delete("/{note_id}/aliases/{alias}", status_code=204)
async def remove_alias(note_id: int, alias: str):
    conn = get_connection()
    conn.execute(
        "DELETE FROM note_aliases WHERE note_id = ? AND ulower(alias) = ulower(?)",
        (note_id, alias),
    )
    conn.commit()


@router.get("/{note_id}", response_model=Note)
async def get_note(note_id: int):
    conn = get_connection()
    row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Note not found")
    return _row_to_note(row)


@router.post("/", response_model=Note, status_code=201)
async def create_note(body: NoteCreate):
    conn = get_connection()
    if body.folder_id is not None:
        if not conn.execute(
            "SELECT 1 FROM folders WHERE id = ?", (body.folder_id,)
        ).fetchone():
            raise HTTPException(400, "folder_id does not exist")
    cursor = conn.execute(
        """INSERT INTO notes (folder_id, title, body, icon, color, pinned, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (
            body.folder_id,
            body.title,
            body.body,
            body.icon,
            body.color,
            1 if body.pinned else 0,
            body.sort_order,
        ),
    )
    note_id = cursor.lastrowid
    _sync_links(conn, note_id, body.body)
    conn.commit()
    return await get_note(note_id)


@router.patch("/{note_id}", response_model=Note)
async def update_note(note_id: int, body: NoteUpdate):
    conn = get_connection()
    existing = conn.execute(
        "SELECT title, body FROM notes WHERE id = ?", (note_id,)
    ).fetchone()
    if not existing:
        raise HTTPException(404, "Note not found")
    old_title = existing["title"] or ""
    updates: dict = {}
    raw = body.model_dump(exclude_unset=True)
    base_body = raw.pop("base_body", None)
    if base_body is not None:
        undo.current.set(None)  # typing: the editor undoes that itself
    if base_body is not None and base_body != (existing["body"] or ""):
        raise HTTPException(409, "The note was changed somewhere else")
    if "title" in raw:
        raw["title"] = (raw["title"] or "").strip()
        if not raw["title"]:
            raise HTTPException(400, "title must not be empty")
    for k, v in raw.items():
        if k in ("pinned", "archived"):
            updates[k] = 1 if v else 0
        elif k == "folder_id" and v is not None:
            if not conn.execute(
                "SELECT 1 FROM folders WHERE id = ?", (v,)
            ).fetchone():
                raise HTTPException(400, "folder_id does not exist")
            updates[k] = v
        else:
            updates[k] = v
    apply_update(conn, "notes", note_id, updates)
    if "body" in raw:
        _sync_links(conn, note_id, raw["body"] or "")
    new_title = raw.get("title")
    # Links keep pointing at old_title while another active note still has it
    # (e.g. the original after a folder copy).
    if new_title and new_title != old_title and old_title and not conn.execute(
        "SELECT 1 FROM notes WHERE ulower(title) = ulower(?) AND id != ? AND archived = 0",
        (old_title, note_id),
    ).fetchone():
        _rename_wikilinks(conn, note_id, old_title, new_title)
    conn.commit()
    return await get_note(note_id)


def _rename_wikilinks(
    conn: sqlite3.Connection, note_id: int, old_title: str, new_title: str
) -> None:
    """Point every link to ``old_title``, in notes and board cards, at ``new_title``.

    No link can hold some titles (``C# tips``, ``A|B``). Links then stay as
    they are and the old title becomes an alias of the note, so they still work.
    """
    linkable = is_linkable(new_title)
    for table, where in (("notes", "1"), ("board_nodes", "kind = 'card'")):
        for r in conn.execute(
            f"SELECT id, body FROM {table} WHERE {where} AND body LIKE '%[[%'"
        ).fetchall():
            new_body = rename_links(r["body"], old_title, new_title)
            if new_body == r["body"]:
                continue
            if not linkable:
                conn.execute(
                    "INSERT OR IGNORE INTO note_aliases (note_id, alias) VALUES (?, ?)",
                    (note_id, old_title),
                )
                return
            conn.execute(f"UPDATE {table} SET body = ? WHERE id = ?", (new_body, r["id"]))
            if table == "notes":
                conn.execute(
                    "UPDATE notes SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", (r["id"],)
                )
                _sync_links(conn, r["id"], new_body)


@router.delete("/{note_id}", status_code=204)
async def delete_note(note_id: int):
    conn = get_connection()
    conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
    conn.commit()


@router.post("/{note_id}/duplicate", response_model=Note, status_code=201)
async def duplicate_note(note_id: int):
    conn = get_connection()
    src = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
    if not src:
        raise HTTPException(404, "Note not found")
    new_id = _duplicate_note(conn, note_id)
    return await get_note(new_id)


@router.get("/{note_id}/backlinks", response_model=list[BacklinkEntry])
async def get_backlinks(note_id: int):
    conn = get_connection()
    names = _link_names(conn, note_id)
    if not names:
        raise HTTPException(404, "Note not found")

    # One entry per note and kind, also when it links by title and by alias.
    rows = conn.execute(
        f"""SELECT n.id AS note_id, n.title AS title, n.body AS body,
                   nl.link_type AS link_type, nl.target_title AS target_title
              FROM note_links nl
              JOIN notes n ON n.id = nl.source_note_id
             WHERE ulower(nl.target_title) IN ({", ".join(["?"] * len(names))})
               AND n.id != ?
          GROUP BY n.id, nl.link_type
          ORDER BY n.id ASC""",
        (*(name.lower() for name in names), note_id),
    ).fetchall()

    return [
        BacklinkEntry(
            note_id=r["note_id"],
            title=r["title"],
            snippet=_snippet_for(r["body"] or "", r["target_title"]),
            link_type=r["link_type"],
        )
        for r in rows
    ]
