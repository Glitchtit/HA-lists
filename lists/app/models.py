"""HA-lists — Pydantic request/response models."""

from __future__ import annotations
import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, model_validator


# ── Health ────────────────────────────────────────────────────────────────────


class HealthResponse(BaseModel):
    status: str
    version: str
    db_tables: int


# ── Folders ───────────────────────────────────────────────────────────────────


class FolderCreate(BaseModel):
    name: str
    icon: str = "📁"
    color: str = ""
    sort_order: int = 0


# In the *Update bodies every field may be left out (pydantic does not check a
# default), but only a field typed `| None` may be sent as null.
class FolderUpdate(BaseModel):
    name: str = None
    icon: str = None
    color: str = None
    sort_order: int = None
    archived: bool = None
    folder_note_id: int | None = None


class Folder(BaseModel):
    id: int
    name: str
    icon: str
    color: str
    sort_order: int
    archived: bool
    folder_note_id: int | None = None
    created_at: str
    updated_at: str


# ── Lists ─────────────────────────────────────────────────────────────────────


class ListCreate(BaseModel):
    name: str
    folder_id: int | None = None
    icon: str = "📋"
    color: str = ""
    sort_order: int = 0


class ListUpdate(BaseModel):
    name: str = None
    folder_id: int | None = None
    icon: str = None
    color: str = None
    sort_order: int = None
    archived: bool = None


class List_(BaseModel):
    """Named List_ to avoid shadowing the builtin; serialized as 'list'."""
    id: int
    folder_id: int | None
    name: str
    icon: str
    color: str
    sort_order: int
    archived: bool
    created_at: str
    updated_at: str


# ── Items ─────────────────────────────────────────────────────────────────────


ItemStatus = Literal["open", "completed", "archived"]

_DUE_SHAPE = re.compile(r"\d{4}-\d{2}-\d{2}([T ].+)?")


def _normalise_due_at(value: str) -> str | None:
    """Store due_at in the two shapes the UI and the HA integration read: a date
    ("2026-06-01") or a naive local datetime to the minute ("2026-06-01T17:00").
    A datetime with an offset ("...Z", "...+00:00") is converted to the add-on's
    local time (TZ is set at startup in main.py)."""
    value = value.strip()
    if not value:
        return None
    try:
        if not _DUE_SHAPE.fullmatch(value):
            raise ValueError
        if len(value) == 10:
            return date.fromisoformat(value).isoformat()
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError(
            "due_at must be a date (YYYY-MM-DD) or an ISO datetime (YYYY-MM-DDTHH:MM)"
        ) from None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone().replace(tzinfo=None)
    return parsed.strftime("%Y-%m-%dT%H:%M")


DueAt = Annotated[str, AfterValidator(_normalise_due_at)]
PersonId = Annotated[str, AfterValidator(lambda v: v.strip() or None)]  # blank = nobody


class ItemCreate(BaseModel):
    list_id: int
    title: str
    notes: str = ""
    assigned_to: PersonId | None = None
    due_at: DueAt | None = None
    priority: int = 0
    estimate_min: int | None = None
    estimate_max: int | None = None
    spiciness: int = Field(3, ge=1, le=5)
    sort_order: int | None = None


class ItemUpdate(BaseModel):
    list_id: int = None
    title: str = None
    notes: str = None
    status: ItemStatus = None
    assigned_to: PersonId | None = None
    due_at: DueAt | None = None
    priority: int = None
    estimate_min: int | None = None
    estimate_max: int | None = None
    spiciness: int = Field(None, ge=1, le=5)
    sort_order: int = None


class Item(BaseModel):
    id: int
    list_id: int
    title: str
    notes: str
    status: ItemStatus
    assigned_to: str | None
    due_at: str | None
    priority: int
    estimate_min: int | None
    estimate_max: int | None
    spiciness: int
    sort_order: int
    created_at: str
    updated_at: str
    completed_at: str | None
    completed_by: str | None
    tags: list[str] = []


# ── Subtasks ──────────────────────────────────────────────────────────────────


SubtaskStatus = Literal["open", "completed"]


