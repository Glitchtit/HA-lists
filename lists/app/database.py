"""HA-lists — SQLite schema and connection management."""

from __future__ import annotations
import logging
import os
import sqlite3
import threading

import undo

logger = logging.getLogger(__name__)

DB_PATH = os.path.join(os.environ.get("DATA_DIR", "/data"), "lists.db")

_conn: sqlite3.Connection | None = None

# The AI writes on threads of its own but on the same connection, so its commit
# would save half of an undo that is running.
write_lock = threading.Lock()


def on_commit() -> None:
    """Called after every write; live.py puts its own function here."""


class _Connection(sqlite3.Connection):
    def commit(self) -> None:
        super().commit()
        on_commit()

    def __exit__(self, *exc):  # ``with conn:`` does not go through commit()
        result = super().__exit__(*exc)
        on_commit()
        return result


def get_connection() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        _conn = sqlite3.connect(DB_PATH, check_same_thread=False, factory=_Connection)
        # SQLite's built-in LOWER() folds ASCII only, so Ä/Ö/Å never match their
        # lowercase form. ulower() folds them the way str.lower() does in Python.
        _conn.create_function(
            "ulower", 1, lambda s: s.lower() if s is not None else None,
            deterministic=True,
        )
        _conn.row_factory = sqlite3.Row
        _conn.execute("PRAGMA journal_mode = WAL")
        _conn.execute("PRAGMA foreign_keys = ON")
    return _conn


def close_connection() -> None:
    global _conn
    if _conn is not None:
        _conn.close()
        _conn = None


def initialize() -> int:
    """Create tables; return the table count."""
    conn = get_connection()
    # Run migrations BEFORE executing the base SCHEMA so that any indexes or
    # triggers in SCHEMA referencing newly-added columns succeed on existing DBs.
    _migrate_pre_schema(conn)
    conn.executescript(SCHEMA)
    conn.commit()
    _migrate(conn)
    undo.install(conn)  # last: a migration may rebuild tables
    tables = conn.execute(
        "SELECT count(*) FROM sqlite_master WHERE type='table'"
    ).fetchone()[0]
    logger.info("Database initialized with %d tables", tables)
    return tables


def _migrate_pre_schema(conn: sqlite3.Connection) -> None:
    """Migrations that must run before the base SCHEMA executescript.

    Needed when SCHEMA contains indexes/triggers referencing columns that
    existing databases may not yet have (e.g., board_nodes.parent_group_id).
    """
    exists = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='board_nodes'"
    ).fetchone()
    if exists:
        _migrate_board_nodes(conn)


def _migrate(conn: sqlite3.Connection) -> None:
    """Idempotent migrations for existing databases that predate newer features."""
    _migrate_board_nodes(conn)
    _repair_nulls(conn)
    _create_board_touch_triggers(conn)
    _migrate_search_index(conn)
    _migrate_note_aliases(conn)
    _migrate_folder_note_id(conn)
    _seed_board_templates(conn)
    _seed_note_templates(conn)


def _repair_nulls(conn: sqlite3.Connection) -> None:
    """Put the column default back where an older version stored an explicit null.

    The API refuses such nulls now, but one stored earlier makes every answer
    that includes the row fail."""
    for t in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
        table = t["name"]
        cols = [
            (c["name"], c["dflt_value"])
            for c in conn.execute(f'PRAGMA table_info("{table}")').fetchall()
            if c["dflt_value"] is not None and not c["notnull"]
        ]
        if cols:
            conn.execute(
                f'UPDATE "{table}" SET '
                + ", ".join(f"{name} = COALESCE({name}, {default})" for name, default in cols)
                + " WHERE " + " OR ".join(f"{name} IS NULL" for name, _ in cols)
            )
    conn.commit()


def _create_board_touch_triggers(conn: sqlite3.Connection) -> None:
    """Changing a board's cards or edges counts as changing the board."""
    # Runs on every start: rebuilding board_nodes drops the triggers on it.
    conn.executescript("".join(
        f"""
        CREATE TRIGGER IF NOT EXISTS trg_touch_{table}_{event.lower()} AFTER {event} ON {table} BEGIN
            UPDATE boards SET updated_at = CURRENT_TIMESTAMP WHERE id = {row}.board_id;
        END;
        """
        for table in ("board_nodes", "board_edges")
        for event, row in (("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD"))
    ))


