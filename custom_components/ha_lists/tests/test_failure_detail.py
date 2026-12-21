"""_failure must read out FastAPI's 422 detail, not a Python list."""

from __future__ import annotations

import httpx

import services

DATE_MSG = "due_at must be a date (YYYY-MM-DD) or an ISO datetime (YYYY-MM-DDTHH:MM)"


def _failure(status: int, body: dict) -> str:
    req = httpx.Request("POST", "http://addon/api/items/")
    resp = httpx.Response(status, json=body, request=req)
    return str(services._failure(httpx.HTTPStatusError(str(status), request=req, response=resp)))


def test_list_detail_reads_out_msg_without_pydantic_prefix() -> None:
    """The old code read out the raw list; Assist spoke the dict's repr."""
    assert _failure(422, {
        "detail": [{
            "type": "value_error",
            "loc": ["body", "due_at"],
            "msg": f"Value error, {DATE_MSG}",
            "input": "tomorrow",
            "ctx": {"error": {}},
        }],
    }) == f"Lists add-on request failed: {DATE_MSG}"


def test_two_list_details_are_joined_with_semicolons() -> None:
    text = _failure(422, {
        "detail": [
            {"type": "value_error", "loc": ["body", "due_at"], "msg": f"Value error, {DATE_MSG}"},
            {"type": "missing", "loc": ["body", "title"], "msg": "Field required"},
        ],
    })
    assert text == f"Lists add-on request failed: {DATE_MSG}; Field required"


def test_string_detail_is_kept_as_it_is() -> None:
    assert _failure(404, {"detail": "List not found"}) == "Lists add-on request failed: List not found"