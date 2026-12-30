"""Random work by two people and the integration, with undo and redo in between.

An independent record of what each step found and wrote decides what an undo
may touch, so nothing here depends on how undo.py does it.
"""

import os
import random

import pytest

import database
import undo
from routers._wikilinks import extract_wikilinks
from routers.boards import sweep_media

IGNORED = {"updated_at", "viewport"}
WORDS = ["Milk", "Plan", "Åbo", "a|b", "[[Plan]]", "![[Milk]] #idea", "", "x\n\ty", "“quoted”", "0.1"]


def state(conn):
    return {
        (t, *(r[c] for c in keys)): {k: r[k] for k in r.keys() if k not in IGNORED}
        for t in undo.TABLES for keys in [undo.primary_key(conn, t)]
        for r in conn.execute(f"SELECT * FROM {t}")
    }


def check(conn, media):
    assert not conn.in_transaction
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    index = sorted(tuple(r) for r in conn.execute("SELECT entity_type, entity_id, board_id, title, body FROM search_index"))
    assert index == sorted(tuple(r) for r in conn.execute(
        """SELECT 'board', id, id, name, '' FROM boards
           UNION ALL SELECT 'note', id, NULL, title, body FROM notes
           UNION ALL SELECT 'list', id, NULL, name, '' FROM lists
           UNION ALL SELECT 'item', id, NULL, title, notes FROM items
           UNION ALL SELECT 'card', id, board_id, title, body FROM board_nodes WHERE kind = 'card'
           UNION ALL SELECT 'table', id, NULL, name,
                 (SELECT group_concat(atom, ' ') FROM json_tree(cells) WHERE atom <> '') FROM tables"""))
    links = {(n["id"], t.lower(), k) for n in conn.execute("SELECT id, body FROM notes") for t, k in extract_wikilinks(n["body"])}
    assert {(s, t.lower(), k) for s, t, k in conn.execute("SELECT * FROM note_links")} == links
    used = {(str(r[0]), r[1]) for r in conn.execute("SELECT board_id, media_filename FROM board_nodes WHERE media_filename IS NOT NULL")}
    on_disk = {(d.name, f.name) for d in media.iterdir() for f in d.iterdir()} if media.exists() else set()
    assert used <= on_disk
    return on_disk == used


