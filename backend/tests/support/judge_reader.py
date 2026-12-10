"""Drive the model reader through an in-memory completion transport."""

from __future__ import annotations

import json
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import TYPE_CHECKING, Any

from idhazh.llm.server import Completion, parse_completion

from .models import a_markers

if TYPE_CHECKING:
    from idhazh.content_similarity_judge.model_reader import ModelReader


def native_reply(
    content: str,
    *,
    pieces: tuple[str, ...] | None = None,
    alternatives: tuple[tuple[str, float], ...] = (("YES", -0.1), ("NO", -2.0), ("UN", -3.0)),
    prompt_tokens: int = 7,
    completion_tokens: int = 2,
) -> bytes:
    """The smallest native protocol input that carries selected positions and costs."""
    positions: list[dict[str, Any]] = [
        {"id": index, "token": piece, "bytes": list(piece.encode("utf-8"))}
        for index, piece in enumerate((content,) if pieces is None else pieces)
    ]
    if positions:
        positions[0]["top_logprobs"] = [
            {"id": index, "token": token, "logprob": logprob}
            for index, (token, logprob) in enumerate(alternatives)
        ]
    return json.dumps({
        "content": content,
        "completion_probabilities": positions,
        "tokens_evaluated": prompt_tokens,
        "tokens_predicted": completion_tokens,
    }).encode("utf-8")


def chat_reply(
    content: str, *, prompt_tokens: int = 7, completion_tokens: int = 2,
    reasoning: str = "", finish_reason: str | None = "stop",
) -> bytes:
    """A JSON verdict response; native_reply remains for historical parser tests."""
    return json.dumps({
        "choices": [{
            "message": {"role": "assistant", "content": json.dumps({"verdict": content}),
                        "reasoning_content": reasoning},
            "finish_reason": finish_reason,
        }],
        "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens},
    }).encode("utf-8")


class ProtocolReplies(AbstractContextManager["ProtocolReplies"]):
    """A finite, repeatable response stream at the completion transport boundary."""

    def __init__(
        self, *responses: bytes | Exception,
        parse: Callable[[str], Completion] = parse_completion,
    ) -> None:
        if not responses:
            raise ValueError("the response stream must not be empty")
        self.responses = responses
        self.parse = parse
        self.decodes: list[dict[str, Any]] = []

    def __call__(self, body: dict[str, Any]) -> Completion:
        response = self.responses[len(self.decodes) % len(self.responses)]
        self.decodes.append(dict(body))
        if isinstance(response, Exception):
            raise response
        return self.parse(response.decode("utf-8"))

    @property
    def reader(self) -> ModelReader:
        from idhazh.content_similarity_judge.model_reader import ModelReader

        return ModelReader(self, a_markers())

    def __exit__(self, *_exc: object) -> None:
        pass
