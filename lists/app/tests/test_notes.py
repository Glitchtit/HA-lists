"""HA-lists — note links, tags, renames and daily notes."""

from __future__ import annotations

import asyncio

import pytest

from routers._wikilinks import extract_wikilinks


def mk(c, title, body="", **extra):
    return c.post("/api/notes/", json={"title": title, "body": body, **extra}).json()["id"]


def body(c, nid):
    return c.get(f"/api/notes/{nid}").json()["body"]


def rename(c, nid, title):
    r = c.patch(f"/api/notes/{nid}", json={"title": title})
    assert r.status_code == 200, r.text


def archive(c, nid):
    c.patch(f"/api/notes/{nid}", json={"archived": True})


def tags_of(c, nid):
    return {t["tag"] for t in c.get("/api/notes/tags").json() if nid in t["note_ids"]}


# ── What counts as code ─────────────────────────────────────────────────────


@pytest.mark.parametrize("text, targets", [
    ("```npm i``` first\n\nsee [[A]]", ["A"]),           # inline code, not a fence
    ("```\n~~~\n[[no]]\n```\n[[A]]", ["A"]),              # the other character does not close
    ("````\n```\n[[no]]\n````\n[[A]]", ["A"]),            # nor does a shorter fence
    ("```\n``` js\n[[no]]\n```\n[[A]]", ["A"]),           # nor one with text after it
    ("~~~ `x`\n[[no]]\n~~~~\n[[A]]", ["A"]),              # tilde fences may have backticks
    ("```\n[[no]]", []),                                   # never closed: code to the end
    ("  - item\n    ```\r\n    [[no]]\r\n    ```\r\n[[A]]", ["A"]),
    ("``[[no]] ` [[no]]`` [[A]]", ["A"]),
    ("one ` tick [[A]]", ["A"]),
    ("- ```\n  [[no]]\n  ```\n[[A]]", ["A"]),             # opened on the list item's own line
    ("1. > ~~~\n   > [[no]]\n   > ~~~\n   > [[A]]", ["A"]),
    ("> ```\n> [[no]]\n[[A]]", ["A"]),                    # ends with its quote
    ("```\n> ```\n[[no]]\n```\n[[A]]", ["A"]),           # a quoted fence does not close this one
])
def test_links_in_code_are_ignored(text, targets):
    assert [t for t, _ in extract_wikilinks(text)] == targets


# ── Renaming a note ─────────────────────────────────────────────────────────


def test_rename_follows_an_archived_note_with_the_same_title(client):
    archive(client, mk(client, "Groceries", "old"))
    new = mk(client, "Groceries", "new")
    src = mk(client, "Src", "[[Groceries]]")
    rename(client, new, "Food")
    assert body(client, src) == "[[Food]]"


def test_rename_leaves_links_to_another_active_note(client):
    first = mk(client, "Groceries")
    mk(client, "Groceries")
    src = mk(client, "Src", "[[Groceries]]")
    rename(client, first, "Food")
    assert body(client, src) == "[[Groceries]]"


def test_rename_rewrites_exactly_what_the_parser_calls_a_link(client):
    src = mk(client, "Src", "```\n[[Foo]]\n```\n`[[Foo]]`\n[[ Foo ]] ![[Foo |x]] [[foo#Top|a [b]] [[Food]]")
    foo = mk(client, "Foo", "self [[Foo#Top]]")
    rename(client, foo, "Bar")
    assert body(client, src) == "```\n[[Foo]]\n```\n`[[Foo]]`\n[[Bar]] ![[Bar|x]] [[Bar#Top|a [b]] [[Food]]"
    assert body(client, foo) == "self [[Bar#Top]]"
    assert [b["note_id"] for b in client.get(f"/api/notes/{foo}/backlinks").json()] == [src, src]