class Work:
    """One random request at a time; `ids` are of things that exist now."""

    def __init__(self, client, conn, rnd):
        self.client, self.conn, self.rnd = client, conn, rnd

    def pick(self, table, where="1"):
        ids = [r[0] for r in self.conn.execute(f"SELECT id FROM {table} WHERE {where} ORDER BY id")]
        if self.rnd.random() < 0.7:
            ids = ids[:2]  # so that people get in each other's way
        return self.rnd.choice(ids) if ids else 10**6

    def request(self):
        rnd, pick = self.rnd, self.pick
        word = rnd.choice(WORDS)
        name = f"{word} {rnd.randrange(9)}"
        maybe = lambda table: rnd.choice([None, pick(table)])  # noqa: E731
        board = pick("boards")
        node = pick("board_nodes", f"board_id = {board}")
        group = rnd.choice([None, pick("board_nodes", f"board_id = {board} AND kind = 'group'")])
        kind, plural = rnd.choice([("list", "lists"), ("note", "notes"), ("board", "boards"), ("table", "tables")])
        x = rnd.random() * 1e4
        return rnd.choices([
            ("POST", "/folders/", {"name": name}),
            ("PATCH", f"/folders/{pick('folders')}", rnd.choice([{"name": name}, {"folder_note_id": maybe("notes")}])),
            ("DELETE", f"/folders/{pick('folders')}", None),
            ("POST", f"/folders/{pick('folders')}/duplicate", None),
            ("POST", f"/{plural}/", {"name": name, "title": name, "folder_id": maybe("folders")}),
            ("PATCH", f"/{plural}/{pick(plural)}", {"folder_id": maybe("folders")}),
            ("PATCH", f"/{plural}/{pick(plural)}", {"name": name, "title": name}),
            ("DELETE", f"/{plural}/{pick(plural)}", None),
            ("POST", f"/{plural}/{pick(plural)}/duplicate", None),
            ("POST", "/items/", {"list_id": pick("lists"), "title": name, "notes": word}),
            ("PATCH", f"/items/{pick('items')}", rnd.choice(
                [{"title": name}, {"notes": word}, {"list_id": pick("lists")}, {"sort_order": rnd.randrange(9)}])),
            ("POST", f"/items/{pick('items')}/{rnd.choice(['complete', 'reopen', 'duplicate'])}", None),
            ("DELETE", f"/items/{pick('items')}", None),
            (rnd.choice(["POST", "DELETE"]), f"/items/{pick('items')}/tags/{rnd.choice('abc')}", None),
            (rnd.choice(["PATCH", "DELETE"]), f"/tags/{pick('tags')}", {"name": rnd.choice("abcd")}),
            ("POST", "/subtasks/", {"item_id": pick("items"), "title": name}),
            ("POST", f"/subtasks/{pick('subtasks')}/toggle", None),
            ("DELETE", f"/subtasks/{pick('subtasks')}", None),
            ("TYPE", f"/notes/{pick('notes')}", {"body": name + word}),
            ("PATCH", f"/notes/{pick('notes')}", {"body": name + word}),
            ("POST", f"/notes/{pick('notes')}/aliases", {"alias": word or "alias"}),
            ("POST", "/notes/tags/rename", {"old": "idea", "new": "idea"[:rnd.randrange(2, 5)]}),
            ("CELLS", f"/tables/{pick('tables')}/data", {"cells": [[name, word]], "col_widths": [90, 90]}),
            ("POST", f"/boards/{board}/nodes", {
                "kind": rnd.choice(["card", "group"]), "title": name, "body": word, "x": x, "parent_group_id": group}),
            ("POST", f"/boards/{board}/nodes", {"kind": kind, "ref_id": pick(plural)}),
            ("IMAGE", f"/boards/{board}", {"parent_group_id": group}),
            ("COPY", f"/boards/{board}/nodes", None),
            ("PATCH", f"/boards/{board}/nodes/{node}", rnd.choice(
                [{"body": word}, {"x": x}, {"parent_group_id": group}, {"height": x, "auto_height": False}])),
            ("DELETE", f"/boards/{board}/nodes/{node}", None),
            ("POST", f"/boards/{board}/nodes/{group}/translate", {"dx": x, "dy": 0.1}),
            ("POST", f"/boards/{board}/edges", {
                "source_node_id": node, "target_node_id": pick("board_nodes", f"board_id = {board}")}),
            ("DELETE", f"/boards/{board}/edges/{pick('board_edges')}", None),
            ("PATCH", f"/boards/{board}/viewport", {"x": x, "y": 1, "zoom": 1}),
        ], weights=[1, 2, 1, .3, 3, 3, 3, 2, .5, 6, 8, 3, 3, 4, 1, 3, 2, 1, 2, 6, 1, 1, 2, 8, 3, 4, 2, 8, 4, 2, 4, 1, 1])[0]

    def do(self, step):
        method, url, body = self.request()
        while method == "DELETE" and self.rnd.random() < 0.5:  # or soon there is nothing left
            method, url, body = self.request()
        if step and method in ("TYPE", "CELLS"):
            step += "-typing"  # never part of an action
        headers = {undo.HEADER: step} if step else {}
        if method == "TYPE":
            note = self.client.get(f"/api{url}")
            method, body = "PATCH", {**body, "base_body": note.json().get("body", "")}
        elif method == "CELLS":
            method, body = "PUT", {**body, "rev": self.client.get(f"/api{url[:-5]}").json().get("rev", 1)}
        elif method == "IMAGE":
            r = self.client.post(f"/api{url}/attachments", files={"file": ("a.png", os.urandom(4), "image/png")})
            method, url, body = "POST", f"{url}/nodes", {**body, "kind": "image", "media_filename": r.json().get("filename")}
        elif method == "COPY":  # a picture of any board, or one that was cut
            row = self.conn.execute("SELECT board_id, media_filename FROM board_nodes WHERE media_filename IS NOT NULL"
                                    " ORDER BY id DESC LIMIT 1").fetchone() or (1, "x")
            method, body = "POST", {"kind": "image", "media_board_id": row[0], "media_filename": row[1]}
        r = self.client.request(method, f"/api{url}", json=body, headers=headers)
        assert r.status_code < 500, (method, url, body, r.text)
        return r


