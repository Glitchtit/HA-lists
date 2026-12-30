"""Lists – HA service handlers + agent-facing services.

Five services let an LLM/voice agent drive the Lists add-on:

  - ha_lists.create_list       (write)              POST /api/lists/
  - ha_lists.add_item          (write)              POST /api/items/
  - ha_lists.breakdown_item    (response: ONLY)     POST /api/ai/breakdown → poll → subtasks
  - ha_lists.compile_braindump (response: ONLY)     POST /api/ai/compile   → poll → items
  - ha_lists.find_lists        (response: ONLY)     GET  /api/lists/
  - ha_lists.get_items         (response: ONLY)     GET  /api/items/?list_id=
  - ha_lists.complete_item     (write)              POST /api/items/{id}/complete
  - ha_lists.reopen_item       (write)              POST /api/items/{id}/reopen
  - ha_lists.search_boards     (response: ONLY)     GET  /api/boards/ + /api/boards/{id}

Pure helpers (resolve_*/job parsing/poll loop) are unit-tested; handlers are
thin HTTP glue over the existing ListsCoordinator.addon_url, mirroring the
ha_storage services pattern.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable

import httpx
import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.util.ssl import get_default_context

from .const import DOMAIN
from .coordinator import ListsCoordinator

_LOGGER = logging.getLogger(__name__)

# Bounded poll budget for async AI jobs.
JOB_TIMEOUT_S = 45.0
JOB_POLL_INTERVAL_S = 1.5


# ── Pure helpers (unit-tested, no HTTP / no HA) ──────────────────────────────


def resolve_list_id(name: str, lists: list[dict]) -> int:
    """Resolve a list name to its id (case-insensitive, trimmed).

    Raises ValueError (agent-friendly) on no match or ambiguous match.
    """
    needle = (name or "").strip().lower()
    matches = [l for l in lists if str(l.get("name", "")).strip().lower() == needle]
    if not matches:
        available = ", ".join(sorted(str(l.get("name", "")) for l in lists)) or "(none)"
        raise ValueError(f"No list named '{name}'. Available lists: {available}")
    if len(matches) > 1:
        raise ValueError(
            f"List name '{name}' matches {len(matches)} lists; rename one or use its id."
        )
    return int(matches[0]["id"])


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", (text or "").lower())


def match_board_cards(query: str, boards: list[dict]) -> list[dict]:
    """Cards whose title, text, group or board name hold every word of the query
    (each as a word start, so "box 6" is Box 6 and not Box 5). `boards` are
    /api/boards/{id} details."""
    needles = _words(query)
    cards = []
    for detail in boards:
        nodes = {n["id"]: n for n in detail.get("nodes", [])}
        for n in nodes.values():
            if n.get("kind") != "card":
                continue
            group = (nodes.get(n.get("parent_group_id")) or {}).get("title")
            card = {
                "board": detail.get("board", {}).get("name"),
                "group": group,
                "title": n.get("title"),
                "text": n.get("body"),
            }
            words = _words(" ".join(str(v) for v in card.values() if v))
            if needles and all(any(w.startswith(x) for w in words) for x in needles):
                cards.append({k: v for k, v in card.items() if v})
    return cards


def resolve_item_id(title: str, items: list[dict]) -> int:
    """Resolve an item title to its id (case-insensitive, trimmed)."""
    needle = (title or "").strip().lower()
    matches = [i for i in items if str(i.get("title", "")).strip().lower() == needle]
    if not matches:
        available = ", ".join(str(i.get("title", "")) for i in items) or "(none)"
        raise ValueError(f"No item titled '{title}'. Items in list: {available}")
    if len(matches) > 1:
        raise ValueError(
            f"Item title '{title}' matches {len(matches)} items; be more specific."
        )
    return int(matches[0]["id"])


def resolve_item_id_latest(title: str, items: list[dict]) -> int:
    """Resolve an item title to its id when several items may carry it.

    For reopening: a weekly list ticks the same item off again each week, so more
    than one completed item can be titled "Milk". Takes the one completed last,
    rather than reporting the ambiguity. `completed_at` is a string such as
    "2026-12-17 08:30:00", so it sorts correctly as text; a missing or None value
    sorts before every real timestamp. Equal timestamps break on the larger id.
    """
    needle = (title or "").strip().lower()
    matches = [i for i in items if str(i.get("title", "")).strip().lower() == needle]
    if not matches:
        available = ", ".join(str(i.get("title", "")) for i in items) or "(none)"
        raise ValueError(f"No item titled '{title}'. Items in list: {available}")
    newest = max(matches, key=lambda i: (i.get("completed_at") or "", int(i["id"])))
    return int(newest["id"])


def breakdown_candidates(items: list[dict], title: str) -> list[dict]:
    """The items `breakdown_item` resolves against.

    An open item with the title wins on its own, so an older completed item with the
    same title does not make it ambiguous. When no open item carries the title, fall
    back to every item that is not archived, so the error can still name them.
    """
    needle = (title or "").strip().lower()
    open_matches = [
        i for i in items
        if str(i.get("title", "")).strip().lower() == needle and i.get("status") == "open"
    ]
    if open_matches:
        return open_matches
    return [i for i in items if i.get("status") != "archived"]


def resolve_person(who: str, persons: list[dict]) -> str:
    """'Thomas' or 'person.thomas' → the matching person's entity_id (items store the entity_id).

    Case- and whitespace-insensitive, matches a person's name or entity_id.
    Raises ValueError (agent-friendly) on no match, listing the known people.
    """
    needle = (who or "").strip().lower()
    for person in persons:
        if needle in (
            str(person.get("entity_id", "")).strip().lower(),
            str(person.get("name", "")).strip().lower(),
        ):
            return str(person["entity_id"])
    names = ", ".join(str(p.get("name", "")) for p in persons) or "(none)"
    raise ValueError(f"No person called '{who}'. People in Lists: {names}")


def job_is_done(job: dict) -> bool:
    """True when the AI job finished successfully."""
    return job.get("status") == "done"


def job_failed(job: dict) -> bool:
    """True when the AI job ended in error."""
    return job.get("status") == "error"


def extract_job_result(job: dict) -> Any | None:
    """Return the job's result payload (or None if absent)."""
    return job.get("result")


