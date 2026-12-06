"""Hands Lists's actions to voice assistants as Assist LLM tools.

Home Assistant (2026.11) asks every integration's llm.py for tools; without
this file an assistant sees none of these actions.
"""

from __future__ import annotations

import dataclasses
import json

import voluptuous as vol

from homeassistant.components.llm import LLMTools
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.llm import LLM_API_ASSIST, ActionTool, LLMContext, ToolResult

from .const import DOMAIN
from . import confirm
from .once import once

# The AI breakdown and brain-dump jobs are left out: up to 45 s is too long for a spoken reply.
ACTIONS = ("find_lists", "get_items", "add_item", "complete_item", "reopen_item", "create_list", "undo", "search_boards")

# Some agents load tools on demand (tool search): this line is how they
# learn the tools exist.
PROMPT = (
    "Task lists live in Lists, and every question or change about a task list"
    " goes through these tools: ha_lists__find_lists names the lists,"
    " ha_lists__get_items reads what is on one or what a person has to do"
    " (\"my list\", \"Anniina's list\" is assigned_to that person), ha_lists__add_item adds a task"
    " (a task for someone goes on a list with assigned_to; ask which list),"
    " ha_lists__complete_item ticks one off (take the exact title from"
    " get_items) and ha_lists__create_list makes a new list. Groceries to buy go"
    " on the Storage shopping list instead."
    " Adding, completing and creating need the user's yes: call without"
    " confirmed, read back what it returns, and after a yes call again with"
    " confirmed=true. ha_lists__undo with the returned item_id or list_id takes"
    " back an add or a new list; ha_lists__reopen_item takes back a completion."
    " Boards (cards on a canvas, such as the storage boxes and what is in each)"
    " are not lists: ha_lists__search_boards reads them by a card's name or a"
    " word in it (\"box 6\", \"coffee brewer\")."
)


# These act only after the user said yes to a read-back (confirm.py).
CONFIRM = ('add_item', 'complete_item', 'create_list')

# Everything else changes something, and must not do it twice on a replay.
READ_ONLY = ('find_lists', 'get_items', 'search_boards')


class OnceTool(ActionTool):
    """An action that changes something: a replayed call gets the first result,
    and a gated one acts only after the user's yes (confirm.py)."""

    def __init__(self, hass, domain, action):
        super().__init__(hass, domain, action)
        self._gated = action in CONFIRM
        if self._gated:
            self.description = f"{self.description or ''} {confirm.DESCRIPTION}".strip()
            self.parameters = self.parameters.extend(
                {vol.Optional("confirmed", description=confirm.FIELD): bool}
            )

    async def async_call(self, hass, tool_input, llm_context):
        # A copy: the chat log keeps tool_input, and an assistant reading its own
        # call back without the flag thinks it forgot it.
        call_args = dict(tool_input.tool_args)
        confirmed = bool(call_args.pop("confirmed", False))
        tool_input = dataclasses.replace(tool_input, tool_args=call_args)
        args = json.dumps(call_args, sort_keys=True, default=str)

        key = f"{self.name} {args}"
        if self._gated and (
            ask := confirm.check(
                key, confirmed, confirm.summarize(self._action, call_args)
            )
        ):
            return ToolResult(data=ask)
        return await once(
            key, lambda: ActionTool.async_call(self, hass, tool_input, llm_context)
        )


@callback
def async_get_tools(
    hass: HomeAssistant, llm_context: LLMContext, api_id: str
) -> LLMTools | None:
    """Return Lists's tools for the Assist API."""
    if api_id != LLM_API_ASSIST:
        return None
    tools = [
        (ActionTool if action in READ_ONLY else OnceTool)(hass, DOMAIN, action)
        for action in ACTIONS
        if hass.services.has_service(DOMAIN, action)
    ]
    return LLMTools(tools=tools, prompt=PROMPT) if tools else None
