"""Nulls in PATCH bodies, transactions, archived folders, folder copies, board timestamps and search."""


import pytest

import database
from routers import _duplicate
from routers import search as search_router

OLD = "2020-01-01 00:00:00"


def _post(client, path, **body):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture
def urls(client):
    """One row of everything that has a PATCH endpoint."""
    folder = _post(client, "folders/", name="F")["id"]
    lst = _post(client, "lists/", name="L")["id"]
    item = _post(client, "items/", list_id=lst, title="T")["id"]
    board = _post(client, "boards/", name="B")["id"]
    a = _post(client, f"boards/{board}/nodes", kind="card")["id"]
    b = _post(client, f"boards/{board}/nodes", kind="card")["id"]
    edge = _post(client, f"boards/{board}/edges", source_node_id=a, target_node_id=b)["id"]
    return {
        "folder": f"/api/folders/{folder}",
        "list": f"/api/lists/{lst}",
        "item": f"/api/items/{item}",
        "subtask": f"/api/subtasks/{_post(client, 'subtasks/', item_id=item, title='S')['id']}",
        "tag": f"/api/tags/{_post(client, 'tags/', name='t')['id']}",
        "note": f"/api/notes/{_post(client, 'notes/', title='N')['id']}",
        "note_template": f"/api/note-templates/{_post(client, 'note-templates/', name='N')['id']}",
        "board": f"/api/boards/{board}",
        "node": f"/api/boards/{board}/nodes/{a}",
        "edge": f"/api/boards/{board}/edges/{edge}",
        "table": f"/api/tables/{_post(client, 'tables/', name='T')['id']}",
        "board_template": f"/api/board-templates/{_post(client, 'board-templates/', name='B')['id']}",
    }


_ENTITY = ["name", "icon", "color", "pinned", "archived", "sort_order"]


@pytest.mark.parametrize("kind, fields", [
    ("folder", ["name", "icon", "color", "sort_order", "archived"]),
    ("list", ["name", "icon", "color", "sort_order", "archived"]),
    ("item", ["list_id", "title", "notes", "status", "priority", "spiciness", "sort_order"]),
    ("subtask", ["title", "status", "sort_order"]),
    ("tag", ["name", "color"]),
    ("note", ["title", "body", *_ENTITY[1:]]),
    ("note_template", ["name", "icon", "title_tpl", "body_md", "category", "sort_order"]),
    ("board", _ENTITY),
    ("node", ["title", "body", "x", "y", "width", "height", "auto_height", "z"]),
    ("edge", ["style"]),
    ("table", _ENTITY),
    ("board_template", ["name", "icon", "color", "title", "body_md", "width", "height", "category"]),
])
def test_patch_refuses_null_where_a_value_is_required(client, urls, kind, fields):
    accepted = [f for f in fields if client.patch(urls[kind], json={f: None}).status_code != 422]
    assert accepted == []


@pytest.mark.parametrize("kind, fields", [
    ("folder", ["folder_note_id"]),
    ("list", ["folder_id"]),
    ("item", ["assigned_to", "due_at", "estimate_min", "estimate_max"]),
    ("note", ["folder_id"]),
    ("board", ["folder_id"]),
    ("table", ["folder_id"]),
    ("node", ["color", "media_alt", "parent_group_id"]),
    ("edge", ["label"]),
])
def test_patch_takes_null_where_it_means_none(client, urls, kind, fields):
    for f in fields:
        assert client.patch(urls[kind], json={f: None}).status_code == 200, f


def test_startup_repairs_rows_that_already_hold_a_null(client, urls):
    conn = database.get_connection()
    conn.execute("UPDATE items SET notes = NULL, status = NULL, due_at = NULL, spiciness = NULL")
    conn.execute("UPDATE lists SET icon = NULL, sort_order = NULL")
    conn.execute("UPDATE board_nodes SET title = NULL")
    conn.commit()
    database.initialize()
    item = client.get(urls["item"]).json()
    assert (item["notes"], item["status"], item["spiciness"], item["due_at"]) == ("", "open", 3, None)
    assert client.get(urls["list"]).json()["icon"] == "📋"
    assert client.get(urls["board"]).status_code == 200
    before = conn.total_changes
    database._repair_nulls(conn)
    assert conn.total_changes == before


@pytest.mark.parametrize("kind", ["item", "subtask"])
def test_failed_update_leaves_nothing_behind(client, urls, kind):
    with pytest.raises(OverflowError):
        client.patch(urls[kind], json={"status": "completed", "sort_order": 2**70})
    assert not database.get_connection().in_transaction
    _post(client, "tags/", name="next request")
    row = client.get(urls[kind]).json()
    assert (row["status"], row["completed_at"]) == ("open", None)


