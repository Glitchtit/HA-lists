"""Unit tests for ha_lists service-layer pure helpers + poll loop."""

from __future__ import annotations

import asyncio
import pytest

from services import match_board_cards, resolve_list_id, resolve_item_id


LISTS = [
    {"id": 1, "name": "Groceries"},
    {"id": 2, "name": "Birthday party"},
    {"id": 3, "name": "Work"},
]

ITEMS = [
    {"id": 10, "title": "Milk"},
    {"id": 11, "title": "Plan birthday party"},
    {"id": 12, "title": "Eggs"},
]

PERSONS = [
    {"entity_id": "person.thomas", "name": "Thomas", "active": True},
    {"entity_id": "person.anniina", "name": "Anniina", "active": True},
]


def test_resolve_list_id_exact():
    assert resolve_list_id("Groceries", LISTS) == 1


def test_resolve_list_id_case_and_whitespace_insensitive():
    assert resolve_list_id("  groceries ", LISTS) == 1


def test_resolve_list_id_not_found_lists_options():
    with pytest.raises(ValueError) as exc:
        resolve_list_id("Nope", LISTS)
    msg = str(exc.value)
    assert "Nope" in msg
    assert "Groceries" in msg  # surfaces available names for the agent


def test_resolve_list_id_ambiguous():
    dupes = [{"id": 1, "name": "Work"}, {"id": 2, "name": "work"}]
    with pytest.raises(ValueError) as exc:
        resolve_list_id("work", dupes)
    assert "matches" in str(exc.value).lower()


def test_resolve_item_id_exact():
    assert resolve_item_id("Eggs", ITEMS) == 12


def test_resolve_item_id_case_insensitive():
    assert resolve_item_id("plan BIRTHDAY party", ITEMS) == 11


def test_resolve_item_id_not_found():
    with pytest.raises(ValueError) as exc:
        resolve_item_id("Bananas", ITEMS)
    assert "Bananas" in str(exc.value)


from services import job_is_done, job_failed, extract_job_result


def test_job_is_done_true_only_when_done():
    assert job_is_done({"status": "done"}) is True
    assert job_is_done({"status": "running"}) is False
    assert job_is_done({"status": "error"}) is False
    assert job_is_done({}) is False


def test_job_failed_true_on_error():
    assert job_failed({"status": "error"}) is True
    assert job_failed({"status": "done"}) is False
    assert job_failed({"status": "running"}) is False


def test_extract_job_result_returns_result_payload():
    task = {"status": "done", "result": {"item_id": 5, "subtasks": ["a", "b"]}}
    assert extract_job_result(task) == {"item_id": 5, "subtasks": ["a", "b"]}


def test_extract_job_result_none_when_missing():
    assert extract_job_result({"status": "done"}) is None
    assert extract_job_result({"status": "done", "result": None}) is None


from services import poll_job


@pytest.mark.asyncio
async def test_poll_job_returns_when_done():
    calls = {"n": 0}
    states = [
        {"status": "running"},
        {"status": "running"},
        {"status": "done", "result": {"ok": True}},
    ]

    async def fake_get(task_id):
        i = min(calls["n"], len(states) - 1)
        calls["n"] += 1
        return states[i]

    async def no_sleep(_seconds):
        return None

    job = await poll_job(
        fake_get, "abc", timeout=45.0, interval=1.5, sleep=no_sleep
    )
    assert job["status"] == "done"
    assert calls["n"] == 3  # polled running, running, then done


@pytest.mark.asyncio
async def test_poll_job_returns_on_error():
    async def fake_get(task_id):
        return {"status": "error", "error": "boom"}

    async def no_sleep(_seconds):
        return None

    job = await poll_job(fake_get, "abc", timeout=45.0, interval=1.5, sleep=no_sleep)
    assert job["status"] == "error"


@pytest.mark.asyncio
async def test_poll_job_returns_last_seen_on_timeout():
    # Always running → loop must give up once the (fake) clock passes timeout.
    clock = {"t": 0.0}

    async def fake_get(task_id):
        return {"status": "running"}

    async def fake_sleep(seconds):
        clock["t"] += seconds  # advance the injected clock instead of waiting

    job = await poll_job(
        fake_get,
        "abc",
        timeout=5.0,
        interval=1.5,
        sleep=fake_sleep,
        monotonic=lambda: clock["t"],
    )
    assert job["status"] == "running"  # last-seen state returned, no exception


