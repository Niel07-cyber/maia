"""Chat endpoints: start a session, send a message, confirm or cancel an action.

Each turn has two forms: a plain JSON reply once the turn is over, and a /stream variant
that sends Server-Sent Events while the turn runs (each tool as it finishes, the reply text
as the model writes it, then the full reply), so the technician is not left waiting."""

import json
import logging
import queue
import threading
from collections.abc import Callable, Iterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from maia.agent.agent import (
    AgentReply,
    Conversation,
    MaintenanceAgent,
    Progress,
    ToolEvent,
)
from maia.agent.budget import BudgetExceededError
from maia.agent.llm import ModelUnavailableError
from maia.agent.sessions import ConversationStore
from maia.api.deps import get_agent, get_conversation_store
from maia.api.limits import RateLimited

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/sessions", tags=["chat"])

AgentDep = Annotated[MaintenanceAgent, Depends(get_agent)]
StoreDep = Annotated[ConversationStore, Depends(get_conversation_store)]


class SessionCreated(BaseModel):
    session_id: str


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class ConfirmationIn(BaseModel):
    approved: bool


class EventOut(BaseModel):
    name: str
    ok: bool
    confirmed: bool | None
    result: Any  # what the tool returned, so the UI can show readings and work orders

    @classmethod
    def from_event(cls, event: ToolEvent) -> "EventOut":
        return cls(name=event.name, ok=event.ok, confirmed=event.confirmed, result=event.result)


class PendingOut(BaseModel):
    tool: str
    description: str


class ChatReply(BaseModel):
    text: str
    events: list[EventOut]
    pending: list[PendingOut]

    @classmethod
    def from_agent(cls, reply: AgentReply) -> "ChatReply":
        return cls(
            text=reply.text,
            events=[EventOut.from_event(e) for e in reply.events],
            pending=[PendingOut(tool=p.tool, description=p.description) for p in reply.pending],
        )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_session(store: StoreDep) -> SessionCreated:
    return SessionCreated(session_id=store.create().session_id)


@router.post("/{session_id}/messages", dependencies=[RateLimited])
def send_message(
    session_id: str, message: MessageIn, agent: AgentDep, store: StoreDep
) -> ChatReply:
    conversation = _get_conversation(store, session_id)
    with store.lock_for(session_id):
        return _call_agent(lambda: agent.send(conversation, message.text))


@router.post("/{session_id}/confirmation", dependencies=[RateLimited])
def confirm(
    session_id: str, confirmation: ConfirmationIn, agent: AgentDep, store: StoreDep
) -> ChatReply:
    conversation = _get_conversation(store, session_id)
    with store.lock_for(session_id):
        return _call_agent(lambda: agent.resolve(conversation, confirmation.approved))


@router.post("/{session_id}/messages/stream", dependencies=[RateLimited])
def send_message_stream(
    session_id: str, message: MessageIn, agent: AgentDep, store: StoreDep
) -> StreamingResponse:
    conversation = _get_conversation(store, session_id)
    return _stream(store, session_id, lambda p: agent.send(conversation, message.text, p))


@router.post("/{session_id}/confirmation/stream", dependencies=[RateLimited])
def confirm_stream(
    session_id: str, confirmation: ConfirmationIn, agent: AgentDep, store: StoreDep
) -> StreamingResponse:
    conversation = _get_conversation(store, session_id)
    return _stream(
        store, session_id, lambda p: agent.resolve(conversation, confirmation.approved, p)
    )


def _get_conversation(store: ConversationStore, session_id: str) -> Conversation:
    conversation = store.get(session_id)
    if conversation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown or expired session.")
    return conversation


def _call_agent(run: Callable[[], AgentReply]) -> ChatReply:
    try:
        return ChatReply.from_agent(run())
    except BudgetExceededError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    except ModelUnavailableError as exc:
        logger.warning("model unavailable: %s", exc)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "The AI model is unavailable right now. Please try again in a moment.",
        ) from exc


_DONE = object()


def _stream(
    store: ConversationStore, session_id: str, run: Callable[[Progress], AgentReply]
) -> StreamingResponse:
    """Run the turn in a worker thread and send what it produces as Server-Sent Events:
    "tool_start" (a tool is about to run, with its arguments), "tool" (it has finished),
    "text" (a piece of the reply), then "reply" (the full reply,
    which replaces the pieces) or "error". If the browser goes away, the turn still
    finishes, so the conversation stays consistent."""
    events: queue.Queue[Any] = queue.Queue()

    def put(kind: str, data: Any) -> None:
        events.put(f"event: {kind}\ndata: {json.dumps(data)}\n\n")

    def worker() -> None:
        try:
            with store.lock_for(session_id):
                reply = _call_agent(
                    lambda: run(
                        Progress(
                            on_tool_start=lambda c: put(
                                "tool_start", {"name": c.name, "arguments": c.arguments}
                            ),
                            on_event=lambda e: put("tool", EventOut.from_event(e).model_dump()),
                            on_text=lambda delta: put("text", {"delta": delta}),
                        )
                    )
                )
            put("reply", reply.model_dump())
        except HTTPException as exc:
            put("error", {"status": exc.status_code, "detail": exc.detail})
        except Exception:
            logger.exception("streamed turn failed")
            put("error", {"status": 500, "detail": "Something went wrong. Please try again."})
        finally:
            events.put(_DONE)

    threading.Thread(target=worker, daemon=True).start()

    def body() -> Iterator[str]:
        while (item := events.get()) is not _DONE:
            yield item

    return StreamingResponse(
        body(),
        media_type="text/event-stream",
        # Ask proxies such as Caddy not to buffer, so each event arrives at once.
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