class SubtaskCreate(BaseModel):
    item_id: int
    title: str
    sort_order: int | None = None
    ai_generated: bool = False


class SubtaskUpdate(BaseModel):
    title: str = None
    status: SubtaskStatus = None
    sort_order: int = None


class Subtask(BaseModel):
    id: int
    item_id: int
    title: str
    status: SubtaskStatus
    sort_order: int
    ai_generated: bool
    created_at: str
    completed_at: str | None


# ── Tags ──────────────────────────────────────────────────────────────────────


class TagCreate(BaseModel):
    name: str
    color: str = ""


class TagUpdate(BaseModel):
    name: str = None
    color: str = None


class Tag(BaseModel):
    id: int
    name: str
    color: str
    created_at: str


# ── Persons ───────────────────────────────────────────────────────────────────


class Person(BaseModel):
    entity_id: str
    name: str
    ha_user_id: str
    avatar_url: str
    active: bool
    created_at: str


# ── Notes ─────────────────────────────────────────────────────────────────────


class NoteCreate(BaseModel):
    title: str
    body: str = ""
    folder_id: int | None = None
    icon: str = "📝"
    color: str = ""
    pinned: bool = False
    sort_order: int = 0


class NoteUpdate(BaseModel):
    title: str = None
    body: str = None
    base_body: str | None = None  # the text `body` was edited from
    folder_id: int | None = None
    icon: str = None
    color: str = None
    pinned: bool = None
    archived: bool = None
    sort_order: int = None


class Note(BaseModel):
    id: int
    folder_id: int | None
    title: str
    body: str
    icon: str
    color: str
    pinned: bool
    archived: bool
    sort_order: int
    ai_generated: bool
    created_at: str
    updated_at: str


class BacklinkEntry(BaseModel):
    note_id: int
    title: str
    snippet: str
    link_type: str


class NoteTemplate(BaseModel):
    id: int
    name: str
    icon: str
    title_tpl: str
    body_md: str
    category: str
    is_system: bool
    sort_order: int
    created_at: str
    updated_at: str


class NoteTemplateCreate(BaseModel):
    name: str
    icon: str = "📝"
    title_tpl: str = ""
    body_md: str = ""
    category: str = "general"
    sort_order: int = 0


class NoteTemplateUpdate(BaseModel):
    name: str = None
    icon: str = None
    title_tpl: str = None
    body_md: str = None
    category: str = None
    sort_order: int = None


# ── Boards ────────────────────────────────────────────────────────────────────


class BoardCreate(BaseModel):
    name: str
    folder_id: int | None = None
    icon: str = "🧩"
    color: str = ""
    pinned: bool = False
    sort_order: int = 0


class BoardUpdate(BaseModel):
    name: str = None
    folder_id: int | None = None
    icon: str = None
    color: str = None
    pinned: bool = None
    archived: bool = None
    sort_order: int = None


class Board(BaseModel):
    id: int
    folder_id: int | None
    name: str
    icon: str
    color: str
    pinned: bool
    archived: bool
    sort_order: int
    viewport: dict
    created_at: str
    updated_at: str


class ViewportUpdate(BaseModel):
    x: float = 0
    y: float = 0
    zoom: float = 1


NodeKind = Literal["list", "note", "card", "image", "file", "group", "board", "table"]


class BoardNodeCreate(BaseModel):
    kind: NodeKind
    ref_id: int | None = None
    title: str = ""
    body: str = ""
    color: str = ""
    x: float = 0
    y: float = 0
    width: float = 240
    height: float = 160
    z: int = 0
    media_filename: str | None = None
    media_board_id: int | None = None  # the board the file was uploaded to, if another one
    media_mime: str | None = None
    media_size: int | None = None
    media_alt: str | None = None
    parent_group_id: int | None = None


class BoardNodeUpdate(BaseModel):
    title: str = None
    body: str = None
    color: str | None = None
    x: float = None
    y: float = None
    width: float = None
    height: float = None
    auto_height: bool = None
    locked: bool = None
    z: int = None
    media_alt: str | None = None
    parent_group_id: int | None = None


class BoardNodeTranslate(BaseModel):
    dx: float = 0
    dy: float = 0