def _migrate_folder_note_id(conn: sqlite3.Connection) -> None:
    """Add folders.folder_note_id (added in v1.1.4)."""
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(folders)").fetchall()}
    if "folder_note_id" in cols:
        return
    conn.execute(
        "ALTER TABLE folders ADD COLUMN folder_note_id INTEGER "
        "REFERENCES notes(id) ON DELETE SET NULL"
    )


def _migrate_note_aliases(conn: sqlite3.Connection) -> None:
    """Create the note_aliases table if missing (added in v1.0.9)."""
    existing = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='note_aliases'"
    ).fetchone()
    if existing:
        return
    conn.executescript(
        """
        CREATE TABLE note_aliases (
            note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            alias   TEXT    NOT NULL,
            PRIMARY KEY (note_id, alias)
        );
        CREATE INDEX IF NOT EXISTS idx_note_aliases_alias ON note_aliases(alias);
        """
    )


def _migrate_board_nodes(conn: sqlite3.Connection) -> None:
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(board_nodes)").fetchall()}
    # The base SCHEMA already emits the latest definition, so cols is the
    # target state on fresh installs. On upgrades, we rebuild if a newer
    # column is missing, or if the kind CHECK constraint lacks a new literal.
    table_sql_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='board_nodes'"
    ).fetchone()
    table_sql = (table_sql_row["sql"] if table_sql_row else "") or ""
    kind_literals_missing = "'table'" not in table_sql  # v1.7.0 added 'table'
    if "parent_group_id" not in cols or kind_literals_missing:
        # Rebuild board_nodes to extend the kind CHECK constraint
        # (SQLite can't ALTER an existing CHECK) and add the new columns.
        # FK references from board_edges.source_node_id / target_node_id are
        # preserved because we re-use ids via INSERT SELECT and keep the
        # renamed table under the original name. We toggle foreign_keys OFF
        # during the swap per SQLite's recommended table-redefinition recipe.
        logger.info("Migrating board_nodes: extend kind literals + columns")
        has_media = "media_filename" in cols
        has_parent = "parent_group_id" in cols
        media_sel = (
            "media_filename, media_mime, media_size, media_alt"
            if has_media
            else "NULL, NULL, NULL, NULL"
        )
        parent_sel = "parent_group_id" if has_parent else "NULL"
        auto_height_sel = "auto_height" if "auto_height" in cols else "1"
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.executescript(
            f"""
            BEGIN;
            CREATE TABLE board_nodes_new (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                board_id        INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
                kind            TEXT NOT NULL
                                CHECK (kind IN ('list','note','card','image','file','group','board','table')),
                ref_id          INTEGER,
                title           TEXT    DEFAULT '',
                body            TEXT    DEFAULT '',
                color           TEXT    DEFAULT '',
                x               REAL    NOT NULL DEFAULT 0,
                y               REAL    NOT NULL DEFAULT 0,
                width           REAL    NOT NULL DEFAULT 240,
                height          REAL    NOT NULL DEFAULT 160,
                auto_height     INTEGER NOT NULL DEFAULT 1,
                z               INTEGER DEFAULT 0,
                media_filename  TEXT,
                media_mime      TEXT,
                media_size      INTEGER,
                media_alt       TEXT,
                parent_group_id INTEGER REFERENCES board_nodes(id) ON DELETE SET NULL,
                created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO board_nodes_new
                (id, board_id, kind, ref_id, title, body, color,
                 x, y, width, height, z,
                 media_filename, media_mime, media_size, media_alt,
                 parent_group_id, auto_height,
                 created_at, updated_at)
                SELECT id, board_id, kind, ref_id, title, body, color,
                       x, y, width, height, z, {media_sel},
                       {parent_sel}, {auto_height_sel},
                       created_at, updated_at
                FROM board_nodes;
            DROP TABLE board_nodes;
            ALTER TABLE board_nodes_new RENAME TO board_nodes;
            CREATE INDEX IF NOT EXISTS idx_board_nodes_board ON board_nodes(board_id);
            CREATE INDEX IF NOT EXISTS idx_board_nodes_parent ON board_nodes(parent_group_id);
            COMMIT;
            """
        )
        conn.execute("PRAGMA foreign_keys = ON")

    # v1.4.2: per-card manual resize flag. Cards default to auto-growing with
    # their text (auto_height = 1); once a user resizes a card we lock it
    # (auto_height = 0) so it keeps the chosen size instead of auto-extending.
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(board_nodes)").fetchall()}
    if "auto_height" not in cols:
        logger.info("Migrating board_nodes: add auto_height column")
        conn.execute(
            "ALTER TABLE board_nodes ADD COLUMN auto_height INTEGER NOT NULL DEFAULT 1"
        )
        conn.commit()
    if "locked" not in cols:  # added in v1.9.0
        logger.info("Migrating board_nodes: add locked column")
        conn.execute("ALTER TABLE board_nodes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0")
        conn.commit()
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(tables)").fetchall()}
    # Before the schema runs, a database from before v1.7.0 has no tables table.
    if cols and "formats" not in cols:  # added in v1.11.0
        logger.info("Migrating tables: add formats column")
        conn.execute("ALTER TABLE tables ADD COLUMN formats TEXT NOT NULL DEFAULT '{}'")
        conn.commit()


