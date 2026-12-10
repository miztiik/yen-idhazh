"""How does the chat server close reasoning while leaving room for a literal verdict?"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from string import Template
from typing import Any

from idhazh.contracts.knobs.content_similarity_judge import BoundedThinkingConfig
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.llm.server import (
    Completion,
    SystemPlacement,
    TurnMarkers,
    caches_the_prompt,
    parse_completion,
    request_payload,
)
from idhazh.similarity import prompt


def chat_markers(entry: ModelEntry) -> TurnMarkers:
    """Carry selected reasoning settings without probing or rendering a template."""
    return TurnMarkers(
        turn_opening=Template(""),
        turn_closing="",
        reply_opening="",
        reply_opening_thinking="",
        system_role=SystemPlacement.OWN_TURN,
        system_joiner="",
        thinking_close=entry.thinking_close,
        thinking_kwarg=entry.thinking_kwarg,
        chat_template_kwargs=entry.chat_template_kwargs,
        reasoning_delimiters=entry.reasoning_delimiters,
    )


@dataclass(frozen=True, slots=True)
class Envelope:
    config: BoundedThinkingConfig
    closing_bytes: int

    @classmethod
    def from_entry(cls, tuning: BoundedThinkingConfig, entry: ModelEntry) -> Envelope:
        return cls(tuning, len((entry.thinking_close or "").encode("utf-8")))

    @property
    def output_limit(self) -> int:
        # ASCII verdict bytes plus the server's closing and end-of-generation
        # positions; the reasoning budget does not spend the answer's reserve.
        return (
            self.config.max_reasoning_tokens + self.closing_bytes
            + max(map(len, prompt.LEGAL_REPLIES)) + 1
        )

    def request(
        self, *, system: str, user: str, entry: ModelEntry, sampling: Mapping[str, Any],
    ) -> dict[str, Any]:
        return chat_request(
            system=system, user=user, entry=entry,
            sampling={**sampling, "max_tokens": self.output_limit},
            reasoning_budget_tokens=self.config.max_reasoning_tokens,
        )


def chat_request(
    *, system: str, user: str, entry: ModelEntry, sampling: Mapping[str, Any],
    reasoning_budget_tokens: int | None = None,
) -> dict[str, Any]:
    """Use the shared chat builder, with a grammar for bare rather than JSON strings."""
    diagnostics = sampling.keys() & {
        "logprobs", "top_logprobs", "n_probs", "return_tokens", "preserved_tokens",
        "grammar_lazy", "grammar_triggers",
    }
    if diagnostics:
        raise ValueError(f"chat judging does not accept {', '.join(sorted(diagnostics))}")
    payload = request_payload(
        model_id=entry.id, system=system, user=user,
        output_schema={"type": "string"},
        sampling=sampling, markers=chat_markers(entry),
        cache_prompt=caches_the_prompt(entry.server),
        reasoning_budget_tokens=reasoning_budget_tokens,
    )
    # llama-server applies its chat grammar after its own reasoning closure.
    # A JSON-schema enum would require quotes, which are not verdict literals.
    del payload["response_format"]
    payload["grammar"] = prompt.grammar()
    return payload


def _reported_count(value: object) -> int | None:
    if type(value) is int and value >= 0:
        return value
    return None


def transport_reply(raw: str) -> Completion:
    """Keep malformed completed replies as refusals, preserving only validated usage."""
    try:
        return parse_completion(raw)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        pass
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None
    usage = payload.get("usage") if isinstance(payload, dict) else None
    usage = usage if isinstance(usage, dict) else {}
    sent = _reported_count(usage.get("prompt_tokens"))
    generated = _reported_count(usage.get("completion_tokens"))
    return Completion(
        content="", raw_response=raw,
        prompt_tokens=sent if sent is not None else 0,
        completion_tokens=generated if generated is not None else 0,
        usage_reported=sent is not None and generated is not None,
    )