# ── Voice-assistant hardening ────────────────────────────────────────────────

import services as _svc  # noqa: E402
from types import SimpleNamespace  # noqa: E402


def _handlers(monkeypatch, coords, lists=(), posts=None):
    handlers = {}
    hass = SimpleNamespace(services=SimpleNamespace(
        has_service=lambda d, s: False,
        async_register=lambda d, name, handler, **kw: handlers.__setitem__(name, handler),
    ))

    async def refresh():
        return None

    async def fetch(coord):
        return list(lists)

    async def post(coord, path, payload):
        posts.append((path, payload))
        return {"id": 1}

    monkeypatch.setattr(_svc, "_coordinators",
                        lambda hass: [SimpleNamespace(
                            data={"persons": PERSONS}, async_request_refresh=refresh)] * coords)
    monkeypatch.setattr(_svc, "_fetch_lists", fetch)
    monkeypatch.setattr(_svc, "_post_json", post)
    _svc.async_register_services(hass)
    return handlers


def test_add_item_with_lists_not_set_up_is_an_error(monkeypatch):
    handlers = _handlers(monkeypatch, coords=0)
    with pytest.raises(_svc.HomeAssistantError, match="not set up"):
        asyncio.run(handlers["add_item"](SimpleNamespace(data={"list": "Todo", "title": "x"})))


def test_create_list_that_exists_makes_no_duplicate(monkeypatch):
    posts = []
    handlers = _handlers(monkeypatch, coords=1, lists=[{"id": 4, "name": "Groceries "}], posts=posts)
    result = asyncio.run(handlers["create_list"](SimpleNamespace(data={"name": "groceries"})))
    assert result["status"] == "already_exists"
    assert posts == []


def test_a_refusal_carries_the_add_on_reason():
    import httpx

    request = httpx.Request("POST", "http://lists/api/items/")
    response = httpx.Response(422, json={"detail": "due_at is not a date"}, request=request)
    err = httpx.HTTPStatusError("422", request=request, response=response)
    assert "due_at is not a date" in str(_svc._failure(err))


def test_is_recent_reads_sqlite_utc_timestamps():
    from datetime import datetime, timezone

    from services import is_recent

    now = datetime(2026, 11, 21, 12, 0, tzinfo=timezone.utc)
    assert is_recent("2026-11-21 11:30:00", now)
    assert not is_recent("2026-11-21 10:30:00", now)
    assert not is_recent(None, now)


# ── Reading and ticking off tasks by voice ──────────────────────────────────

_ITEMS = [
    {"id": 7, "list_id": 3, "title": "Buy stamps", "status": "open", "assigned_to": None, "notes": ""},
    {"id": 8, "title": "Old thing", "status": "archived"},
]


def _item_handlers(monkeypatch, gets, posts):
    async def get(coord, path, params=None):
        gets.append(params)
        return [i for i in _ITEMS if params.get("status") in (None, i["status"])]

    monkeypatch.setattr(_svc, "_get_json", get)
    return _handlers(monkeypatch, coords=1, lists=[{"id": 3, "name": "Thomas"}], posts=posts)


def test_complete_item_ticks_off_the_open_task_by_title(monkeypatch):
    gets, posts = [], []
    handlers = _item_handlers(monkeypatch, gets, posts)
    call = SimpleNamespace(data={"list": "thomas", "item": "buy STAMPS"})
    result = asyncio.run(handlers["complete_item"](call))
    assert gets == [{"list_id": 3, "status": "open"}]
    assert posts == [("/api/items/7/complete", {})]
    assert result["status"] == "completed"


def test_complete_item_unknown_title_names_the_tasks(monkeypatch):
    posts = []
    handlers = _item_handlers(monkeypatch, [], posts)
    call = SimpleNamespace(data={"list": "Thomas", "item": "stamps"})
    with pytest.raises(_svc.ServiceValidationError, match="Buy stamps"):
        asyncio.run(handlers["complete_item"](call))
    assert posts == []