def _migrate_search_index(conn: sqlite3.Connection) -> None:
    """Create the FTS5 search_index table + triggers if they don't exist.

    Populates from existing data on first build. Skips silently if FTS5 is
    not available in this SQLite build (we fall back to LIKE scans at
    query time).
    """
    existing = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='search_index'"
    ).fetchone()
    if not existing:
        try:
            conn.executescript(
                """
                CREATE VIRTUAL TABLE search_index USING fts5(
                    entity_type UNINDEXED,
                    entity_id   UNINDEXED,
                    board_id    UNINDEXED,
                    title,
                    body,
                    tokenize = 'unicode61 remove_diacritics 2'
                );
                """
            )
        except sqlite3.OperationalError as e:  # pragma: no cover - FTS5 missing
            logger.warning("FTS5 unavailable, search will use LIKE scans: %s", e)
            return

        # Backfill from existing boards, notes, and card-kind board_nodes.
        conn.executescript(
            """
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'board', id, id, name, '' FROM boards WHERE COALESCE(archived, 0) = 0;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'note', id, NULL, title, COALESCE(body, '') FROM notes WHERE COALESCE(archived, 0) = 0;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'card', id, board_id, COALESCE(title,''), COALESCE(body,'')
                  FROM board_nodes
                 WHERE kind = 'card';
            """
        )

    # Triggers to keep the index in sync. We use AFTER triggers that DELETE+INSERT
    # so UPDATE handling stays simple and doesn't require rowid tracking.
    # Runs on every start: rebuilding board_nodes drops the triggers on it.
    conn.executescript(
        """
        CREATE TRIGGER IF NOT EXISTS trg_search_boards_ai AFTER INSERT ON boards BEGIN
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('board', NEW.id, NEW.id, NEW.name, '');
        END;
        -- Until 1.7 this fired on every update, and each one scans the index.
        DROP TRIGGER IF EXISTS trg_search_boards_au;
        CREATE TRIGGER trg_search_boards_au AFTER UPDATE OF name, archived ON boards BEGIN
            DELETE FROM search_index WHERE entity_type='board' AND entity_id=OLD.id;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('board', NEW.id, NEW.id, NEW.name, '');
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_boards_ad AFTER DELETE ON boards BEGIN
            DELETE FROM search_index WHERE entity_type='board' AND entity_id=OLD.id;
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_notes_ai AFTER INSERT ON notes BEGIN
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('note', NEW.id, NULL, NEW.title, COALESCE(NEW.body,''));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_notes_au AFTER UPDATE ON notes BEGIN
            DELETE FROM search_index WHERE entity_type='note' AND entity_id=OLD.id;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('note', NEW.id, NULL, NEW.title, COALESCE(NEW.body,''));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_notes_ad AFTER DELETE ON notes BEGIN
            DELETE FROM search_index WHERE entity_type='note' AND entity_id=OLD.id;
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_tables_ai AFTER INSERT ON tables BEGIN
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('table', NEW.id, NULL, NEW.name,
                        (SELECT group_concat(atom, ' ') FROM json_tree(NEW.cells) WHERE atom <> ''));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_tables_au AFTER UPDATE ON tables BEGIN
            DELETE FROM search_index WHERE entity_type='table' AND entity_id=OLD.id;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                VALUES ('table', NEW.id, NULL, NEW.name,
                        (SELECT group_concat(atom, ' ') FROM json_tree(NEW.cells) WHERE atom <> ''));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_tables_ad AFTER DELETE ON tables BEGIN
            DELETE FROM search_index WHERE entity_type='table' AND entity_id=OLD.id;
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_nodes_ai AFTER INSERT ON board_nodes BEGIN
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'card', NEW.id, NEW.board_id, COALESCE(NEW.title,''), COALESCE(NEW.body,'')
                 WHERE NEW.kind='card';
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_nodes_au AFTER UPDATE ON board_nodes BEGIN
            DELETE FROM search_index WHERE entity_type='card' AND entity_id=OLD.id;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'card', NEW.id, NEW.board_id, COALESCE(NEW.title,''), COALESCE(NEW.body,'')
                 WHERE NEW.kind='card';
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_nodes_ad AFTER DELETE ON board_nodes BEGIN
            DELETE FROM search_index WHERE entity_type='card' AND entity_id=OLD.id;
        END;
        """
    )

    # Lists and items came later than the index. Their triggers and the rows of
    # what already exists go in together, so the triggers show it was done.
    if not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='trg_search_lists_ai'"
    ).fetchone():
        conn.executescript(
            """
            BEGIN;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'list', id, NULL, name, '' FROM lists;
            INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                SELECT 'item', id, NULL, title, COALESCE(notes,'') FROM items;

            CREATE TRIGGER trg_search_lists_ai AFTER INSERT ON lists BEGIN
                INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                    VALUES ('list', NEW.id, NULL, NEW.name, '');
            END;
            CREATE TRIGGER trg_search_lists_au AFTER UPDATE OF name ON lists BEGIN
                DELETE FROM search_index WHERE entity_type='list' AND entity_id=OLD.id;
                INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                    VALUES ('list', NEW.id, NULL, NEW.name, '');
            END;
            CREATE TRIGGER trg_search_lists_ad AFTER DELETE ON lists BEGIN
                DELETE FROM search_index WHERE entity_type='list' AND entity_id=OLD.id;
            END;

            CREATE TRIGGER trg_search_items_ai AFTER INSERT ON items BEGIN
                INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                    VALUES ('item', NEW.id, NULL, NEW.title, COALESCE(NEW.notes,''));
            END;
            CREATE TRIGGER trg_search_items_au AFTER UPDATE OF title, notes ON items BEGIN
                DELETE FROM search_index WHERE entity_type='item' AND entity_id=OLD.id;
                INSERT INTO search_index (entity_type, entity_id, board_id, title, body)
                    VALUES ('item', NEW.id, NULL, NEW.title, COALESCE(NEW.notes,''));
            END;
            CREATE TRIGGER trg_search_items_ad AFTER DELETE ON items BEGIN
                DELETE FROM search_index WHERE entity_type='item' AND entity_id=OLD.id;
            END;
            COMMIT;
            """
        )
    conn.commit()