class BoardNode(BaseModel):
    id: int
    board_id: int
    kind: NodeKind
    ref_id: int | None
    title: str
    body: str
    color: str
    x: float
    y: float
    width: float
    height: float
    auto_height: bool = True
    locked: bool = False
    z: int
    media_filename: str | None = None
    media_mime: str | None = None
    media_size: int | None = None
    media_alt: str | None = None
    parent_group_id: int | None = None
    ref_summary: dict | None = None
    created_at: str
    updated_at: str


class BoardNodeBulkPositionEntry(BaseModel):
    id: int
    x: float
    y: float


class BoardNodeBulkPositions(BaseModel):
    positions: list[BoardNodeBulkPositionEntry]


class BoardEdgeCreate(BaseModel):
    source_node_id: int
    target_node_id: int
    label: str = ""
    style: str = "default"


class BoardEdgeUpdate(BaseModel):
    label: str | None = None
    style: str = None


class BoardEdge(BaseModel):
    id: int
    board_id: int
    source_node_id: int
    target_node_id: int
    label: str
    style: str
    created_at: str


class BoardDetail(BaseModel):
    board: Board
    nodes: list[BoardNode]
    edges: list[BoardEdge]


# ── Tables ────────────────────────────────────────────────────────────────────

# Keep in step with MAX_ROWS / MAX_COLS in frontend/src/components/tables/grid.js.
TABLE_MAX_ROWS = 1000
TABLE_MAX_COLS = 50

Cell = Annotated[str, Field(max_length=5000)]
TableRow = Annotated[list[Cell], Field(min_length=1, max_length=TABLE_MAX_COLS)]
ColWidth = Annotated[int, Field(ge=40, le=1000)]
CellPos = Annotated[str, Field(pattern=r"^(0|[1-9]\d{0,2}),(0|[1-9]\d?)$")]  # "row,column"
CellColor = Literal["red", "orange", "yellow", "green", "blue", "purple", "gray"]


class CellFormat(BaseModel):
    bold: Literal[True] = None
    italic: Literal[True] = None
    align: Literal["left", "center", "right"] = None
    num: Literal["number", "euro", "percent"] = None
    decimals: Annotated[int, Field(ge=0, le=10)] = None
    color: CellColor = None
    fill: CellColor = None



class TableCreate(BaseModel):
    name: str
    folder_id: int | None = None


class TableUpdate(BaseModel):
    name: str = None
    folder_id: int | None = None
    icon: str = None
    color: str = None
    pinned: bool = None
    archived: bool = None
    sort_order: int = None


class TableData(BaseModel):
    rev: int
    cells: Annotated[list[TableRow], Field(min_length=1, max_length=TABLE_MAX_ROWS)]
    col_widths: list[ColWidth]
    formats: dict[CellPos, CellFormat] = None  # pages from before 1.11.0 do not send it

    @model_validator(mode="after")
    def _rectangular(self):
        width = len(self.col_widths)
        if any(len(row) != width for row in self.cells):
            raise ValueError("every row must have one cell per column width")
        return self


class Table(BaseModel):
    id: int
    folder_id: int | None
    name: str
    icon: str
    color: str
    pinned: bool
    archived: bool
    sort_order: int
    rev: int
    created_at: str
    updated_at: str


class TableDetail(Table):
    cells: list[list[str]]
    col_widths: list[int]
    formats: dict[str, dict]


# ── Board templates ───────────────────────────────────────────────────────────


class BoardTemplate(BaseModel):
    id: int
    name: str
    icon: str = "🗒️"
    color: str = ""
    title: str = ""
    body_md: str = ""
    width: float = 240
    height: float = 160
    category: str = "general"
    is_system: bool = False
    sort_order: int = 0


class BoardTemplateCreate(BaseModel):
    name: str
    icon: str = "🗒️"
    color: str = ""
    title: str = ""
    body_md: str = ""
    width: float = 240
    height: float = 160
    category: str = "general"


class BoardTemplateUpdate(BaseModel):
    name: str = None
    icon: str = None
    color: str = None
    title: str = None
    body_md: str = None
    width: float = None
    height: float = None
    category: str = None