@pytest.mark.parametrize("seed", range(16))
def test_random_work_of_two_people(client, tmp_db, tmp_path, monkeypatch, seed):
    rnd = random.Random(seed)
    conn, media = tmp_db, tmp_path / "board_media"
    work = Work(client, conn, rnd)
    for i in (1, 2, 3):
        for url, body in (
            ("/folders/", {}), ("/lists/", {"folder_id": i}), ("/notes/", {"folder_id": i, "body": "[[Plan]] #idea"}),
            ("/boards/", {"folder_id": i}), ("/tables/", {}), ("/items/", {"list_id": i}), ("/items/1/tags/a", {}),
            ("/boards/1/nodes", {"kind": "group"}), ("/boards/1/nodes", {"kind": "card"}),
        ):
            assert client.post(f"/api{url}", json={"name": f"Start {i}", "title": f"Start {i}", **body}).status_code < 300
    before = state(conn)
    wrote = {}         # step -> {(row, column): value it left}
    old = {}           # step -> {(row, column): value it replaced, row: what it deleted}
    around = {}        # step -> state before and after it
    stacks = {who: ([], []) for who in "AB"}  # done, undone
    counts = {200: 0, 409: 0, 404: 0}

    def note_changes(step, now):
        """Record what `step` did."""
        mine, left = old.setdefault(step, {}), wrote.setdefault(step, {})
        for key in before.keys() | now.keys():
            was, new = before.get(key), now.get(key)
            if was == new:
                continue
            for col in (was or new):
                if was is None or new is None or was[col] != new[col]:
                    if was is not None and ((key, col) not in left or left[key, col] != was[col]):
                        mine[key, col] = was[col]
                    if new is not None:
                        left[key, col] = new[col]
            if new is None:
                mine[key] = {c: mine.get((key, c), v) for c, v in was.items()}

    for n in range(150):
        who = rnd.choice("AB")
        done, undone = stacks[who]
        action = rnd.random()
        if action < 0.62 or not (done or undone):
            step = f"{who}-{seed}-step-{n:010}" if rnd.random() < 0.85 else None
            if step and done and rnd.random() < 0.15 and done[-1].startswith(who):
                step = done[-1]  # another request of the same action
            r = work.do(step)
            now = state(conn)
            recorded = r.headers.get(undo.HEADER)
            assert recorded in (None, step)
            if step and now != before and not recorded:
                # Only typing is left out.
                assert {k[0] for k in before.keys() | now.keys() if before.get(k) != now.get(k)} <= {"notes", "tables"}
            if recorded and step not in done:
                done.append(step)
                undone.clear()
                around[step] = [before, now]
            elif recorded:
                known = around[step]
                around[step] = [known[0], now] if known and known[1] == before else None
            note_changes(step if recorded else f"other-{n}", now)
        else:
            stack, other = (done, undone) if done and (action < 0.86 or not undone) else (undone, done)
            step = stack.pop(-1 if rnd.random() < 0.8 else rnd.randrange(len(stack)))
            r = client.post(f"/api/undo/{step}")
            now = state(conn)
            counts[r.status_code] += 1
            expected = around.get(step)
            if expected and expected[1] == before and expected[0] != before:
                assert r.status_code == 200, r.text  # nothing in between
                assert now == expected[0]
            if r.status_code != 200:
                assert now == before
            else:
                reverse = r.json()["step"]
                for key in before.keys() | now.keys():
                    was, new = before.get(key), now.get(key)
                    if was and new:
                        for c in was:
                            if was[c] != new[c]:
                                assert was[c] == wrote[step][key, c], (key, c)
                                # A folder or group that is gone by now: none instead.
                                assert new[c] == old[step][key, c] or new[c] is None
                    elif was:
                        assert key not in old[step] and was == {c: wrote[step][key, c] for c in was}
                    elif new:
                        assert all(new[c] == v or new[c] is None and c.endswith(("_id", "assigned_to"))
                                   for c, v in old[step][key].items()), (new, old[step][key])
                other.append(reverse)
                around[reverse] = [before, now]
                note_changes(reverse, now)
        check(conn, media)
        before = now
        if n % 40 == 39:  # the add-on restarts
            database.close_connection()
            database.initialize()
            conn = work.conn = database.get_connection()
            undo.prune(conn)
            sweep_media(conn)
            assert state(conn) == before

    assert counts[200] > 10
    assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    conn.execute("UPDATE undo_steps SET at = at - 90000")
    conn.commit()
    for path in media.rglob("*.*"):
        os.utime(path, (1, 1))
    undo.prune(conn)
    sweep_media(conn)
    assert check(conn, media), "files left over"
    assert state(conn) == before
    assert conn.execute("SELECT count(*) FROM undo_log").fetchone()[0] == 0