def test_get_items_reads_open_tasks_and_never_archived(monkeypatch):
    gets = []
    handlers = _item_handlers(monkeypatch, gets, [])
    assert asyncio.run(handlers["get_items"](SimpleNamespace(data={"list": "Thomas"})))["items"] == [
        {"title": "Buy stamps", "list": "Thomas", "status": "open"}
    ]
    everything = asyncio.run(handlers["get_items"](
        SimpleNamespace(data={"list": "Thomas", "include_completed": True})))
    assert gets[-1] == {"list_id": 3}
    assert [i["title"] for i in everything["items"]] == ["Buy stamps"]


def test_a_persons_list_is_their_assigned_tasks_across_lists(monkeypatch):
    gets = []
    handlers = _item_handlers(monkeypatch, gets, [])
    result = asyncio.run(handlers["get_items"](SimpleNamespace(data={"assigned_to": "Thomas"})))
    assert gets == [{"assigned_to": "person.thomas", "status": "open"}]
    assert result["items"][0]["list"] == "Thomas"


def test_get_items_needs_a_list_or_a_person(monkeypatch):
    handlers = _item_handlers(monkeypatch, [], [])
    with pytest.raises(_svc.ServiceValidationError, match="assigned_to"):
        asyncio.run(handlers["get_items"](SimpleNamespace(data={})))


def test_get_items_unknown_person_names_the_people_and_makes_no_request(monkeypatch):
    gets = []
    handlers = _item_handlers(monkeypatch, gets, [])
    with pytest.raises(_svc.ServiceValidationError, match="Thomas"):
        asyncio.run(handlers["get_items"](SimpleNamespace(data={"assigned_to": "Mum"})))
    assert gets == []


# ── resolve_person (replaces the old person_id guess) ────────────────────────


def test_resolve_person_by_name():
    assert _svc.resolve_person("Thomas", PERSONS) == "person.thomas"


def test_resolve_person_by_entity_id():
    assert _svc.resolve_person("person.anniina", PERSONS) == "person.anniina"


def test_resolve_person_ignores_case_and_whitespace():
    assert _svc.resolve_person(" THOMAS ", PERSONS) == "person.thomas"


def test_resolve_person_unknown_name_lists_the_people():
    with pytest.raises(ValueError) as exc:
        _svc.resolve_person("Mum", PERSONS)
    msg = str(exc.value)
    assert "Thomas" in msg
    assert "Anniina" in msg


def test_resolve_person_unknown_entity_id_is_unknown_too():
    with pytest.raises(ValueError):
        _svc.resolve_person("person.bob", PERSONS)


BOXES = {
    "board": {"id": 3, "name": "Boxes"},
    "nodes": [
        {"id": 26, "kind": "group", "title": "Storage Unit", "body": "", "parent_group_id": None},
        {"id": 27, "kind": "card", "title": "Box 5", "body": "Gingerbread shapes", "parent_group_id": 26},
        {"id": 29, "kind": "card", "title": "Box 6", "body": "Coffee brewer, candles", "parent_group_id": 26},
        {"id": 32, "kind": "image", "title": "box 6.jpg", "body": "", "parent_group_id": None},
    ],
}


def test_board_card_by_name_ignores_punctuation_and_other_numbers():
    assert match_board_cards("box #6", [BOXES]) == [
        {"board": "Boxes", "group": "Storage Unit", "title": "Box 6", "text": "Coffee brewer, candles"}
    ]


def test_board_card_by_a_word_in_its_text():
    assert [c["title"] for c in match_board_cards("coffee", [BOXES])] == ["Box 6"]


def test_board_or_group_name_returns_all_its_cards():
    assert len(match_board_cards("storage unit", [BOXES])) == 2
    assert len(match_board_cards("Boxes", [BOXES])) == 2


def test_board_search_with_no_words_matches_nothing():
    assert match_board_cards("#", [BOXES]) == []


# ── AI services: a wrong list or item name is a validation error (WRE-736) ──

@pytest.mark.parametrize("service,data", [
    ("breakdown_item", {"list": "Groseries", "item": "Milk"}),
    ("compile_braindump", {"list": "Groseries", "brain_dump": "milk, eggs"}),
])
def test_ai_service_unknown_list_is_a_validation_error_naming_the_lists(monkeypatch, service, data):
    handlers = _handlers(monkeypatch, coords=1, lists=[{"id": 1, "name": "Groceries"}], posts=[])
    with pytest.raises(_svc.ServiceValidationError, match="Groceries"):
        asyncio.run(handlers[service](SimpleNamespace(data=data)))


