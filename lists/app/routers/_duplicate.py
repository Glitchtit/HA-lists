"""HA-lists — deep-duplicate helpers for folders, lists, items.

All three operations share the same logic:
- Copy the row, mutating a subset of fields (new name suffix, target parent).
- Recursively copy children.
- Append to the target parent (sort_order = max + 1).

Each helper works on an open sqlite3 connection and commits at the end, unless
a bigger copy it is part of does that (``commit=False``).
They return the ID of the newly created row so the router can re-serialize it.
"""

from __future__ import annotations

import os
import shutil
import sqlite3


def _next_sort_order(conn: sqlite3.Connection, table: str, where: str, params: tuple) -> int:
    row = conn.execute(
        f"SELECT COALESCE(MAX(sort_order), -1) AS m FROM {table} WHERE {where}",
        params,
    ).fetchone()
    return (row["m"] if row["m"] is not None else -1) + 1


def duplicate_item(
    conn: sqlite3.Connection,
    item_id: int,
    *,
    target_list_id: int | None = None,
    name_suffix: str = " (copy)",
    commit: bool = True,
) -> int:
    """Deep-copy an item (+ subtasks + tag attachments) into `target_list_id`
    (or the same list if omitted). Returns the new item's id."""
    src = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    if not src:
        raise ValueError(f"item_id {item_id} not found")
    list_id = target_list_id if target_list_id is not None else src["list_id"]
    sort_order = _next_sort_order(conn, "items", "list_id = ?", (list_id,))

    cursor = conn.execute(
        """INSERT INTO items
           (list_id, title, notes, status, assigned_to, due_at, priority,
            estimate_min, estimate_max, spiciness, sort_order)
           VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)""",
        (
            list_id,
            (src["title"] or "") + name_suffix,
            src["notes"],
            src["assigned_to"],
            src["due_at"],
            src["priority"],
            src["estimate_min"],
            src["estimate_max"],
            src["spiciness"],
            sort_order,
        ),
    )
    new_item_id = cursor.lastrowid

    # Copy subtasks (status reset to 'open').
    subs = conn.execute(
        "SELECT * FROM subtasks WHERE item_id = ? ORDER BY sort_order, id",
        (item_id,),
    ).fetchall()
    for s in subs:
        conn.execute(
            """INSERT INTO subtasks (item_id, title, status, sort_order, ai_generated)
               VALUES (?, ?, 'open', ?, ?)""",
            (new_item_id, s["title"], s["sort_order"], s["ai_generated"]),
        )

    # Copy tag attachments (preserves tags; each pair is still unique).
    conn.execute(
        """INSERT OR IGNORE INTO item_tags (item_id, tag_id)
           SELECT ?, tag_id FROM item_tags WHERE item_id = ?""",
        (new_item_id, item_id),
    )

    if commit:
        conn.commit()
    return new_item_id


def duplicate_list(
    conn: sqlite3.Connection,
    list_id: int,
    *,
    target_folder_id: int | None = -1,  # sentinel: -1 means "same folder"
    name_suffix: str = " (copy)",
    commit: bool = True,
) -> int:
    """Deep-copy a list (+ every item + each item's subtasks + tag attachments)
    into `target_folder_id`. Returns the new list's id.

    ``target_folder_id=None`` places the copy in "Unfiled"; leave as sentinel
    to keep the source folder. The caller is responsible for validating that
    ``target_folder_id`` actually exists.
    """
    src = conn.execute("SELECT * FROM lists WHERE id = ?", (list_id,)).fetchone()
    if not src:
        raise ValueError(f"list_id {list_id} not found")
    folder_id = src["folder_id"] if target_folder_id == -1 else target_folder_id

    if folder_id is None:
        sort_order = _next_sort_order(conn, "lists", "folder_id IS NULL", ())
    else:
        sort_order = _next_sort_order(conn, "lists", "folder_id = ?", (folder_id,))

    cursor = conn.execute(
        """INSERT INTO lists (folder_id, name, icon, color, sort_order)
           VALUES (?, ?, ?, ?, ?)""",
        (
            folder_id,
            (src["name"] or "") + name_suffix,
            src["icon"],
            src["color"],
            sort_order,
        ),
    )
    new_list_id = cursor.lastrowid

    item_ids = [
        r["id"] for r in conn.execute(
            "SELECT id FROM items WHERE list_id = ? AND status IS NOT 'archived' "
            "ORDER BY sort_order, id",
            (list_id,),
        ).fetchall()
    ]
    for iid in item_ids:
        duplicate_item(conn, iid, target_list_id=new_list_id, name_suffix="", commit=False)

    if commit:
        conn.commit()
    return new_list_id


