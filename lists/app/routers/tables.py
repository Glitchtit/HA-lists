"""HA-lists — Tables (spreadsheet grids).

Cells are stored as the raw text the user typed; the frontend works out the
formulas.
"""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, HTTPException

import undo
from database import get_connection
from models import Table, TableCreate, TableData, TableDetail, TableUpdate
from routers._crud import apply_update, coerce_bool_cols
from routers._duplicate import duplicate_table

router = APIRouter(prefix="/api/tables", tags=["tables"])

NEW_ROWS, NEW_COLS, NEW_COL_WIDTH = 20, 6, 110


def _require_table(conn: sqlite3.Connection, table_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM tables WHERE id = ?", (table_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Table not found")
    return row


def _require_folder(conn: sqlite3.Connection, folder_id: int | None) -> None:
    if folder_id is not None and not conn.execute(
        "SELECT 1 FROM folders WHERE id = ?", (folder_id,)
    ).fetchone():
        raise HTTPException(400, "folder_id does not exist")


def _detail(row: sqlite3.Row) -> dict:
    data = coerce_bool_cols(dict(row), "pinned", "archived")
    data["cells"] = json.loads(data["cells"])
    data["col_widths"] = json.loads(data["col_widths"])
    data["formats"] = json.loads(data["formats"])
    return data


@router.get("/", response_model=list[Table])
async def list_tables(archived: bool = False):
    rows = get_connection().execute(
        """SELECT id, folder_id, name, icon, color, pinned, archived, sort_order,
                  rev, created_at, updated_at
             FROM tables WHERE ? OR archived = 0
         ORDER BY pinned DESC, sort_order, updated_at DESC""",
        (archived,),
    ).fetchall()
    return [coerce_bool_cols(dict(r), "pinned", "archived") for r in rows]


@router.get("/{table_id}", response_model=TableDetail)
async def get_table(table_id: int):
    return _detail(_require_table(get_connection(), table_id))


@router.post("/", response_model=TableDetail, status_code=201)
async def create_table(body: TableCreate):
    conn = get_connection()
    _require_folder(conn, body.folder_id)
    cursor = conn.execute(
        "INSERT INTO tables (folder_id, name, cells, col_widths) VALUES (?, ?, ?, ?)",
        (
            body.folder_id,
            body.name,
            json.dumps([[""] * NEW_COLS] * NEW_ROWS),
            json.dumps([NEW_COL_WIDTH] * NEW_COLS),
        ),
    )
    conn.commit()
    return _detail(_require_table(conn, cursor.lastrowid))


@router.patch("/{table_id}", response_model=TableDetail)
async def update_table(table_id: int, body: TableUpdate):
    conn = get_connection()
    _require_table(conn, table_id)
    updates = body.model_dump(exclude_unset=True)
    _require_folder(conn, updates.get("folder_id"))
    apply_update(conn, "tables", table_id, updates)
    return _detail(_require_table(conn, table_id))


@router.put("/{table_id}/data", response_model=Table)
async def save_table_data(table_id: int, body: TableData):
    """Replace the cells. ``rev`` is the revision the edit was based on; a 409
    means somebody else saved in between and nothing was written."""
    undo.current.set(None)  # the grid undoes its cells itself
    formats = None
    if body.formats is not None:
        inside = {f"{r},{c}" for r in range(len(body.cells)) for c in range(len(body.col_widths))}
        formats = json.dumps({
            pos: f.model_dump(exclude_unset=True) for pos, f in body.formats.items() if pos in inside
        })
    conn = get_connection()
    cursor = conn.execute(
        """UPDATE tables SET cells = ?, col_widths = ?, formats = COALESCE(?, formats), rev = rev + 1,
                             updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND rev = ?""",
        (
            json.dumps(body.cells, ensure_ascii=False),
            json.dumps(body.col_widths),
            formats,
            table_id,
            body.rev,
        ),
    )
    conn.commit()
    row = _require_table(conn, table_id)
    if not cursor.rowcount:
        raise HTTPException(409, "The table was changed somewhere else")
    return _detail(row)


@router.delete("/{table_id}", status_code=204)
async def delete_table(table_id: int):
    conn = get_connection()
    conn.execute("DELETE FROM tables WHERE id = ?", (table_id,))
    conn.commit()


@router.post("/{table_id}/duplicate", response_model=TableDetail, status_code=201)
async def duplicate_table_endpoint(table_id: int):
    conn = get_connection()
    _require_table(conn, table_id)
    return _detail(_require_table(conn, duplicate_table(conn, table_id)))
