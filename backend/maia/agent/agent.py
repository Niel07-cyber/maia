"""The agent loop: send the conversation to the LLM, run the tools it asks for, and repeat
until it answers. Tools that change records wait for the technician's confirmation."""

import json
import logging
import time
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from typing import Any

from pydantic import ValidationError
from sqlalchemy.orm import Session

from maia.agent.llm import ChatModel, TextCallback, ToolCall
from maia.agent.prompts import SYSTEM_PROMPT
from maia.agent.registry import TOOLS, ToolContext, to_json
from maia.manual.embeddings import Embedder
from maia.tools.errors import ToolError

logger = logging.getLogger(__name__)

MAX_STEPS = 8  # model calls per user turn, so a confused model cannot loop forever

# Opens a transaction for one tool call: committed on success, rolled back on error.
TransactionFactory = Callable[[], AbstractContextManager[Session]]


@dataclass
class Conversation:
    """Everything the agent remembers about one technician session."""

    session_id: str = field(default_factory=lambda: uuid.uuid4().hex)
    messages: list[dict[str, Any]] = field(default_factory=list)
    pending: list[ToolCall] = field(default_factory=list)


@dataclass(frozen=True)
class ToolEvent:
    """One tool call, for the UI and the benchmark."""

    name: str
    arguments: dict[str, Any]
    ok: bool
    result: Any
    confirmed: bool | None = None  # None: no confirmation needed


@dataclass(frozen=True)
class PendingAction:
    call_id: str
    tool: str
    description: str


@dataclass(frozen=True)
class Progress:
    """Optional callbacks to follow a turn while it runs, so the UI can show each tool as
    it finishes and the reply as it is written, instead of waiting for the whole turn."""

    on_tool_start: Callable[[ToolCall], None] | None = None  # a tool is about to run
    on_event: Callable[[ToolEvent], None] | None = None  # a tool has finished
    on_text: TextCallback | None = None


@dataclass(frozen=True)
class AgentReply:
    text: str
    events: list[ToolEvent] = field(default_factory=list)
    pending: list[PendingAction] = field(default_factory=list)


class MaintenanceAgent:
    def __init__(self, llm: ChatModel, embedder: Embedder, transaction: TransactionFactory) -> None:
        self.llm = llm
        self.embedder = embedder
        self.transaction = transaction
        self.tool_schemas = [tool.schema() for tool in TOOLS.values()]

    def send(
        self, conversation: Conversation, text: str, progress: Progress | None = None
    ) -> AgentReply:
        """Handle a message from the technician."""
        events: list[ToolEvent] = []
        if conversation.pending:
            # The technician replied instead of confirming: treat the actions as declined.
            events += self._decline_pending(conversation, "The technician replied instead.")
        conversation.messages.append({"role": "user", "content": text})
        return self._run(conversation, events, progress or Progress())

    def resolve(
        self, conversation: Conversation, approved: bool, progress: Progress | None = None
    ) -> AgentReply:
        """Run or cancel the actions waiting for confirmation, then let the agent continue."""
        if not conversation.pending:
            return AgentReply(text="There is nothing waiting for confirmation.")
        if approved:
            events = [
                self._execute(conversation, call, confirmed=True) for call in conversation.pending
            ]
            conversation.pending = []
        else:
            events = self._decline_pending(conversation, "The technician declined.")
        return self._run(conversation, events, progress or Progress())

    # ---------- internals ----------

    def _run(
        self, conversation: Conversation, events: list[ToolEvent], progress: Progress
    ) -> AgentReply:
        started = time.perf_counter()
        tools_before = len(events)
        if progress.on_event:
            for event in events:  # actions confirmed or declined before the model runs
                progress.on_event(event)
        try:
            return self._loop(conversation, events, progress)
        finally:
            logger.info(
                "turn took %.2fs, %d tool calls",
                time.perf_counter() - started,
                len(events) - tools_before,
            )

    def _loop(
        self, conversation: Conversation, events: list[ToolEvent], progress: Progress
    ) -> AgentReply:
        for _ in range(MAX_STEPS):
            response = self.llm.complete(
                [{"role": "system", "content": SYSTEM_PROMPT}, *conversation.messages],
                self.tool_schemas,
                progress.on_text,
            )
            conversation.messages.append(
                response.raw_message or {"role": "assistant", "content": response.content}
            )
            if not response.tool_calls:
                return AgentReply(text=response.content or "", events=events)

            to_confirm = []
            for call in response.tool_calls:
                if needs_confirmation(call):
                    to_confirm.append(call)
                else:
                    if progress.on_tool_start:
                        progress.on_tool_start(call)
                    event = self._execute(conversation, call)
                    events.append(event)
                    if progress.on_event:
                        progress.on_event(event)

            if to_confirm:
                conversation.pending = to_confirm
                return AgentReply(
                    text=response.content or "Please confirm the following action(s).",
                    events=events,
                    pending=[describe_call(call) for call in to_confirm],
                )
        return AgentReply(
            text="I could not finish this request. Please rephrase or break it into steps.",
            events=events,
        )

    def _execute(
        self, conversation: Conversation, call: ToolCall, confirmed: bool | None = None
    ) -> ToolEvent:
        event = run_tool(call, self.embedder, self.transaction, conversation.session_id, confirmed)
        conversation.messages.append(tool_message(call, event.result))
        return event

    def _decline_pending(self, conversation: Conversation, reason: str) -> list[ToolEvent]:
        events = []
        for call in conversation.pending:
            result = {"error": f"Not done. {reason}"}
            conversation.messages.append(tool_message(call, result))
            events.append(ToolEvent(call.name, call.arguments, False, result, confirmed=False))
        conversation.pending = []
        return events


# ---------- shared by every agent implementation ----------


def run_tool(
    call: ToolCall,
    embedder: Embedder,
    transaction: TransactionFactory,
    session_id: str,
    confirmed: bool | None = None,
) -> ToolEvent:
    """Validate the arguments, run the tool in its own transaction, and return the result
    (or the reason it failed), ready to give back to the LLM."""
    tool = TOOLS.get(call.name)
    ok = False
    started = time.perf_counter()
    try:
        if tool is None:
            raise ToolError(f"There is no tool called '{call.name}'.")
        args = tool.args_model.model_validate(call.arguments)
        with transaction() as session:
            result: Any = to_json(tool.run(ToolContext(session, embedder, session_id), args))
        ok = True
    except ValidationError as exc:
        result = {"error": f"Invalid arguments: {exc.errors(include_url=False)}"}
    except ToolError as exc:
        result = {"error": str(exc)}

    logger.info("tool %s ok=%s took %.2fs", call.name, ok, time.perf_counter() - started)
    return ToolEvent(call.name, call.arguments, ok, result, confirmed)


def tool_message(call: ToolCall, result: Any) -> dict[str, Any]:
    """The message that gives a tool's result back to the LLM."""
    return {
        "role": "tool",
        "tool_call_id": call.id,
        "name": call.name,
        "content": json.dumps(result),
    }


def describe_call(call: ToolCall) -> PendingAction:
    """What the technician is asked to confirm, in plain words."""
    tool = TOOLS[call.name]
    try:
        args = tool.args_model.model_validate(call.arguments)
        description = tool.describe(args) if tool.describe else call.name
    except ValidationError:
        description = f"{call.name} {json.dumps(call.arguments)}"
    return PendingAction(call.id, call.name, description)


def needs_confirmation(call: ToolCall) -> bool:
    tool = TOOLS.get(call.name)
    return tool is not None and tool.requires_confirmation