def duplicate_folder(
    conn: sqlite3.Connection,
    folder_id: int,
    *,
    name_suffix: str = " (copy)",
) -> int:
    """Deep-copy a folder and everything in it: all lists (which in turn copy
    items etc), its notes and its boards."""
    src = conn.execute("SELECT * FROM folders WHERE id = ?", (folder_id,)).fetchone()
    if not src:
        raise ValueError(f"folder_id {folder_id} not found")

    sort_order = _next_sort_order(conn, "folders", "1 = 1", ())
    cursor = conn.execute(
        "INSERT INTO folders (name, icon, color, sort_order) VALUES (?, ?, ?, ?)",
        (
            (src["name"] or "") + name_suffix,
            src["icon"],
            src["color"],
            sort_order,
        ),
    )
    new_folder_id = cursor.lastrowid

    list_ids = [
        r["id"] for r in conn.execute(
            "SELECT id FROM lists WHERE folder_id = ? "
            "AND COALESCE(archived, 0) = 0 ORDER BY sort_order, id",
            (folder_id,),
        ).fetchall()
    ]
    copies: dict[str, dict[int, int]] = {"list": {}, "note": {}, "board": {}, "table": {}}
    for lid in list_ids:
        copies["list"][lid] = duplicate_list(
            conn, lid, target_folder_id=new_folder_id, name_suffix="", commit=False
        )

    note_ids = [
        r["id"] for r in conn.execute(
            "SELECT id FROM notes WHERE folder_id = ? ORDER BY sort_order, id",
            (folder_id,),
        ).fetchall()
    ]
    # A folder note inside the folder points at its copy; one kept elsewhere
    # stays shared with the original folder.
    folder_note_id = src["folder_note_id"]
    for nid in note_ids:
        copies["note"][nid] = duplicate_note(
            conn, nid, target_folder_id=new_folder_id, name_suffix="", commit=False
        )
        if nid == src["folder_note_id"]:
            folder_note_id = copies["note"][nid]
    if folder_note_id is not None:
        conn.execute(
            "UPDATE folders SET folder_note_id = ? WHERE id = ?",
            (folder_note_id, new_folder_id),
        )

    board_ids = [
        r["id"] for r in conn.execute(
            "SELECT id FROM boards WHERE folder_id = ? ORDER BY sort_order, id",
            (folder_id,),
        ).fetchall()
    ]
    for bid in board_ids:
        copies["board"][bid] = duplicate_board(
            conn, bid, target_folder_id=new_folder_id, name_suffix="", commit=False
        )

    table_ids = [
        r["id"] for r in conn.execute(
            "SELECT id FROM tables WHERE folder_id = ? ORDER BY sort_order, id",
            (folder_id,),
        ).fetchall()
    ]
    for tid in table_ids:
        copies["table"][tid] = duplicate_table(
            conn, tid, target_folder_id=new_folder_id, name_suffix="", commit=False
        )

    # Last, because boards can show each other: cards for something in this
    # folder now show its copy.
    for n in conn.execute(
        """SELECT n.id, n.kind, n.ref_id FROM board_nodes n
             JOIN boards b ON b.id = n.board_id
            WHERE b.folder_id = ? AND n.ref_id IS NOT NULL""",
        (new_folder_id,),
    ).fetchall():
        new_ref = copies.get(n["kind"], {}).get(n["ref_id"])
        if new_ref is not None:
            conn.execute("UPDATE board_nodes SET ref_id = ? WHERE id = ?", (new_ref, n["id"]))

    conn.commit()
    return new_folder_id


