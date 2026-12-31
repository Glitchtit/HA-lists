"""Tables: CRUD, conflicting saves, search, board cards and the upgrade path."""

from __future__ import annotations

import sqlite3

import pytest

import database


def _new(client, name="Budget", **kw):
    r = client.post("/api/tables/", json={"name": name, **kw})
    assert r.status_code == 201
    return r.json()


def _save(client, table, cells, rev=None):
    return client.put(
        f"/api/tables/{table['id']}/data",
        json={"rev": rev or table["rev"], "cells": cells, "col_widths": [110] * len(cells[0])},
    )


def test_create_save_and_read_back(client):
    t = _new(client)
    assert all(len(row) == len(t["col_widths"]) for row in t["cells"])
    r = _save(client, t, [["Äpple", "=1+2"], ["", "3,5"]])
    assert r.status_code == 200 and r.json()["rev"] == t["rev"] + 1
    got = client.get(f"/api/tables/{t['id']}").json()
    assert got["cells"] == [["Äpple", "=1+2"], ["", "3,5"]]
    assert "cells" not in client.get("/api/tables/").json()[0]


def test_stale_save_is_refused_and_changes_nothing(client):
    t = _new(client)
    assert _save(client, t, [["first"]]).status_code == 200
    assert _save(client, t, [["second"]]).status_code == 409
    assert client.get(f"/api/tables/{t['id']}").json()["cells"] == [["first"]]
    assert _save(client, {"id": 999, "rev": 1}, [["x"]]).status_code == 404


@pytest.mark.parametrize("cells", [
    [["a", "b"], ["c"]],
    [["x"] * 51],
    [["x"]] * 1001,
    [["x" * 5001]],
])
def test_bad_grids_are_rejected(client, cells):
    assert _save(client, _new(client), cells).status_code == 422


def test_cell_formats(client):
    t = _new(client)
    assert t["formats"] == {}

    def save(formats, rev, cells=(("1", "2"), ("3", "4"))):
        body = {"rev": rev, "cells": cells, "col_widths": [110] * len(cells[0])}
        return client.put(f"/api/tables/{t['id']}/data", json=body | formats)

    look = {"0,1": {"bold": True, "num": "euro", "decimals": 0}, "1,0": {"fill": "red"}}
    assert save({"formats": look | {"2,0": {"bold": True}}}, 1).status_code == 200
    assert client.get(f"/api/tables/{t['id']}").json()["formats"] == look  # nothing outside the grid
    assert client.post(f"/api/tables/{t['id']}/duplicate").json()["formats"] == look
    assert save({}, 2).status_code == 200  # an older page leaves them alone
    assert client.get(f"/api/tables/{t['id']}").json()["formats"] == look
    for bad in ({"0,0": {"fill": "url(x)"}}, {"a": {}}, {"0,0": {"decimals": 11}}, {"0,0": {"bold": False}}):
        assert save({"formats": bad}, 3).status_code == 422
    assert save({"formats": {}}, 3).status_code == 200
    assert client.get(f"/api/tables/{t['id']}").json()["formats"] == {}


def test_rename_archive_and_folder(client):
    folder = client.post("/api/folders/", json={"name": "Home"}).json()
    t = _new(client, folder_id=folder["id"])
    assert client.patch(f"/api/tables/{t['id']}", json={"folder_id": 999}).status_code == 400
    r = client.patch(f"/api/tables/{t['id']}", json={"name": "Costs", "archived": True})
    assert r.json()["name"] == "Costs" and r.json()["rev"] == t["rev"]
    assert client.get("/api/tables/").json() == []
    assert len(client.get("/api/tables/?archived=true").json()) == 1
    client.delete(f"/api/folders/{folder['id']}")
    assert client.get(f"/api/tables/{t['id']}").json()["folder_id"] is None