SCHEMA = """
CREATE TABLE IF NOT EXISTS folders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT    NOT NULL,
    icon            TEXT    DEFAULT '📁',
    color           TEXT    DEFAULT '',
    sort_order      INTEGER DEFAULT 0,
    archived        INTEGER DEFAULT 0,
    folder_note_id  INTEGER REFERENCES notes(id) ON DELETE SET NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS lists (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id   INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    name        TEXT    NOT NULL,
    icon        TEXT    DEFAULT '📋',
    color       TEXT    DEFAULT '',
    sort_order  INTEGER DEFAULT 0,
    archived    INTEGER DEFAULT 0,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_lists_folder ON lists(folder_id);

CREATE TABLE IF NOT EXISTS persons (
    entity_id   TEXT    PRIMARY KEY,
    name        TEXT    NOT NULL,
    ha_user_id  TEXT    DEFAULT '',
    avatar_url  TEXT    DEFAULT '',
    active      INTEGER DEFAULT 1,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS items (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    list_id       INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    title         TEXT    NOT NULL,
    notes         TEXT    DEFAULT '',
    status        TEXT    DEFAULT 'open'
                          CHECK (status IN ('open', 'completed', 'archived')),
    assigned_to   TEXT    REFERENCES persons(entity_id) ON DELETE SET NULL,
    due_at        TEXT,
    priority      INTEGER DEFAULT 0,
    estimate_min  INTEGER,
    estimate_max  INTEGER,
    spiciness     INTEGER DEFAULT 3 CHECK (spiciness BETWEEN 1 AND 5),
    sort_order    INTEGER DEFAULT 0,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at  TIMESTAMP,
    completed_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_list ON items(list_id);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_items_assigned ON items(assigned_to);
CREATE INDEX IF NOT EXISTS idx_items_due ON items(due_at);

CREATE TABLE IF NOT EXISTS subtasks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id       INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    title         TEXT    NOT NULL,
    status        TEXT    DEFAULT 'open'
                          CHECK (status IN ('open', 'completed')),
    sort_order    INTEGER DEFAULT 0,
    ai_generated  INTEGER DEFAULT 0,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_subtasks_item ON subtasks(item_id);

CREATE TABLE IF NOT EXISTS tags (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL UNIQUE,
    color       TEXT    DEFAULT '',
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS item_tags (
    item_id  INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    tag_id   INTEGER NOT NULL REFERENCES tags(id)  ON DELETE CASCADE,
    PRIMARY KEY (item_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON item_tags(tag_id);

CREATE TABLE IF NOT EXISTS notes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id    INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    title        TEXT    NOT NULL,
    body         TEXT    NOT NULL DEFAULT '',
    icon         TEXT    DEFAULT '📝',
    color        TEXT    DEFAULT '',
    pinned       INTEGER DEFAULT 0,
    archived     INTEGER DEFAULT 0,
    sort_order   INTEGER DEFAULT 0,
    ai_generated INTEGER DEFAULT 0,
    created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder_id);
CREATE INDEX IF NOT EXISTS idx_notes_title  ON notes(title);

-- One row per note chat; data is the whole chat as JSON (see ai/chat.py).
CREATE TABLE IF NOT EXISTS ai_chats (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_links (
    source_note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    target_title   TEXT    NOT NULL,
    link_type      TEXT    NOT NULL CHECK (link_type IN ('wikilink','embed')),
    UNIQUE(source_note_id, target_title, link_type)
);
CREATE INDEX IF NOT EXISTS idx_note_links_target ON note_links(target_title);

CREATE TABLE IF NOT EXISTS note_aliases (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    alias   TEXT    NOT NULL,
    PRIMARY KEY (note_id, alias)
);
CREATE INDEX IF NOT EXISTS idx_note_aliases_alias ON note_aliases(alias);

CREATE TABLE IF NOT EXISTS boards (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id   INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    name        TEXT    NOT NULL,
    icon        TEXT    DEFAULT '🧩',
    color       TEXT    DEFAULT '',
    pinned      INTEGER DEFAULT 0,
    archived    INTEGER DEFAULT 0,
    sort_order  INTEGER DEFAULT 0,
    viewport    TEXT    DEFAULT '{"x":0,"y":0,"zoom":1}',
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_boards_folder ON boards(folder_id);

CREATE TABLE IF NOT EXISTS board_nodes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id        INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL
                    CHECK (kind IN ('list','note','card','image','file','group','board','table')),
    ref_id          INTEGER,
    title           TEXT    DEFAULT '',
    body            TEXT    DEFAULT '',
    color           TEXT    DEFAULT '',
    x               REAL    NOT NULL DEFAULT 0,
    y               REAL    NOT NULL DEFAULT 0,
    width           REAL    NOT NULL DEFAULT 240,
    height          REAL    NOT NULL DEFAULT 160,
    auto_height     INTEGER NOT NULL DEFAULT 1,
    locked          INTEGER NOT NULL DEFAULT 0,
    z               INTEGER DEFAULT 0,
    media_filename  TEXT,
    media_mime      TEXT,
    media_size      INTEGER,
    media_alt       TEXT,
    parent_group_id INTEGER REFERENCES board_nodes(id) ON DELETE SET NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_board_nodes_board ON board_nodes(board_id);
CREATE INDEX IF NOT EXISTS idx_board_nodes_parent ON board_nodes(parent_group_id);

CREATE TABLE IF NOT EXISTS board_edges (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id        INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    source_node_id  INTEGER NOT NULL REFERENCES board_nodes(id) ON DELETE CASCADE,
    target_node_id  INTEGER NOT NULL REFERENCES board_nodes(id) ON DELETE CASCADE,
    label           TEXT    DEFAULT '',
    style           TEXT    DEFAULT 'default',
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_board_edges_board ON board_edges(board_id);

-- cells: JSON rows of raw strings, formulas included. rev counts cell saves.
-- formats: JSON, "row,column" -> how that cell looks; only cells that have a format.
CREATE TABLE IF NOT EXISTS tables (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id   INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    name        TEXT    NOT NULL,
    icon        TEXT    DEFAULT '🧮',
    color       TEXT    DEFAULT '',
    pinned      INTEGER DEFAULT 0,
    archived    INTEGER DEFAULT 0,
    sort_order  INTEGER DEFAULT 0,
    cells       TEXT    NOT NULL,
    col_widths  TEXT    NOT NULL,
    rev         INTEGER NOT NULL DEFAULT 1,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    formats     TEXT    NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_tables_folder ON tables(folder_id);

CREATE TABLE IF NOT EXISTS note_templates (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    icon        TEXT    DEFAULT '📝',
    title_tpl   TEXT    DEFAULT '',
    body_md     TEXT    NOT NULL DEFAULT '',
    category    TEXT    DEFAULT 'general',
    is_system   INTEGER DEFAULT 0,
    sort_order  INTEGER DEFAULT 0,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_note_templates_category ON note_templates(category);

CREATE TABLE IF NOT EXISTS board_templates (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    icon        TEXT    DEFAULT '🗒️',
    color       TEXT    DEFAULT '',
    body_md     TEXT    NOT NULL DEFAULT '',
    title       TEXT    DEFAULT '',
    width       REAL    DEFAULT 240,
    height      REAL    DEFAULT 160,
    category    TEXT    DEFAULT 'general',
    is_system   INTEGER DEFAULT 0,
    sort_order  INTEGER DEFAULT 0,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_board_templates_category ON board_templates(category);
"""