@pytest.mark.parametrize("title", ["C# tips", "A|B", "[draft] Trip", "use `grep` well"])
def test_rename_to_a_title_no_link_can_hold_keeps_the_links_working(client, title):
    src = mk(client, "Src", "[[Foo]] [[foo|x]]")
    foo = mk(client, "Foo")
    rename(client, foo, title)
    assert body(client, src) == "[[Foo]] [[foo|x]]"
    assert client.get(f"/api/notes/{foo}/aliases").json() == ["Foo"]
    assert client.get(f"/api/notes/{src}/outgoing").json()[0]["note_id"] == foo
    assert [b["note_id"] for b in client.get(f"/api/notes/{foo}/backlinks").json()] == [src]
    # Such a note stays editable, and can be renamed again.
    assert client.patch(f"/api/notes/{foo}", json={"title": title, "body": "x"}).status_code == 200
    rename(client, foo, "Plain")
    assert client.get(f"/api/notes/{src}/outgoing").json()[0]["note_id"] == foo


def test_rename_to_such_a_title_adds_no_alias_when_nothing_links_to_it(client):
    foo = mk(client, "Foo")
    rename(client, foo, "C# tips")
    assert client.get(f"/api/notes/{foo}/aliases").json() == []


def test_rename_to_such_a_title_keeps_links_when_an_archived_note_has_the_old_one(client):
    archive(client, mk(client, "Foo", "old"))
    foo = mk(client, "Foo", "new")
    src = mk(client, "Src", "[[Foo]]")
    rename(client, foo, "C# tips")
    assert client.get("/api/notes/resolve", params={"title": "foo"}).json() == {"note_id": foo}
    assert client.get(f"/api/notes/{src}/outgoing").json()[0]["note_id"] == foo
    assert [b["note_id"] for b in client.get(f"/api/notes/{foo}/backlinks").json()] == [src]


def test_rename_from_such_a_title_repairs_links_that_used_it(client):
    src = mk(client, "Src", "[[C# tips]]")
    nid = mk(client, "C# tips")
    rename(client, nid, "C sharp")
    assert body(client, src) == "[[C sharp]]"


@pytest.mark.parametrize("title", ["", "  ", None])
def test_blank_title_is_refused_on_update(client, title):
    src = mk(client, "Src", "[[Foo]]")
    foo = mk(client, "Foo")
    r = client.patch(f"/api/notes/{foo}", json={"title": title, "body": "lost?"})
    assert r.status_code in (400, 422)
    assert client.get(f"/api/notes/{foo}").json()["title"] == "Foo"
    assert body(client, foo) == ""
    rename(client, foo, " Foo plan ")
    assert body(client, src) == "[[Foo plan]]"
    assert client.get(f"/api/notes/{foo}").json()["title"] == "Foo plan"


# ── Aliases ─────────────────────────────────────────────────────────────────


def test_links_through_an_alias_are_backlinks_not_unlinked_mentions(client):
    atlas = mk(client, "Project Atlas")
    client.post(f"/api/notes/{atlas}/aliases", json={"alias": "PA"})
    src = mk(client, "S", "x" * 200 + " [[PA]] aka [[Project Atlas]] or Project Atlas")
    only = mk(client, "T", "[[pa]] aka Project Atlas")
    back = client.get(f"/api/notes/{atlas}/backlinks").json()
    assert [b["note_id"] for b in back] == [src, only]   # one entry per note
    assert "[[PA]]" in back[0]["snippet"]
    assert client.get(f"/api/notes/{atlas}/unlinked_mentions").json() == []


def test_alias_that_is_another_notes_title_gives_no_backlinks(client):
    atlas = mk(client, "Project Atlas")
    client.post(f"/api/notes/{atlas}/aliases", json={"alias": "PA"})
    mk(client, "PA")
    mk(client, "S", "[[PA]]")
    assert client.get(f"/api/notes/{atlas}/backlinks").json() == []


# ── Daily note ──────────────────────────────────────────────────────────────


def test_opening_an_archived_daily_note_brings_it_back(client):
    day = {"date": "2026-12-30"}
    nid = client.post("/api/notes/daily", params=day).json()["id"]
    archive(client, nid)
    r = client.post("/api/notes/daily", params=day).json()
    assert (r["id"], r["archived"]) == (nid, False)
    assert [n["id"] for n in client.get("/api/notes/").json()] == [nid]


# ── Tags ────────────────────────────────────────────────────────────────────