def test_duplicate_alone_and_with_folder(client):
    folder = client.post("/api/folders/", json={"name": "Home"}).json()
    t = _new(client, folder_id=folder["id"])
    _save(client, t, [["kept"]])
    copy = client.post(f"/api/tables/{t['id']}/duplicate").json()
    assert copy["name"] == "Budget (copy)" and copy["cells"] == [["kept"]]
    client.delete(f"/api/tables/{copy['id']}")
    new_folder = client.post(f"/api/folders/{folder['id']}/duplicate").json()
    inside = [x for x in client.get("/api/tables/").json() if x["folder_id"] == new_folder["id"]]
    assert [x["name"] for x in inside] == ["Budget"]


def test_search_finds_cell_text_until_archived_or_deleted(client):
    def hits(q):
        return [(r["type"], r["id"]) for r in client.get(f"/api/search?q={q}").json()["results"]]

    t = _new(client)
    _save(client, t, [["Diesel", "42"]])
    assert hits("diesel") == [("table", t["id"])]
    assert hits("iese") == [("table", t["id"])]  # LIKE fallback
    assert hits("budget") == [("table", t["id"])]
    client.patch(f"/api/tables/{t['id']}", json={"archived": True})
    assert hits("diesel") == []
    client.patch(f"/api/tables/{t['id']}", json={"archived": False})
    client.delete(f"/api/tables/{t['id']}")
    assert hits("diesel") == []


def test_table_card_on_a_board(client):
    board = client.post("/api/boards/", json={"name": "B"}).json()
    url = f"/api/boards/{board['id']}"
    assert client.post(f"{url}/nodes", json={"kind": "table"}).status_code == 400
    assert client.post(f"{url}/nodes", json={"kind": "table", "ref_id": 9}).status_code == 400
    t = _new(client)
    r = client.post(f"{url}/nodes", json={"kind": "table", "ref_id": t["id"]})
    assert r.status_code == 201
    summary = client.get(url).json()["nodes"][0]["ref_summary"]
    assert summary == {"id": t["id"], "name": "Budget", "icon": "🧮"}
    client.delete(f"/api/tables/{t['id']}")
    assert client.get(url).json()["nodes"][0]["ref_summary"] is None


def test_upgrade_from_1_6_keeps_boards_intact(tmp_path, monkeypatch):
    """Adding the 'table' card kind rebuilds board_nodes."""
    path = str(tmp_path / "old.db")
    monkeypatch.setattr(database, "_conn", None)
    monkeypatch.setattr(database, "DB_PATH", path)
    with monkeypatch.context() as m:
        m.setattr(database, "SCHEMA", database.SCHEMA.replace(",'table')", ")"))
        m.setattr(database, "_migrate_board_nodes", lambda conn: None)
        database.initialize()
    conn = database.get_connection()
    conn.executescript(
        """INSERT INTO boards (id, name) VALUES (1, 'B');
           INSERT INTO board_nodes (id, board_id, kind, title, width, height, auto_height)
               VALUES (7, 1, 'card', 'sized', 320, 200, 0), (8, 1, 'card', 'auto', 240, 160, 1);
           INSERT INTO board_edges (board_id, source_node_id, target_node_id) VALUES (1, 7, 8);"""
    )
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO board_nodes (board_id, kind) VALUES (1, 'table')")
    database.close_connection()

    database.initialize()
    conn = database.get_connection()
    rows = conn.execute("SELECT id, height, auto_height FROM board_nodes ORDER BY id").fetchall()
    assert [tuple(r) for r in rows] == [(7, 200, 0), (8, 160, 1)]
    assert conn.execute("SELECT count(*) FROM board_edges").fetchone()[0] == 1
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    conn.execute("INSERT INTO board_nodes (board_id, kind) VALUES (1, 'table')")
    conn.execute("UPDATE board_nodes SET title = 'renamed' WHERE id = 7")
    found = conn.execute("SELECT entity_id FROM search_index WHERE search_index MATCH 'renamed'")
    assert [r[0] for r in found] == [7]
    database.close_connection()