@pytest.mark.parametrize("kind", ["item", "subtask"])
def test_patch_status_sets_and_clears_completed_at(client, urls, kind):
    done = client.patch(urls[kind], json={"status": "completed"}).json()["completed_at"]
    now = database.get_connection().execute("SELECT CURRENT_TIMESTAMP").fetchone()[0]
    assert len(done) == len(now) and done[:10] == now[:10]
    assert client.patch(urls[kind], json={"status": "open"}).json()["completed_at"] is None


def test_blank_assigned_to_means_nobody(client, urls):
    lst = client.get(urls["item"]).json()["list_id"]
    assert _post(client, "items/", list_id=lst, title="x", assigned_to="")["assigned_to"] is None
    r = client.patch(urls["item"], json={"assigned_to": " "})
    assert r.status_code == 200 and r.json()["assigned_to"] is None


def test_lists_in_an_archived_folder_are_hidden(client):
    folder = _post(client, "folders/", name="F")["id"]
    inside = _post(client, "lists/", name="in", folder_id=folder)["id"]
    loose = _post(client, "lists/", name="loose")["id"]

    def ids(query=""):
        return {l["id"] for l in client.get(f"/api/lists/{query}").json()}

    assert ids() == {inside, loose}
    client.patch(f"/api/folders/{folder}", json={"archived": True})
    assert ids() == {loose}
    assert ids("?include_archived=true") == {inside, loose}


def _folder_with_boards(client):
    f = _post(client, "folders/", name="F")["id"]
    refs = {
        "list": _post(client, "lists/", name="L", folder_id=f)["id"],
        "note": _post(client, "notes/", title="N", folder_id=f)["id"],
        "table": _post(client, "tables/", name="T", folder_id=f)["id"],
    }
    one = _post(client, "boards/", name="one", folder_id=f)["id"]
    two = _post(client, "boards/", name="two", folder_id=f)["id"]
    for kind, ref in refs.items():
        _post(client, f"boards/{one}/nodes", kind=kind, ref_id=ref)
    _post(client, f"boards/{one}/nodes", kind="board", ref_id=two)
    _post(client, f"boards/{two}/nodes", kind="board", ref_id=one)
    outside = _post(client, "lists/", name="outside")["id"]
    _post(client, f"boards/{two}/nodes", kind="list", ref_id=outside)
    return f, one, two, outside


def test_folder_copy_points_cards_at_the_copies(client):
    f, one, two, outside = _folder_with_boards(client)
    before = [client.get(f"/api/boards/{b}").json()["nodes"] for b in (one, two)]
    new = client.post(f"/api/folders/{f}/duplicate").json()["id"]

    def copy(path, key):
        return next(x for x in client.get(f"/api/{path}/").json() if x["folder_id"] == new and key in x.values())

    def refs(board):
        nodes = client.get(f"/api/boards/{board}").json()["nodes"]
        return [(n["kind"], n["ref_id"]) for n in nodes]

    new_one, new_two = copy("boards", "one")["id"], copy("boards", "two")["id"]
    assert refs(new_one) == [
        ("list", copy("lists", "L")["id"]),
        ("note", copy("notes", "N")["id"]),
        ("table", copy("tables", "T")["id"]),
        ("board", new_two),
    ]
    assert refs(new_two) == [("board", new_one), ("list", outside)]
    assert [client.get(f"/api/boards/{b}").json()["nodes"] for b in (one, two)] == before


def test_failed_folder_copy_leaves_no_half_copy(client, monkeypatch):
    f, *_ = _folder_with_boards(client)

    def boom(*a, **k):
        raise RuntimeError("disk full")

    monkeypatch.setattr(_duplicate, "duplicate_table", boom)
    with pytest.raises(RuntimeError):
        client.post(f"/api/folders/{f}/duplicate")
    _post(client, "tags/", name="next request")
    assert len(client.get("/api/folders/").json()) == 1
    assert len(client.get("/api/boards/").json()) == 2


def test_board_updated_at_follows_its_content_not_the_view(client, urls):
    conn = database.get_connection()

    def touched(method, url, **kw):
        conn.execute("UPDATE boards SET updated_at = ?", (OLD,))
        conn.commit()
        assert client.request(method, url, **kw).status_code < 300
        return conn.execute("SELECT updated_at FROM boards").fetchone()[0] != OLD

    board, node, edge = urls["board"], urls["node"], urls["edge"]
    node_id = int(node.rsplit("/", 1)[1])
    assert not touched("PATCH", f"{board}/viewport", json={"x": 5, "y": 5, "zoom": 2})
    assert touched("PATCH", board, json={"name": "New"})
    assert touched("POST", f"{board}/nodes", json={"kind": "card"})
    assert touched("PATCH", node, json={"body": "text"})
    assert touched("POST", f"{board}/nodes/bulk-positions",
                   json={"positions": [{"id": node_id, "x": 1, "y": 2}]})
    assert touched("PATCH", edge, json={"label": "x"})
    assert touched("DELETE", edge)
    assert touched("DELETE", node)
    assert client.delete(board).status_code == 204
    assert conn.execute("SELECT count(*) FROM board_nodes").fetchone()[0] == 0
    assert client.get("/api/search?q=New").json()["results"] == []