async def poll_job(
    get_fn: Callable[[str], Awaitable[dict]],
    task_id: str,
    *,
    timeout: float = JOB_TIMEOUT_S,
    interval: float = JOB_POLL_INTERVAL_S,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    monotonic: Callable[[], float] = None,
) -> dict:
    """Poll `get_fn(task_id)` until the job is done/error or `timeout` elapses.

    Returns the last task dict seen. `sleep` and `monotonic` are injectable so
    the logic is testable without real waiting. On timeout, returns the last
    (still-running) task dict — the caller decides how to report that.
    """
    clock = monotonic or asyncio.get_event_loop().time
    deadline = clock() + timeout
    job: dict = {"status": "running", "task_id": task_id}
    while True:
        job = await get_fn(task_id)
        if job_is_done(job) or job_failed(job):
            return job
        if clock() >= deadline:
            return job
        await sleep(interval)


# ── Service names ────────────────────────────────────────────────────────────

SERVICE_CREATE_LIST = "create_list"
SERVICE_ADD_ITEM = "add_item"
SERVICE_BREAKDOWN_ITEM = "breakdown_item"
SERVICE_COMPILE_BRAINDUMP = "compile_braindump"
SERVICE_FIND_LISTS = "find_lists"
SERVICE_UNDO = "undo"
SERVICE_GET_ITEMS = "get_items"
SERVICE_COMPLETE_ITEM = "complete_item"
SERVICE_REOPEN_ITEM = "reopen_item"
SERVICE_SEARCH_BOARDS = "search_boards"


# ── Schemas ──────────────────────────────────────────────────────────────────