SYSTEM_TEMPLATES = [
    {
        "name": "Sticky",
        "icon": "🟨",
        "color": "#fbbf24",
        "title": "",
        "body_md": "Write it down before you forget.",
        "width": 200,
        "height": 160,
        "category": "basic",
    },
    {
        "name": "Checklist",
        "icon": "✅",
        "color": "",
        "title": "Checklist",
        "body_md": "- [ ] First task\n- [ ] Second task\n- [ ] Third task",
        "width": 260,
        "height": 200,
        "category": "basic",
    },
    {
        "name": "Meeting note",
        "icon": "🗓️",
        "color": "",
        "title": "Meeting — ",
        "body_md": (
            "**Attendees:**\n\n"
            "**Agenda:**\n- \n- \n\n"
            "**Decisions:**\n- \n\n"
            "**Action items:**\n- [ ] "
        ),
        "width": 320,
        "height": 280,
        "category": "work",
    },
    {
        "name": "Link bookmark",
        "icon": "🔖",
        "color": "",
        "title": "",
        "body_md": "[Title](https://)\n\n> Why it matters:",
        "width": 260,
        "height": 140,
        "category": "basic",
    },
    {
        "name": "Code snippet",
        "icon": "💻",
        "color": "",
        "title": "Snippet",
        "body_md": "```\n// paste code here\n```",
        "width": 320,
        "height": 220,
        "category": "basic",
    },
    {
        "name": "Quote",
        "icon": "❝",
        "color": "",
        "title": "",
        "body_md": "> Your quote here\n\n— Source",
        "width": 280,
        "height": 160,
        "category": "basic",
    },
]