# ── Search ──────────────────────────────────────────────────────────────────


@pytest.fixture(params=["fts", "like"])
def hits(request, client, monkeypatch):
    if request.param == "like":
        monkeypatch.setattr(search_router, "_fts_available", lambda conn: False)

    def run(q):
        results = client.get("/api/search", params={"q": q}).json()["results"]
        return sorted((r["type"], r["id"]) for r in results)

    return run


def test_search_finds_lists_and_items(client, hits):
    lst = _post(client, "lists/", name="Groceries")["id"]
    item = _post(client, "items/", list_id=lst, title="Buy milk", notes="lactose free")["id"]
    assert hits("grocer") == [("list", lst)]
    assert hits("milk") == hits("lactose") == [("item", item)]
    result = client.get("/api/search?q=milk").json()["results"][0]
    assert result["list_id"] == lst and result["title"] == "Buy milk"

    client.patch(f"/api/items/{item}", json={"title": "Buy bread", "notes": ""})
    client.patch(f"/api/lists/{lst}", json={"name": "Shop"})
    assert hits("milk") == hits("grocer") == []
    assert hits("bread") == [("item", item)]

    client.patch(f"/api/lists/{lst}", json={"archived": True})
    assert hits("bread") == hits("shop") == []
    client.patch(f"/api/lists/{lst}", json={"archived": False})
    client.delete(f"/api/lists/{lst}")
    assert hits("bread") == hits("shop") == []


def test_search_hides_everything_in_an_archived_folder(client, hits):
    f = _post(client, "folders/", name="F")["id"]
    lst = _post(client, "lists/", name="zebra", folder_id=f)["id"]
    _post(client, "items/", list_id=lst, title="zebra")
    _post(client, "notes/", title="zebra", folder_id=f)
    _post(client, "tables/", name="zebra", folder_id=f)
    board = _post(client, "boards/", name="zebra", folder_id=f)["id"]
    _post(client, f"boards/{board}/nodes", kind="card", title="zebra")
    loose = _post(client, "notes/", title="zebra loose")["id"]
    assert {t for t, _ in hits("zebra")} == {"list", "item", "note", "table", "board", "card"}
    client.patch(f"/api/folders/{f}", json={"archived": True})
    assert hits("zebra") == [("note", loose)]
    # The note chat lists notes in archived folders, so its search finds them too.
    found = client.get("/api/search?q=zebra&entity_type=note").json()["results"]
    assert len(found) == 2


def test_search_takes_percent_and_underscore_literally(client, hits):
    _post(client, "notes/", title="plain")
    sale = _post(client, "notes/", title="50% off")["id"]
    snake = _post(client, "notes/", title="a_b")["id"]
    back = _post(client, "notes/", title="c:\\dir")["id"]
    assert hits("%") == [("note", sale)]
    assert hits("_") == [("note", snake)]
    assert hits("\\") == [("note", back)]


def test_existing_database_gets_lists_and_items_indexed_once(client):
    """search_index existed before lists and items were in it."""
    lst = _post(client, "lists/", name="Groceries")["id"]
    _post(client, "items/", list_id=lst, title="Buy milk")
    conn = database.get_connection()
    for table in ("lists", "items"):
        for when in ("ai", "au", "ad"):
            conn.execute(f"DROP TRIGGER trg_search_{table}_{when}")
    conn.execute("DELETE FROM search_index")
    conn.commit()
    for _ in range(3):
        database.initialize()
        rows = conn.execute("SELECT entity_type, title FROM search_index ORDER BY 1").fetchall()
        assert [tuple(r) for r in rows] == [("item", "Buy milk"), ("list", "Groceries")]


def test_search_index_answers_words_that_are_not_adjacent(client):
    """Only the index can do this, so it shows the query did not fall back to LIKE."""
    lst = _post(client, "lists/", name="Groceries")["id"]
    item = _post(client, "items/", list_id=lst, title="Buy milk", notes="lactose free")["id"]
    results = client.get("/api/search?q=free+buy").json()["results"]
    assert [(r["type"], r["id"], r["list_id"]) for r in results] == [("item", item, lst)]


def test_unarchived_board_gets_into_the_index(client):
    """The first index build left archived boards out."""
    shown = _post(client, "boards/", name="Shown board")["id"]
    old = _post(client, "boards/", name="Old board")["id"]
    client.patch(f"/api/boards/{old}", json={"archived": True})
    conn = database.get_connection()
    conn.execute("DELETE FROM search_index WHERE entity_id = ?", (old,))
    conn.commit()
    client.patch(f"/api/boards/{old}", json={"archived": False})
    results = client.get("/api/search?q=board").json()["results"]
    assert {r["id"] for r in results} == {shown, old}
