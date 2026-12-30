"""HA-lists — Notes CRUD + wikilink-powered backlinks."""

from __future__ import annotations

import re
import sqlite3
from datetime import date as date_cls, datetime

from fastapi import APIRouter, HTTPException

from database import get_connection
from models import BacklinkEntry, Note, NoteCreate, NoteUpdate
from routers._crud import apply_update, coerce_bool_cols
from routers._duplicate import duplicate_note as _duplicate_note
from routers._wikilinks import extract_wikilinks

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
        "SELECT id FROM notes WHERE ulower(title) = ulower(?)"
        " ORDER BY COALESCE(archived, 0), id LIMIT 1",
        (iso,),
    ).fetchone()
    if row:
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


_TAG_RE = re.compile(r"(?<![\w/])#([A-Za-z0-9][\w/-]{0,49})")
_FENCE_RE = re.compile(r"```[\s\S]*?```")
_FRONTMATTER_RE = re.compile(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?")


def _extract_tags_from_body(body: str) -> set[str]:
    """Extract Obsidian-style #tags from a note body.

    Considers both inline hashtags and the ``tags:`` frontmatter field
    (in either flow or block-list form). Skips fenced code blocks so
    ``# python`` syntax doesn't yield bogus tags.
    """
    tags: set[str] = set()
    if not body:
        return tags
    front = _FRONTMATTER_RE.match(body)
    if front:
        in_tags_block = False
        for raw_line in front.group(1).splitlines():
            stripped = raw_line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.startswith("tags:") or stripped.startswith("tag:"):
                rest = stripped.split(":", 1)[1].strip()
                if rest.startswith("[") and rest.endswith("]"):
                    for piece in rest[1:-1].split(","):
                        v = piece.strip().strip("'\"")
                        if v:
                            tags.add(v.lstrip("#"))
                    in_tags_block = False
                elif rest == "":
                    in_tags_block = True
                else:
                    tags.add(rest.strip("'\"").lstrip("#"))
                    in_tags_block = False
            elif in_tags_block and stripped.startswith("-"):
                v = stripped.lstrip("-").strip().strip("'\"")
                if v:
                    tags.add(v.lstrip("#"))
            else:
                in_tags_block = False
        body = body[front.end():]
    body_no_code = _FENCE_RE.sub(" ", body)
    for m in _TAG_RE.finditer(body_no_code):
        tags.add(m.group(1))
    return tags


@router.post("/tags/rename")
async def rename_tag(body: dict):
    """Bulk-rename ``#old`` → ``#new`` across every non-archived note body.

    Updates both inline hashtags (word-boundary safe; respects fenced code
    blocks) and the frontmatter ``tags:`` field (both flow and block list
    forms). Returns ``{"updated": N}`` — number of notes touched. The new
    tag value is also validated (alphanumerics + ``_-/``).
    """
    old = str(body.get("old", "")).strip().lstrip("#")
    new = str(body.get("new", "")).strip().lstrip("#")
    if not old or not new:
        raise HTTPException(400, "old and new must be non-empty")
    if old == new:
        return {"updated": 0}
    if not re.fullmatch(r"[A-Za-z0-9][\w/-]*", new):
        raise HTTPException(400, "new tag may only contain letters, digits, _, -, /")
    conn = get_connection()
    inline_re = re.compile(rf"(?<![\w/])#{re.escape(old)}(?![\w/-])")
    updated = 0
    for r in conn.execute(
        "SELECT id, body FROM notes WHERE archived = 0 AND body LIKE ?",
        (f"%{old}%",),
    ).fetchall():
        original = r["body"] or ""
        # Inline hashtags (skip fenced code blocks)
        def _rewrite_outside_fences(text: str) -> str:
            pieces = _FENCE_RE.split(text)
            fences = _FENCE_RE.findall(text)
            out_parts = []
            for i, piece in enumerate(pieces):
                out_parts.append(inline_re.sub(f"#{new}", piece))
                if i < len(fences):
                    out_parts.append(fences[i])
            return "".join(out_parts)
        new_body = _rewrite_outside_fences(original)
        # Frontmatter tags: substitute by parsing-aware regex on the YAML block
        front = _FRONTMATTER_RE.match(new_body)
        if front:
            yaml_block = front.group(1)
            # Substitute `old` only on the `tags:`/`tag:` key line (flow list or
            # scalar value) and its block-list bullet lines — not other keys.
            # Whole tags only (`home-work`, `work-log` stay); any `#`/quotes
            # around the tag are outside the match and survive.
            item_re = re.compile(rf"(?<![\w/-]){re.escape(old)}(?![\w/-])")
            key_re = re.compile(r"^(tags|tag):(.*)$")
            bullet_re = re.compile(r"^(\s*)-(\s*)(.*)$")
            lines = yaml_block.split("\n")
            out_lines = []
            li = 0
            while li < len(lines):
                km = key_re.match(lines[li])
                if km:
                    value = item_re.sub(new, km.group(2))
                    out_lines.append(f"{km.group(1)}:{value}")
                    li += 1
                    if not value.strip():
                        # Empty value: rewrite following `- item` block-list lines
                        # (blank and comment lines don't end it, as in
                        # _extract_tags_from_body).
                        while li < len(lines):
                            stripped = lines[li].strip()
                            if not stripped or stripped.startswith("#"):
                                out_lines.append(lines[li])
                                li += 1
                                continue
                            bm = bullet_re.match(lines[li])
                            if not bm:
                                break
                            item_text = item_re.sub(new, bm.group(3))
                            out_lines.append(
                                f"{bm.group(1)}-{bm.group(2)}{item_text}"
                            )
                            li += 1
                    continue
                out_lines.append(lines[li])
                li += 1
            yaml_block_new = "\n".join(out_lines)
            if yaml_block_new != yaml_block:
                new_body = new_body[:front.start(1)] + yaml_block_new + new_body[front.end(1):]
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
    params.append(limit * 4 if tag else limit)
    rows = conn.execute(sql, params).fetchall()

    out = []
    for r in rows:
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
        # Strip code fences for a slightly fairer word count
        stripped = _FENCE_RE.sub(" ", body)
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

    Falls back to ``note_aliases`` if no title matches, so wikilinks like
    ``[[Alt Name]]`` jump to the canonical note when registered as an alias.
    """
    conn = get_connection()
    row = conn.execute(
        "SELECT id FROM notes WHERE ulower(title) = ulower(?)"
        " ORDER BY COALESCE(archived, 0), id LIMIT 1",
        (title,),
    ).fetchone()
    if not row:
        row = conn.execute(
            """SELECT n.id AS id
                 FROM note_aliases a
                 JOIN notes n ON n.id = a.note_id
                WHERE ulower(a.alias) = ulower(?)
                ORDER BY COALESCE(n.archived, 0), n.id
                LIMIT 1""",
            (title,),
        ).fetchone()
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
        match = conn.execute(
            "SELECT id, title, icon FROM notes WHERE ulower(title) = ulower(?)"
            " ORDER BY COALESCE(archived, 0), id LIMIT 1",
            (title,),
        ).fetchone()
        if not match:
            alias = conn.execute(
                """SELECT n.id, n.title, n.icon FROM note_aliases a
                     JOIN notes n ON n.id = a.note_id
                    WHERE ulower(a.alias) = ulower(?)
                    ORDER BY COALESCE(n.archived, 0), n.id LIMIT 1""",
                (title,),
            ).fetchone()
            match = alias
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
    target = conn.execute("SELECT title FROM notes WHERE id = ?", (note_id,)).fetchone()
    if not target:
        raise HTTPException(404, "Note not found")

    titles = {target["title"]}
    for r in conn.execute(
        "SELECT alias FROM note_aliases WHERE note_id = ?", (note_id,)
    ).fetchall():
        titles.add(r["alias"])

    already = {
        (row["source_note_id"], (row["target_title"] or "").lower())
        for row in conn.execute(
            "SELECT source_note_id, target_title FROM note_links"
        ).fetchall()
    }

    out: list[BacklinkEntry] = []
    seen_source: set[int] = set()
    for row in conn.execute(
        "SELECT id, title, body FROM notes WHERE id != ? AND archived = 0",
        (note_id,),
    ).fetchall():
        if row["id"] in seen_source:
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
            if (row["id"], t.lower()) in already:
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
    if base_body is not None and base_body != (existing["body"] or ""):
        raise HTTPException(409, "The note was changed somewhere else")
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
    # Links keep pointing at old_title while another note still has it
    # (e.g. the original after a folder copy).
    if new_title and new_title != old_title and old_title and not conn.execute(
        "SELECT 1 FROM notes WHERE ulower(title) = ulower(?) AND id != ?",
        (old_title, note_id),
    ).fetchone():
        _rename_wikilinks(conn, old_title, new_title, exclude_note_id=note_id)
    conn.commit()
    return await get_note(note_id)


_LINK_REGEX_CACHE: dict[str, re.Pattern[str]] = {}


def _link_re_for(old_title: str) -> re.Pattern[str]:
    if old_title not in _LINK_REGEX_CACHE:
        _LINK_REGEX_CACHE[old_title] = re.compile(
            r"(!?)\[\[" + re.escape(old_title) + r"((?:#[^\]|]*)?)(?:\|([^\]]+))?\]\]",
            re.IGNORECASE,
        )
    return _LINK_REGEX_CACHE[old_title]


def _rename_wikilinks(
    conn: sqlite3.Connection,
    old_title: str,
    new_title: str,
    *,
    exclude_note_id: int | None = None,
) -> None:
    """Rewrite ``[[Old Title]]`` / ``![[Old Title]]`` / ``[[Old Title|alias]]``
    references in every note's body and every board card's body to point at
    ``new_title``.

    Preserves the alias half (``|alias``) and any heading anchor (``#Heading``)
    so links like ``[[Foo|alt]]`` become ``[[NewFoo|alt]]``.
    """
    if old_title == new_title or not old_title:
        return
    pat = _link_re_for(old_title)

    def _sub(m: re.Match[str]) -> str:
        prefix, anchor, alias = m.group(1), m.group(2) or "", m.group(3)
        inside = new_title + anchor + (f"|{alias}" if alias else "")
        return f"{prefix}[[{inside}]]"

    rows = conn.execute("SELECT id, body FROM notes WHERE body LIKE ?",
                        (f"%[[%",)).fetchall()
    for r in rows:
        if exclude_note_id is not None and r["id"] == exclude_note_id:
            continue
        new_body = pat.sub(_sub, r["body"] or "")
        if new_body != (r["body"] or ""):
            conn.execute(
                "UPDATE notes SET body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (new_body, r["id"]),
            )
            _sync_links(conn, r["id"], new_body)

    card_rows = conn.execute(
        "SELECT id, body FROM board_nodes WHERE kind = 'card' AND body LIKE ?",
        ('%[[%',),
    ).fetchall()
    for r in card_rows:
        new_body = pat.sub(_sub, r["body"] or "")
        if new_body != (r["body"] or ""):
            conn.execute(
                "UPDATE board_nodes SET body = ? WHERE id = ?",
                (new_body, r["id"]),
            )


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
    target = conn.execute(
        "SELECT title FROM notes WHERE id = ?", (note_id,)
    ).fetchone()
    if not target:
        raise HTTPException(404, "Note not found")
    target_title = target["title"]

    rows = conn.execute(
        """SELECT n.id AS note_id, n.title AS title, n.body AS body, nl.link_type AS link_type
             FROM note_links nl
             JOIN notes n ON n.id = nl.source_note_id
            WHERE ulower(nl.target_title) = ulower(?)
              AND n.id != ?
         ORDER BY n.id ASC""",
        (target_title, note_id),
    ).fetchall()

    return [
        BacklinkEntry(
            note_id=r["note_id"],
            title=r["title"],
            snippet=_snippet_for(r["body"] or "", target_title),
            link_type=r["link_type"],
        )
        for r in rows
    ]
