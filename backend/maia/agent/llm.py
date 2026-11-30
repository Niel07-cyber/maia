"""The chat model behind the agent. ChatModel is a protocol, so tests can script the
model's replies while the app calls a real one through LiteLLM."""

import json
import logging
import time
import warnings
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from maia.config import get_settings

logger = logging.getLogger(__name__)

# LiteLLM's rebuilt streamed responses trip a harmless Pydantic warning on every call.
warnings.filterwarnings("ignore", message="Pydantic serializer warnings", category=UserWarning)


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass(frozen=True)
class Usage:
    """Tokens used by one model call, and its price in US dollars when the provider's
    prices are known."""

    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost_usd: float | None = None


@dataclass(frozen=True)
class LLMResponse:
    content: str | None
    tool_calls: list[ToolCall] = field(default_factory=list)
    # The assistant message exactly as the provider returned it. It is sent back on the next
    # turn unchanged, so provider-specific details are preserved.
    raw_message: dict[str, Any] = field(default_factory=dict)
    usage: Usage | None = None


class ModelUnavailableError(Exception):
    """The model provider could not answer (busy, rate limited, bad key, unknown model)."""


# Receives the reply text piece by piece while the model writes it.
TextCallback = Callable[[str], None]


class ChatModel(Protocol):
    def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_text: TextCallback | None = None,
    ) -> LLMResponse: ...


class LiteLLMChat:
    """A hosted chat model through LiteLLM (default: the model set in LLM_MODEL)."""

    def __init__(self, model: str | None = None, temperature: float | None = None) -> None:
        settings = get_settings()
        self.model = model or settings.llm_model
        self.api_key = settings.api_key_for(self.model)
        self.temperature = temperature
        self.reasoning_effort = settings.llm_reasoning_effort

    def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_text: TextCallback | None = None,
    ) -> LLMResponse:
        """Ask the model for its next message. With on_text, the reply is streamed and each
        piece of text is passed to on_text as it arrives."""
        started = time.perf_counter()
        import litellm  # slow to import; only needed for real calls
        import openai

        import_seconds = time.perf_counter() - started
        if import_seconds > 0.5:  # only the first call after a start pays this
            logger.info("litellm import took %.2fs", import_seconds)
        logging.getLogger("LiteLLM").setLevel(logging.WARNING)
        options: dict[str, Any] = {}
        if self.temperature is not None:
            options["temperature"] = self.temperature
        if self.reasoning_effort:
            options["reasoning_effort"] = self.reasoning_effort
        if on_text is not None:
            options["stream"] = True
            options["stream_options"] = {"include_usage": True}
        call_started = time.perf_counter()
        try:
            response = litellm.completion(
                model=self.model,
                messages=messages,
                tools=tools,
                api_key=self.api_key,
                num_retries=3,
                **options,
            )
            if on_text is not None:
                response = _collect_stream(litellm, response, messages, on_text)
        except openai.APIError as exc:  # every LiteLLM provider error derives from this
            logger.warning(
                "model call %s failed after %.2fs", self.model, time.perf_counter() - call_started
            )
            raise ModelUnavailableError(str(exc)) from exc
        message = response.choices[0].message
        usage = _usage(response)
        logger.info(
            "model call %s took %.2fs: %d messages, %s prompt tokens, %s completion tokens, "
            "%d tool calls",
            self.model,
            time.perf_counter() - call_started,
            len(messages),
            usage.prompt_tokens if usage else "?",
            usage.completion_tokens if usage else "?",
            len(message.tool_calls or []),
        )
        tool_calls = [
            ToolCall(
                id=call.id,
                name=call.function.name,
                arguments=json.loads(call.function.arguments or "{}"),
            )
            for call in (message.tool_calls or [])
        ]
        return LLMResponse(
            content=message.content,
            tool_calls=tool_calls,
            raw_message=message.model_dump(exclude_none=True),
            usage=usage,
        )


def _collect_stream(
    litellm: Any, stream: Any, messages: list[dict[str, Any]], on_text: TextCallback
) -> Any:
    """Pass each piece of text on as it arrives, then rebuild the complete response
    (text, tool calls and token usage) from the pieces."""
    chunks = []
    for chunk in stream:
        chunks.append(chunk)
        if chunk.choices and chunk.choices[0].delta.content:
            on_text(chunk.choices[0].delta.content)
    return litellm.stream_chunk_builder(chunks, messages=messages)


def _usage(response: Any) -> Usage | None:
    import litellm

    tokens = getattr(response, "usage", None)
    if tokens is None:
        return None
    try:
        cost: float | None = litellm.completion_cost(completion_response=response)
    except Exception:  # unknown price for this model: keep the token counts anyway
        cost = None
    return Usage(tokens.prompt_tokens or 0, tokens.completion_tokens or 0, cost)