_CREATE_LIST_SCHEMA = vol.Schema(
    {
        vol.Required("name"): cv.string,
        vol.Optional("icon"): cv.string,
        vol.Optional("color"): cv.string,
        vol.Optional("folder_id"): vol.Any(None, vol.Coerce(int)),
    }
)

_ADD_ITEM_SCHEMA = vol.Schema(
    {
        vol.Required("list"): cv.string,
        vol.Required("title"): cv.string,
        vol.Optional("notes"): cv.string,
        vol.Optional("assigned_to"): cv.string,
        vol.Optional("due_at"): cv.string,
        vol.Optional("priority"): vol.Coerce(int),
        vol.Optional("spiciness"): vol.All(vol.Coerce(int), vol.Range(min=1, max=5)),
    }
)

_BREAKDOWN_SCHEMA = vol.Schema(
    {
        vol.Required("list"): cv.string,
        vol.Required("item"): cv.string,
        vol.Optional("spiciness"): vol.All(vol.Coerce(int), vol.Range(min=1, max=5)),
    }
)

_COMPILE_SCHEMA = vol.Schema(
    {
        vol.Required("list"): cv.string,
        vol.Required("brain_dump"): cv.string,
    }
)

_FIND_LISTS_SCHEMA = vol.Schema({})

_GET_ITEMS_SCHEMA = vol.Schema(
    {
        vol.Optional("list"): cv.string,
        vol.Optional("assigned_to"): cv.string,
        vol.Optional("include_completed", default=False): cv.boolean,
    }
)

_SEARCH_BOARDS_SCHEMA = vol.Schema({vol.Required("query"): cv.string})

_ITEM_SCHEMA = vol.Schema({vol.Required("list"): cv.string, vol.Required("item"): cv.string})

_UNDO_SCHEMA = vol.Schema(
    {
        vol.Exclusive("item_id", "what"): vol.Coerce(int),
        vol.Exclusive("list_id", "what"): vol.Coerce(int),
    }
)

UNDO_WINDOW = timedelta(hours=1)


# ── HTTP glue ──────────────────────────────────────────────────────────────


def _coordinators(hass: HomeAssistant) -> list[ListsCoordinator]:
    return [v for v in hass.data.get(DOMAIN, {}).values() if isinstance(v, ListsCoordinator)]


def _require_coordinators(hass: HomeAssistant) -> list[ListsCoordinator]:
    """The coordinators, or an error: an empty loop must never read as done."""
    coords = _coordinators(hass)
    if not coords:
        raise HomeAssistantError("Lists is not set up.")
    return coords


def _failure(err: Exception) -> HomeAssistantError:
    """Only a HomeAssistantError reaches a voice assistant as text; give it the
    add-on's own reason when there is one."""
    detail = None
    if isinstance(err, httpx.HTTPStatusError):
        try:
            detail = err.response.json().get("detail")
        except (ValueError, AttributeError):
            detail = None
    if isinstance(detail, list):
        # FastAPI answers 422 with a list of errors; reading it out means the
        # assistant speaks sentences, not a Python list.
        msgs = [
            entry["msg"].removeprefix("Value error, ")
            for entry in detail
            if isinstance(entry, dict) and isinstance(entry.get("msg"), str)
        ]
        detail = "; ".join(msgs)
    return HomeAssistantError(f"Lists add-on request failed: {detail or err}")


async def _request(coord: ListsCoordinator, method: str, path: str, **kwargs) -> Any:
    try:
        async with httpx.AsyncClient(verify=get_default_context(), timeout=15) as client:
            resp = await client.request(method, f"{coord.addon_url}{path}", **kwargs)
            resp.raise_for_status()
            return resp.json()
    except (httpx.HTTPError, OSError, ValueError) as err:
        raise _failure(err) from err


async def _get_json(coord: ListsCoordinator, path: str, params: dict | None = None) -> Any:
    return await _request(coord, "GET", path, params=params or {})