def duplicate_table(
    conn: sqlite3.Connection,
    table_id: int,
    *,
    target_folder_id: int | None = -1,  # sentinel: -1 means "same folder"
    name_suffix: str = " (copy)",
    commit: bool = True,
) -> int:
    """Copy a table with its cells. Returns the new table's id."""
    src = conn.execute("SELECT * FROM tables WHERE id = ?", (table_id,)).fetchone()
    if not src:
        raise ValueError(f"table_id {table_id} not found")
    folder_id = src["folder_id"] if target_folder_id == -1 else target_folder_id
    cursor = conn.execute(
        """INSERT INTO tables
           (folder_id, name, icon, color, pinned, archived, sort_order, cells, col_widths, formats)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            folder_id,
            src["name"] + name_suffix,
            src["icon"],
            src["color"],
            src["pinned"],
            src["archived"],
            _next_sort_order(conn, "tables", "folder_id IS ?", (folder_id,)),
            src["cells"],
            src["col_widths"],
            src["formats"],
        ),
    )
    if commit:
        conn.commit()
    return cursor.lastrowid


def duplicate_board(
    conn: sqlite3.Connection,
    board_id: int,
    *,
    target_folder_id: int | None = -1,  # sentinel: -1 means "same folder"
    name_suffix: str = " (copy)",
    commit: bool = True,
) -> int:
    """Deep-copy a board (+ all nodes + all edges, with id remapping).

    ``target_folder_id=None`` places the copy in "Unfiled"; leave as sentinel
    to keep the source folder. Returns the new board's id.
    """
    src = conn.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
    if not src:
        raise ValueError(f"board_id {board_id} not found")
    folder_id = src["folder_id"] if target_folder_id == -1 else target_folder_id

    if folder_id is None:
        sort_order = _next_sort_order(conn, "boards", "folder_id IS NULL", ())
    else:
        sort_order = _next_sort_order(conn, "boards", "folder_id = ?", (folder_id,))

    cursor = conn.execute(
        """INSERT INTO boards
           (folder_id, name, icon, color, pinned, archived, sort_order, viewport)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            folder_id,
            (src["name"] or "") + name_suffix,
            src["icon"],
            src["color"],
            src["pinned"],
            src["archived"],
            sort_order,
            src["viewport"],
        ),
    )
    new_board_id = cursor.lastrowid

    nodes = conn.execute(
        "SELECT * FROM board_nodes WHERE board_id = ? ORDER BY id", (board_id,)
    ).fetchall()
    id_map: dict[int, int] = {}
    # Pass 1: insert all nodes with parent_group_id left NULL (resolve in pass 2).
    for n in nodes:
        cur = conn.execute(
            """INSERT INTO board_nodes
               (board_id, kind, ref_id, title, body, color, x, y, width, height, z,
                media_filename, media_mime, media_size, media_alt, auto_height,
                locked, parent_group_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)""",
            (
                new_board_id,
                n["kind"],
                n["ref_id"],
                n["title"],
                n["body"],
                n["color"],
                n["x"],
                n["y"],
                n["width"],
                n["height"],
                n["z"],
                n["media_filename"],
                n["media_mime"],
                n["media_size"],
                n["media_alt"],
                n["auto_height"],
                n["locked"],
            ),
        )
        id_map[n["id"]] = cur.lastrowid
    # Pass 2: wire child → group using the remapped ids.
    for n in nodes:
        pgid = n["parent_group_id"] if "parent_group_id" in n.keys() else None
        if pgid is None:
            continue
        new_parent = id_map.get(pgid)
        if new_parent is None:
            continue
        conn.execute(
            "UPDATE board_nodes SET parent_group_id = ? WHERE id = ?",
            (new_parent, id_map[n["id"]]),
        )

    edges = conn.execute(
        "SELECT * FROM board_edges WHERE board_id = ? ORDER BY id", (board_id,)
    ).fetchall()
    for e in edges:
        src_new = id_map.get(e["source_node_id"])
        tgt_new = id_map.get(e["target_node_id"])
        if src_new is None or tgt_new is None:
            continue
        conn.execute(
            """INSERT INTO board_edges
               (board_id, source_node_id, target_node_id, label, style)
               VALUES (?, ?, ?, ?, ?)""",
            (new_board_id, src_new, tgt_new, e["label"], e["style"]),
        )

    # Copy media files associated with any image/file nodes so the duplicate
    # is self-contained. Failures here are best-effort — the row will just
    # render as a broken image in the UI if the file is unreadable.
    data_dir = os.environ.get("DATA_DIR", "/data")
    media_root = os.path.join(data_dir, "board_media")
    copied: set[str] = set()
    for n in nodes:
        fn = n["media_filename"]
        if not fn or fn in copied:
            continue
        copied.add(fn)
        src_path = os.path.join(media_root, str(board_id), fn)
        dst_dir = os.path.join(media_root, str(new_board_id))
        dst_path = os.path.join(dst_dir, fn)
        try:
            if os.path.exists(src_path):
                os.makedirs(dst_dir, exist_ok=True)
                shutil.copy2(src_path, dst_path)
        except OSError:
            pass

    if commit:
        conn.commit()
    return new_board_id


def duplicate_note(
    conn: sqlite3.Connection,
    note_id: int,
    *,
    target_folder_id: int | None = -1,  # sentinel: -1 means "same folder"
    name_suffix: str = " (copy)",
    commit: bool = True,
) -> int:
    """Copy a note (row + wikilinks) into `target_folder_id`. Returns the new
    note's id.

    ``target_folder_id=None`` places the copy in "Unfiled"; leave as sentinel
    to keep the source folder. The caller is responsible for validating that
    ``target_folder_id`` actually exists.
    """
    src = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
    if not src:
        raise ValueError(f"note_id {note_id} not found")
    folder_id = src["folder_id"] if target_folder_id == -1 else target_folder_id

    if folder_id is None:
        sort_order = _next_sort_order(conn, "notes", "folder_id IS NULL", ())
    else:
        sort_order = _next_sort_order(conn, "notes", "folder_id = ?", (folder_id,))

    cursor = conn.execute(
        """INSERT INTO notes
           (folder_id, title, body, icon, color, pinned, archived, sort_order, ai_generated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)""",
        (
            folder_id,
            (src["title"] or "") + name_suffix,
            src["body"],
            src["icon"],
            src["color"],
            src["pinned"],
            src["archived"],
            sort_order,
        ),
    )
    new_id = cursor.lastrowid

    # Imported inside the function to avoid a circular import with routers.notes.
    from routers.notes import _sync_links

    _sync_links(conn, new_id, src["body"] or "")

    if commit:
        conn.commit()
    return new_id
