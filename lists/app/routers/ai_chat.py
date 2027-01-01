"""HA-lists — endpoints of the chat (see ai/chat.py).

All handlers are async: runs live on the event loop.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ai import chat

router = APIRouter(prefix="/api/ai/chats", tags=["ai-chat"])


class MessageBody(BaseModel):
    chat_id: str | None = None
    prompt: str = Field(min_length=1, max_length=100_000)
    # What is on the user's screen.
    open_kind: Literal["list", "note", "board", "table"] | None = None
    open_id: int | None = None
    task_id: int | None = None
    selection: str = Field("", max_length=100_000)
    effort: Literal["low", "medium", "high", "xhigh", "max"] = "medium"


class UndoBody(BaseModel):
    change_id: str | None = None
    force: bool = False


def _http(exc: chat.ChatError) -> HTTPException:
    return HTTPException(exc.status, str(exc))


@router.get("/")
async def list_chats():
    """Whether the chat is set up, and the saved chats."""
    return {**chat.status(), "chats": chat.list_chats()}


@router.post("/", status_code=202)
async def send_message(body: MessageBody, request: Request):
    prompt = body.prompt.strip()
    if not prompt:
        raise HTTPException(400, "prompt must not be empty")
    try:
        return chat.start(
            body.chat_id, prompt, open_kind=body.open_kind, open_id=body.open_id, task_id=body.task_id,
            selection=body.selection, user_id=request.headers.get("X-Remote-User-Id", ""), effort=body.effort,
        )
    except chat.ChatError as exc:
        raise _http(exc) from exc


@router.get("/{chat_id}")
async def get_chat(chat_id: str):
    try:
        return chat.get_chat(chat_id)
    except chat.ChatError as exc:
        raise _http(exc) from exc


@router.delete("/{chat_id}", status_code=204)
async def delete_chat(chat_id: str):
    try:
        chat.delete_chat(chat_id)
    except chat.ChatError as exc:
        raise _http(exc) from exc


@router.post("/{chat_id}/stop", status_code=204)
async def stop_chat(chat_id: str):
    chat.stop(chat_id)


@router.post("/{chat_id}/turns/{turn_id}/undo")
async def undo_turn(chat_id: str, turn_id: str, body: UndoBody):
    try:
        return await chat.undo(chat_id, turn_id, body.change_id, body.force)
    except chat.ChatError as exc:
        raise _http(exc) from exc