def test_breakdown_unknown_item_is_a_validation_error_naming_the_items(monkeypatch):
    handlers = _handlers(monkeypatch, coords=1, lists=[{"id": 1, "name": "Groceries"}], posts=[])

    async def get(coord, path, params=None):
        return [{"id": 10, "title": "Milk"}]

    monkeypatch.setattr(_svc, "_get_json", get)
    with pytest.raises(_svc.ServiceValidationError, match="Milk"):
        asyncio.run(handlers["breakdown_item"](SimpleNamespace(data={"list": "Groceries", "item": "Mlik"})))


def test_compile_returns_only_the_items_it_added(monkeypatch):
    handlers = _handlers(monkeypatch, coords=1, lists=[{"id": 1, "name": "Moving"}], posts=[])

    async def post(coord, path, payload):
        return {"task_id": "t1"}

    async def get(coord, path, params=None):
        if path == "/api/ai/jobs/t1":
            return {"status": "done", "result": {"list_id": 1, "items": [
                {"id": 50, "title": "Pack books"}, {"id": 51, "title": "Call movers"}]}}
        if path == "/api/items/":
            # What GET /api/items/?list_id=1 returns: every item on the list, any status.
            return [
                {"id": 3, "title": "Cancel internet", "status": "completed"},
                {"id": 4, "title": "Old idea", "status": "archived"},
                {"id": 50, "title": "Pack books", "status": "open"},
                {"id": 51, "title": "Call movers", "status": "open"},
            ]
        raise AssertionError(path)

    monkeypatch.setattr(_svc, "_post_json", post)
    monkeypatch.setattr(_svc, "_get_json", get)
    result = asyncio.run(handlers["compile_braindump"](
        SimpleNamespace(data={"list": "Moving", "brain_dump": "pack books, call movers"})))
    assert [i["title"] for i in result["items"]] == ["Pack books", "Call movers"]


# ── Repeat titles: the weekly "Milk", ticked off more than once ──────────────

GROCERIES = [{"id": 1, "name": "Groceries"}]
# What GET /api/items/?list_id=1[&status=...] holds after two weeks of shopping.
MILK_ROWS = [
    {"id": 9, "list_id": 1, "title": "Milk", "status": "completed",
     "completed_at": "2026-12-17 09:00:00"},                                        # this week
    # last week — deliberately LAST, so picking by list order instead of by date fails.
    {"id": 3, "list_id": 1, "title": "Milk", "status": "completed",
     "completed_at": "2026-12-10 09:00:00"},
    {"id": 5, "list_id": 1, "title": "Plan party", "status": "completed"},
    {"id": 12, "list_id": 1, "title": "Plan party", "status": "open"},
]


def _milk_get(monkeypatch):
    async def get(coord, path, params=None):
        params = params or {}
        if path == "/api/items/":
            return [r for r in MILK_ROWS if r["list_id"] == params.get("list_id")
                    and ("status" not in params or r["status"] == params["status"])]
        if path.startswith("/api/ai/jobs/"):
            return {"status": "done", "result": {}}
        if path == "/api/subtasks/":
            return []
        raise AssertionError(path)
    monkeypatch.setattr(_svc, "_get_json", get)


def test_reopen_item_with_a_title_completed_twice_reopens_the_newest(monkeypatch):
    posts = []
    handlers = _handlers(monkeypatch, coords=1, lists=GROCERIES, posts=posts)
    _milk_get(monkeypatch)
    call = SimpleNamespace(data={"list": "Groceries", "item": "Milk"})
    asyncio.run(handlers["reopen_item"](call))
    assert posts == [("/api/items/9/reopen", {})]


def test_breakdown_ignores_completed_item_with_same_title(monkeypatch):
    posts = []
    handlers = _handlers(monkeypatch, coords=1, lists=GROCERIES, posts=posts)
    _milk_get(monkeypatch)

    async def post(coord, path, payload):
        posts.append((path, payload))
        return {"task_id": "t1"}
    monkeypatch.setattr(_svc, "_post_json", post)
    call = SimpleNamespace(data={"list": "Groceries", "item": "Plan party"})
    asyncio.run(handlers["breakdown_item"](call))
    assert posts[0] == ("/api/ai/breakdown", {"item_id": 12})