def _seed_board_templates(conn: sqlite3.Connection) -> None:
    """Insert system templates once. Users can add their own afterwards."""
    existing = conn.execute("SELECT COUNT(*) FROM board_templates WHERE is_system = 1").fetchone()
    if existing and existing[0] >= len(SYSTEM_TEMPLATES):
        return
    # Insert any missing system templates (matched by name).
    have_names = {
        r["name"] for r in conn.execute(
            "SELECT name FROM board_templates WHERE is_system = 1"
        ).fetchall()
    }
    for i, t in enumerate(SYSTEM_TEMPLATES):
        if t["name"] in have_names:
            continue
        conn.execute(
            """INSERT INTO board_templates
                 (name, icon, color, body_md, title, width, height, category, is_system, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (
                t["name"], t["icon"], t["color"], t["body_md"], t["title"],
                t["width"], t["height"], t["category"], i,
            ),
        )
    conn.commit()


NOTE_SYSTEM_TEMPLATES = [
    {
        "name": "Daily journal",
        "icon": "📅",
        "title_tpl": "{{date}}",
        "category": "daily",
        "body_md": (
            "# {{date}}\n\n"
            "## Today's focus\n\n- \n\n"
            "## Notes\n\n\n"
            "## Highlights\n\n- \n\n"
            "## Tomorrow\n\n- \n"
        ),
    },
    {
        "name": "Meeting note",
        "icon": "🤝",
        "title_tpl": "Meeting — {{date}}",
        "category": "work",
        "body_md": (
            "# {{title}}\n\n"
            "**Date:** {{date}}  \n**Attendees:** \n\n"
            "## Agenda\n\n- \n\n"
            "## Discussion\n\n\n"
            "## Decisions\n\n- \n\n"
            "## Action items\n\n- [ ] \n"
        ),
    },
    {
        "name": "Book review",
        "icon": "📚",
        "title_tpl": "Book — ",
        "category": "personal",
        "body_md": (
            "---\n"
            "tags: [books, review]\n"
            "rating: \n"
            "author: \n"
            "---\n\n"
            "## Summary\n\n\n"
            "## Key ideas\n\n- \n\n"
            "## Quotes\n\n> \n\n"
            "## My take\n\n"
        ),
    },
    {
        "name": "Project brief",
        "icon": "🎯",
        "title_tpl": "Project — ",
        "category": "work",
        "body_md": (
            "---\n"
            "status: planning\n"
            "owner: \n"
            "due: \n"
            "tags: [project]\n"
            "---\n\n"
            "## Goal\n\n\n"
            "## Why now\n\n\n"
            "## Success criteria\n\n- [ ] \n\n"
            "## Milestones\n\n- [ ] \n\n"
            "## Risks\n\n- \n\n"
            "## Open questions\n\n- \n"
        ),
    },
    {
        "name": "Bug report",
        "icon": "🐛",
        "title_tpl": "Bug — ",
        "category": "work",
        "body_md": (
            "---\n"
            "status: open\n"
            "severity: \n"
            "tags: [bug]\n"
            "---\n\n"
            "## Summary\n\n\n"
            "## Steps to reproduce\n\n1. \n2. \n3. \n\n"
            "## Expected\n\n\n"
            "## Actual\n\n\n"
            "## Environment\n\n- \n"
        ),
    },
    {
        "name": "Cornell notes",
        "icon": "📓",
        "title_tpl": "",
        "category": "study",
        "body_md": (
            "## Topic\n\n\n"
            "| Cue | Notes |\n"
            "|---|---|\n"
            "|  |  |\n"
            "|  |  |\n\n"
            "## Summary\n\n"
        ),
    },
]


def _seed_note_templates(conn: sqlite3.Connection) -> None:
    """Insert built-in note templates once. Idempotent: keyed on name."""
    have = {
        r["name"]
        for r in conn.execute(
            "SELECT name FROM note_templates WHERE is_system = 1"
        ).fetchall()
    }
    for i, t in enumerate(NOTE_SYSTEM_TEMPLATES):
        if t["name"] in have:
            continue
        conn.execute(
            """INSERT INTO note_templates
                 (name, icon, title_tpl, body_md, category, is_system, sort_order)
               VALUES (?, ?, ?, ?, ?, 1, ?)""",
            (t["name"], t["icon"], t["title_tpl"], t["body_md"], t["category"], i),
        )
    conn.commit()