TAGGED = (
    "#äiti (#Österbotten) **#home** #home-work #a/b #2026-plan\n"
    "[Go](#home) [x](https://x.fi/a_(b)#home) https://x.fi/?a=#home [[Foo #home]] [[#home]]\n"
    "`#home` issue #12\n~~~\n#home\n~~~\n```\n#home\n```\n"
)


def test_tags_found(client):
    nid = mk(client, "T", TAGGED)
    assert tags_of(client, nid) == {"äiti", "Österbotten", "home", "home-work", "a/b", "2026-plan"}


def test_tag_rename_changes_only_what_is_a_tag(client):
    nid = mk(client, "T", TAGGED)
    r = client.post("/api/notes/tags/rename", json={"old": "home", "new": "äiti"})
    assert r.json() == {"updated": 1}
    assert body(client, nid) == TAGGED.replace("**#home**", "**#äiti**")
    client.post("/api/notes/tags/rename", json={"old": "äiti", "new": "mamma"})
    assert body(client, nid) == TAGGED.replace("**#home**", "**#mamma**").replace("#äiti", "#mamma")


@pytest.mark.parametrize("new", ["12", "a b", "-x", "a#b"])
def test_tag_rename_refuses_what_would_not_be_a_tag(client, new):
    assert client.post("/api/notes/tags/rename", json={"old": "a", "new": new}).status_code == 400


@pytest.mark.parametrize("front, tags", [
    ("tags: home, work", {"home", "work"}),
    ("tags: [\"home\", '#work', 2026]", {"home", "work", "2026"}),
    ("tag: home", {"home"}),
    ("tags: # mine\n  - home\n\n  # note\n- 'work'\nother:\n  - no", {"home", "work"}),
    ("tags: home # not this\nauthor: home", {"home"}),
])
def test_frontmatter_tags_are_found_and_renamed(client, front, tags):
    nid = mk(client, "T", f"---\n{front}\n---\ntext")
    assert tags_of(client, nid) == tags
    client.post("/api/notes/tags/rename", json={"old": "home", "new": "hus"})
    assert body(client, nid) == f"---\n{front.replace('home', 'hus', 1)}\n---\ntext"
    assert tags_of(client, nid) == tags - {"home"} | {"hus"}


def test_tag_query_looks_at_every_note(client):
    for i in range(9):
        mk(client, f"Note {i}")
    nid = mk(client, "Zebra", "#rare")
    mk(client, "Zebra 2", "#rare")
    found = client.post("/api/notes/query", json={"tag": "rare", "limit": 1}).json()
    assert [n["id"] for n in found] == [nid]


# ── Undoing what Claude changed ─────────────────────────────────────────────


def test_a_change_that_cannot_be_undone_does_not_stop_the_others(client):
    from ai import chat, note_tools

    old = client.post("/api/folders/", json={"name": "Old"}).json()["id"]
    client.post("/api/folders/", json={"name": "New"})
    nid = mk(client, "N", "mine", folder_id=old)

    async def run():
        seen = {}
        return [await note_tools.run_tool(name, args, seen) for name, args in (
            ("read_note", {"id": nid}),
            ("rewrite_note", {"id": nid, "body": "AI"}),
            ("move_note", {"id": nid, "folder": "New"}),
        )]

    changes = [r["change"] for r in asyncio.run(run()) if "change" in r]
    chat._save({"id": "c", "title": "t", "messages": [], "turns": [
        {"id": "t", "status": "done", "changes": changes},
    ]})
    client.delete(f"/api/folders/{old}")

    url = "/api/ai/chats/c/turns/t/undo"
    r = client.post(url, json={})
    assert r.status_code == 200
    assert [x["status"] for x in r.json()["results"]] == ["failed", "undone"]
    assert body(client, nid) == "mine"

    # What was undone is remembered: trying again leaves newer text alone.
    client.patch(f"/api/notes/{nid}", json={"body": "newer"})
    again = client.post(url, json={"force": True}).json()["results"]
    assert [x["status"] for x in again] == ["failed"]
    assert body(client, nid) == "newer"
