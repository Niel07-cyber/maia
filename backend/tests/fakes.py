"""Test doubles shared by several test files."""

from typing import Any

from maia.agent.llm import LLMResponse, ModelUnavailableError, TextCallback, ToolCall


class ScriptedLLM:
    """Replays prepared model responses in order and records what the agent sent."""

    def __init__(self, responses: list[LLMResponse]) -> None:
        self.responses = list(responses)
        self.received: list[list[dict[str, Any]]] = []

    def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_text: TextCallback | None = None,
    ) -> LLMResponse:
        self.received.append([dict(m) for m in messages])
        response = self.responses.pop(0)
        if on_text is not None and response.content:
            for word in response.content.split(" "):  # streamed a word at a time
                on_text(word + " ")
        return response


class UnavailableLLM:
    """A model whose provider is down."""

    def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        on_text: TextCallback | None = None,
    ) -> LLMResponse:
        raise ModelUnavailableError("503 high demand")


def say(text: str) -> LLMResponse:
    return LLMResponse(content=text)


def call(name: str, *, call_id: str = "c1", **arguments: Any) -> LLMResponse:
    return LLMResponse(content=None, tool_calls=[ToolCall(call_id, name, arguments)])