def test_complete_item_with_two_open_items_of_the_same_title_still_asks(monkeypatch):
    rows = [
        {"id": 3, "list_id": 1, "title": "Milk", "status": "open"},
        {"id": 9, "list_id": 1, "title": "Milk", "status": "open"},
    ]

    async def get(coord, path, params=None):
        params = params or {}
        return [r for r in rows if r["list_id"] == params.get("list_id")
                and ("status" not in params or r["status"] == params["status"])]
    monkeypatch.setattr(_svc, "_get_json", get)
    posts = []
    handlers = _handlers(monkeypatch, coords=1, lists=GROCERIES, posts=posts)
    call = SimpleNamespace(data={"list": "Groceries", "item": "Milk"})
    with pytest.raises(_svc.ServiceValidationError, match="be more specific"):
        asyncio.run(handlers["complete_item"](call))
    assert posts == []


# ── Undo, archived lists, blank people ───────────────────────────────────────


def _undo_list(monkeypatch, item_ages):
    """Undo list 5, made just now, holding one item per age (in minutes)."""
    from datetime import datetime, timedelta, timezone

    def stamp(minutes):
        return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%d %H:%M:%S")

    async def get(coord, path, params=None):
        if path == "/api/lists/5":
            return {"id": 5, "name": "Trip", "created_at": stamp(5)}
        assert (path, params) == ("/api/items/", {"list_id": 5})
        return [{"id": n, "title": f"Task {n}", "status": "completed", "created_at": stamp(age)}
                for n, age in enumerate(item_ages)]

    deleted = []

    class Client:
        def __init__(self, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def delete(self, url):
            deleted.append(url)
            return _svc.httpx.Response(204, request=_svc.httpx.Request("DELETE", url))

    handlers = _handlers(monkeypatch, coords=1)
    coord = _svc._coordinators(None)[0]
    coord.addon_url = "http://addon"
    monkeypatch.setattr(_svc, "_coordinators", lambda hass: [coord])
    monkeypatch.setattr(_svc, "_get_json", get)
    monkeypatch.setattr(_svc.httpx, "AsyncClient", Client)
    return handlers["undo"](SimpleNamespace(data={"list_id": 5})), deleted


def test_undo_list_refuses_when_an_older_item_was_moved_into_it(monkeypatch):
    undo, deleted = _undo_list(monkeypatch, [3, 600])
    with pytest.raises(_svc.ServiceValidationError, match="Trip.*Task 1"):
        asyncio.run(undo)
    assert deleted == []


def test_undo_list_with_only_new_items_deletes_it(monkeypatch):
    undo, deleted = _undo_list(monkeypatch, [3, 2])
    assert asyncio.run(undo) == {"removed": "Trip", "kind": "list"}
    assert deleted == ["http://addon/api/lists/5"]


def test_get_items_by_person_leaves_out_archived_lists(monkeypatch):
    handlers = _handlers(monkeypatch, coords=1, lists=[{"id": 3, "name": "Home"}])

    async def get(coord, path, params=None):
        return [{"id": 1, "list_id": 3, "title": "Bins", "status": "open"},
                {"id": 2, "list_id": 4, "title": "Book hotel", "status": "open"}]

    monkeypatch.setattr(_svc, "_get_json", get)
    result = asyncio.run(handlers["get_items"](SimpleNamespace(data={"assigned_to": "Thomas"})))
    assert [i["title"] for i in result["items"]] == ["Bins"]


@pytest.mark.parametrize("blank", ["", "  "])
def test_blank_person_means_nobody(monkeypatch, blank):
    gets, posts = [], []
    handlers = _item_handlers(monkeypatch, gets, posts)
    asyncio.run(handlers["add_item"](
        SimpleNamespace(data={"list": "Thomas", "title": "Eggs", "assigned_to": blank})))
    assert posts == [("/api/items/", {"title": "Eggs", "list_id": 3})]
    asyncio.run(handlers["get_items"](SimpleNamespace(data={"list": "Thomas", "assigned_to": blank})))
    assert gets == [{"status": "open", "list_id": 3}]


@pytest.mark.parametrize("name", ["strings.json", "translations/en.json"])
def test_the_already_configured_abort_has_a_text(name):
    import json
    from pathlib import Path

    texts = json.loads((Path(__file__).parents[1] / name).read_text())
    assert texts["config"]["abort"]["already_configured"]