async def _post_json(coord: ListsCoordinator, path: str, payload: dict) -> Any:
    return await _request(coord, "POST", path, json=payload)


async def _fetch_lists(coord: ListsCoordinator) -> list[dict]:
    return await _get_json(coord, "/api/lists/")


def is_recent(created_at: str | None, now) -> bool:
    """Whether a SQLite CURRENT_TIMESTAMP (UTC, naive) is within UNDO_WINDOW of `now`."""
    try:
        created = datetime.fromisoformat(str(created_at)).replace(tzinfo=timezone.utc)
    except ValueError:
        return False
    return now - created <= UNDO_WINDOW


# ── Registration ──────────────────────────────────────────────────────────


def async_register_services(hass: HomeAssistant) -> None:
    """Register integration services. Idempotent."""
    if hass.services.has_service(DOMAIN, SERVICE_CREATE_LIST):
        return

    async def handle_create_list(call: ServiceCall) -> dict:
        payload = {k: v for k, v in call.data.items() if v is not None}
        wanted = call.data["name"].strip().lower()
        status = "created"
        for coord in _require_coordinators(hass):
            # "Make a groceries list" twice must not leave two lists nobody can add to by name.
            if any(str(l.get("name", "")).strip().lower() == wanted for l in await _fetch_lists(coord)):
                status = "already_exists"
                continue
            created = await _post_json(coord, "/api/lists/", payload)
            await coord.async_request_refresh()
        result = {"status": status, "name": call.data["name"]}
        if status == "created":
            result["list_id"] = created.get("id")
        return result

    async def handle_add_item(call: ServiceCall) -> dict:
        list_name = call.data["list"]
        payload = {
            k: v
            for k, v in call.data.items()
            if k != "list" and v is not None
        }
        coords = _require_coordinators(hass)
        if not payload.get("assigned_to", "").strip():
            payload.pop("assigned_to", None)
        else:
            try:
                payload["assigned_to"] = resolve_person(
                    payload["assigned_to"], (coords[0].data or {}).get("persons", [])
                )
            except ValueError as err:
                raise ServiceValidationError(str(err)) from err
        for coord in coords:
            lists = await _fetch_lists(coord)
            try:
                payload["list_id"] = resolve_list_id(list_name, lists)
            except ValueError as err:
                # Only a HomeAssistantError reaches a voice assistant as text.
                raise ServiceValidationError(str(err)) from err
            item = await _post_json(coord, "/api/items/", payload)
            await coord.async_request_refresh()
        return {"status": "added", "list": list_name, "title": call.data["title"], "item_id": item.get("id")}

    async def handle_undo(call: ServiceCall) -> dict:
        """Delete an item or list made in the last hour (a list takes its items with it)."""
        kind, ident = (
            ("items", call.data["item_id"]) if "item_id" in call.data
            else ("lists", call.data.get("list_id"))
        )
        if ident is None:
            raise ServiceValidationError("Say which item_id or list_id to undo.")
        coord = _require_coordinators(hass)[0]
        row = await _get_json(coord, f"/api/{kind}/{ident}")
        now = datetime.now(timezone.utc)
        if not is_recent(row.get("created_at"), now):
            raise ServiceValidationError("Only things added in the last hour can be undone.")
        if kind == "lists":
            items = await _get_json(coord, "/api/items/", {"list_id": ident})
            older = [i["title"] for i in items if not is_recent(i.get("created_at"), now)]
            if older:
                raise ServiceValidationError(
                    f"The list '{row['name']}' can't be undone: it holds older tasks that would be"
                    f" deleted with it ({', '.join(older)}). Move them to another list first."
                )
        try:
            async with httpx.AsyncClient(verify=get_default_context(), timeout=15) as client:
                (await client.delete(f"{coord.addon_url}/api/{kind}/{ident}")).raise_for_status()
        except (httpx.HTTPError, OSError) as err:
            raise _failure(err) from err
        await coord.async_request_refresh()
        return {"removed": row.get("title") or row.get("name"), "kind": kind[:-1]}

    async def handle_breakdown(call: ServiceCall) -> dict:
        coords = _coordinators(hass)
        if not coords:
            return {"status": "error", "error": "no_coordinator"}
        coord = coords[0]
        lists = await _fetch_lists(coord)
        try:
            list_id = resolve_list_id(call.data["list"], lists)
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err
        items = await _get_json(coord, "/api/items/", {"list_id": list_id})
        # An open item with the title wins on its own, so a completed one does not
        # make the title ambiguous.
        candidates = breakdown_candidates(items, call.data["item"])
        try:
            item_id = resolve_item_id(call.data["item"], candidates)
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err

        body: dict = {"item_id": item_id}
        if "spiciness" in call.data:
            body["spiciness"] = call.data["spiciness"]
        start = await _post_json(coord, "/api/ai/breakdown", body)
        task_id = start["task_id"]

        async def _get(tid: str) -> dict:
            return await _get_json(coord, f"/api/ai/jobs/{tid}")

        job = await poll_job(_get, task_id)
        if job_failed(job):
            return {"status": "error", "task_id": task_id, "error": job.get("error")}
        if not job_is_done(job):
            return {"status": "timeout", "task_id": task_id}

        subtasks = await _get_json(coord, "/api/subtasks/", {"item_id": item_id})
        await coord.async_request_refresh()
        return {
            "status": "done",
            "task_id": task_id,
            "item_id": item_id,
            "subtasks": [s["title"] for s in subtasks],
        }

    async def handle_compile(call: ServiceCall) -> dict:
        coords = _coordinators(hass)
        if not coords:
            return {"status": "error", "error": "no_coordinator"}
        coord = coords[0]
        lists = await _fetch_lists(coord)
        try:
            list_id = resolve_list_id(call.data["list"], lists)
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err

        start = await _post_json(
            coord,
            "/api/ai/compile",
            {"list_id": list_id, "brain_dump": call.data["brain_dump"]},
        )
        task_id = start["task_id"]

        async def _get(tid: str) -> dict:
            return await _get_json(coord, f"/api/ai/jobs/{tid}")

        job = await poll_job(_get, task_id)
        if job_failed(job):
            return {"status": "error", "task_id": task_id, "error": job.get("error")}
        if not job_is_done(job):
            return {"status": "timeout", "task_id": task_id}

        items = (extract_job_result(job) or {}).get("items", [])
        await coord.async_request_refresh()
        return {
            "status": "done",
            "task_id": task_id,
            "list_id": list_id,
            "items": [{"id": i["id"], "title": i["title"]} for i in items],
        }

    async def _list_items(call: ServiceCall, status: str | None) -> tuple[ListsCoordinator, list[dict]]:
        """Items of the named list and/or assigned to a person (one status, or all
        but archived), each with its list's name."""
        coord = _require_coordinators(hass)[0]
        lists = await _fetch_lists(coord)
        params = {"status": status} if status else {}
        if call.data.get("list"):
            try:
                params["list_id"] = resolve_list_id(call.data["list"], lists)
            except ValueError as err:
                raise ServiceValidationError(str(err)) from err
        if who := (call.data.get("assigned_to") or "").strip():
            # The person views ("Lists Thomas") are items assigned to person.thomas.
            try:
                params["assigned_to"] = resolve_person(who, (coord.data or {}).get("persons", []))
            except ValueError as err:
                raise ServiceValidationError(str(err)) from err
        if "list_id" not in params and "assigned_to" not in params:
            raise ServiceValidationError("Say which list, or whose tasks (assigned_to).")
        items = await _get_json(coord, "/api/items/", params)
        # /api/lists/ hides archived lists, /api/items/ does not: leave their items out.
        names = {l["id"]: l["name"] for l in lists}
        return coord, [
            i | {"list": names[i["list_id"]]}
            for i in items
            if i.get("status") != "archived" and i["list_id"] in names
        ]

    async def handle_get_items(call: ServiceCall) -> dict:
        _, items = await _list_items(call, None if call.data.get("include_completed") else "open")
        fields = ("title", "list", "status", "assigned_to", "due_at", "notes")
        return {"items": [{k: i[k] for k in fields if i.get(k)} for i in items]}

    async def _set_status(call: ServiceCall, find: str, action: str, done: str,
                          pick_latest: bool = False) -> dict:
        coord, items = await _list_items(call, find)
        try:
            # Reopening asks for the newest item with the title; completing still
            # wants an unambiguous one (two open "Milk"s are genuinely unclear).
            item_id = (resolve_item_id_latest(call.data["item"], items) if pick_latest
                       else resolve_item_id(call.data["item"], items))
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err
        await _post_json(coord, f"/api/items/{item_id}/{action}", {})
        await coord.async_request_refresh()
        return {"status": done, "list": call.data["list"], "item": call.data["item"]}

    async def handle_complete_item(call: ServiceCall) -> dict:
        return await _set_status(call, "open", "complete", "completed")

    async def handle_reopen_item(call: ServiceCall) -> dict:
        return await _set_status(call, "completed", "reopen", "reopened", pick_latest=True)

    async def handle_find_lists(call: ServiceCall) -> dict:
        coords = _coordinators(hass)
        if not coords:
            return {"lists": []}
        lists = await _fetch_lists(coords[0])
        return {"lists": [{"id": l["id"], "name": l["name"]} for l in lists]}

    async def handle_search_boards(call: ServiceCall) -> dict:
        coord = _require_coordinators(hass)[0]
        # shortcut: reads every board on each call; fine for a household's handful, page it if boards reach dozens.
        boards = [
            await _get_json(coord, f"/api/boards/{b['id']}")
            for b in await _get_json(coord, "/api/boards/")
            if not b.get("archived")
        ]
        cards = match_board_cards(call.data["query"], boards)
        if cards:
            return {"cards": cards}
        return {"cards": [], "boards": [b["board"]["name"] for b in boards]}

    # Both answer with what they did: an Assist tool call always asks for a response.
    hass.services.async_register(
        DOMAIN,
        SERVICE_CREATE_LIST,
        handle_create_list,
        schema=_CREATE_LIST_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_ADD_ITEM,
        handle_add_item,
        schema=_ADD_ITEM_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_BREAKDOWN_ITEM,
        handle_breakdown,
        schema=_BREAKDOWN_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_COMPILE_BRAINDUMP,
        handle_compile,
        schema=_COMPILE_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_UNDO,
        handle_undo,
        schema=_UNDO_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_FIND_LISTS,
        handle_find_lists,
        schema=_FIND_LISTS_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN, SERVICE_GET_ITEMS, handle_get_items,
        schema=_GET_ITEMS_SCHEMA, supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN, SERVICE_COMPLETE_ITEM, handle_complete_item,
        schema=_ITEM_SCHEMA, supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN, SERVICE_REOPEN_ITEM, handle_reopen_item,
        schema=_ITEM_SCHEMA, supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN, SERVICE_SEARCH_BOARDS, handle_search_boards,
        schema=_SEARCH_BOARDS_SCHEMA, supports_response=SupportsResponse.ONLY,
    )


def async_unregister_services(hass: HomeAssistant) -> None:
    for svc in (
        SERVICE_CREATE_LIST,
        SERVICE_ADD_ITEM,
        SERVICE_BREAKDOWN_ITEM,
        SERVICE_COMPILE_BRAINDUMP,
        SERVICE_FIND_LISTS,
        SERVICE_UNDO,
        SERVICE_GET_ITEMS,
        SERVICE_COMPLETE_ITEM,
        SERVICE_REOPEN_ITEM,
        SERVICE_SEARCH_BOARDS,
    ):
        if hass.services.has_service(DOMAIN, svc):
            hass.services.async_remove(DOMAIN, svc)
