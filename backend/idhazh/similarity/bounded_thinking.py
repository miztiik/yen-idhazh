"""How does one native completion bound thought and prove where its verdict began?"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from math import isfinite
from typing import Any, Final, TypeGuard

from idhazh.contracts.knobs.content_similarity_judge import BoundedThinkingConfig
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.contracts.story_similarity_pair_verdict import ReadingRefusalReason
from idhazh.llm.server import (
    GRAMMAR_DISABLERS,
    Completion,
    EmittedToken,
    ProbeRefusedError,
    TokenChoice,
    TurnMarkers,
    caches_the_prompt,
    parse_completion,
    with_sampling,
)
from idhazh.similarity import prompt

# These are native aliases or controls that would override the envelope or hide
# its evidence. The preset's max_tokens alone is replaced with our grammar cap.
_WIRE_DISABLERS: Final = GRAMMAR_DISABLERS | {
    "logprobs", "max_completion_tokens", "n_cmpl", "response_fields",
    "reasoning_control", "reasoning_budget_tokens", "reasoning_budget_start_tag",
    "reasoning_budget_end_tag", "reasoning_budget_end_tags", "reasoning_budget_message",
}


class EvidenceRefusedError(ValueError):
    """A completed response that cannot establish a constrained verdict."""

    def __init__(self, reason: ReadingRefusalReason) -> None:
        super().__init__(reason.value)
        self.reason = reason


@dataclass(frozen=True, slots=True)
class Envelope:
    config: BoundedThinkingConfig
    opener: str
    closer: str
    framing: str

    @classmethod
    def from_entry(cls, tuning: BoundedThinkingConfig, entry: ModelEntry) -> Envelope:
        if entry.thinking_close is None or entry.reasoning_delimiters is None:
            raise ValueError("bounded_thinking requires a thinking preset with explicit delimiters")
        opener, closer = entry.reasoning_delimiters
        prefix, found, framing = entry.thinking_close.partition(closer)
        if (
            not found or prefix.strip() or framing.strip() or not framing.isascii()
            or bool(framing) != (len(tuning.end_token_ids) > 1)
        ):
            raise ValueError("bounded_thinking does not match the preset's closing frame")
        return cls(tuning, opener, closer, framing)

    @property
    def grammar(self) -> str:
        """One eager grammar. The only route past the cap is through the closing token."""
        close_id = self.config.end_token_ids[0]
        ending = " ".join(f"<[{token}]>" for token in self.config.end_token_ids)
        word = prompt.grammar().removeprefix("root ::= ")
        budget = self.config.max_reasoning_tokens
        return f"root ::= !<[{close_id}]>{{0,{budget}}} {ending} word\nword ::= {word}"

    @property
    def output_limit(self) -> int:
        # A verdict is ASCII, so even one byte per token fits. Reserve one
        # additional position for the runtime's end-of-generation token.
        return (
            self.config.max_reasoning_tokens + len(self.config.end_token_ids)
            + max(map(len, prompt.LEGAL_REPLIES)) + 1
        )

    def require_thinking_opening(self, markers: TurnMarkers) -> None:
        before, found, after = markers.reply_opening_thinking.rpartition(self.opener)
        if not markers.thinks or not found or self.opener in before or after.strip():
            raise ProbeRefusedError("the judge template does not prefill the thinking opener")

    def prove_tokenizer(self, tokenize: Callable[[str], tuple[EmittedToken, ...]]) -> None:
        """Do not substitute a different grammar or a different count on another tokenizer."""
        for text, expected in (
            (self.closer, self.config.end_token_ids[:1]),
            (self.closer + self.framing, self.config.end_token_ids),
        ):
            positions = tokenize(text)
            if (
                tuple(token.token_id for token in positions) != expected
                or "".join(token.text for token in positions) != text
            ):
                raise ProbeRefusedError("the judge tokenizer disagrees with bounded_thinking IDs")

    def request(
        self, *, rendered: str, entry: ModelEntry, sampling: Mapping[str, Any],
    ) -> dict[str, Any]:
        """Build the same controls for production and offline request verification."""
        return with_sampling(
            {
                "model": entry.id,
                "prompt": rendered,
                "n_predict": self.output_limit,
                "n": 1,
                "n_probs": len(prompt.first_token_prefixes()),
                "post_sampling_probs": False,
                "stream": False,
                "cache_prompt": caches_the_prompt(entry.server),
                "grammar": self.grammar,
                "grammar_lazy": False,
                "stop": [],
                "preserved_tokens": [self.closer],
                "return_tokens": True,
            },
            {key: value for key, value in sampling.items() if key != "max_tokens"},
            _WIRE_DISABLERS,
        )

    def verdict_reply(
        self, raw: str | None,
    ) -> tuple[str, tuple[TokenChoice, ...]]:
        """Read the selected suffix, never a delimiter substring in model-written text."""
        payload = _native_object(raw)
        if payload is None or not isinstance(payload.get("content"), str):
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_LITERAL)
        if payload.get("stop_type") != "eos" or payload.get("truncated") is not False:
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_LITERAL)
        if not self._decoder_matches(payload.get("generation_settings")):
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION)
        raw_ids = payload.get("tokens")
        raw_positions = payload.get("completion_probabilities")
        if raw_ids is None or raw_positions is None:
            raise EvidenceRefusedError(ReadingRefusalReason.MISSING_EMISSION)
        if (
            not isinstance(raw_ids, list) or not 1 <= len(raw_ids) <= self.output_limit
            or any(not _token_id(token) for token in raw_ids)
            or not isinstance(raw_positions, list) or not 1 <= len(raw_positions) <= len(raw_ids)
        ):
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION)
        reported_count = payload.get("tokens_predicted")
        if _token_id(reported_count) and reported_count != len(raw_ids):
            raise EvidenceRefusedError(ReadingRefusalReason.MISMATCHED_EMISSION)
        closing, *framing = self.config.end_token_ids
        if closing not in raw_ids:
            raise EvidenceRefusedError(ReadingRefusalReason.MISSING_EMISSION)
        raw_close_at = raw_ids.index(closing)
        if (
            raw_ids.count(closing) != 1 or raw_close_at > self.config.max_reasoning_tokens
            or raw_ids[raw_close_at + 1 : raw_close_at + 1 + len(framing)] != framing
        ):
            raise EvidenceRefusedError(ReadingRefusalReason.MISMATCHED_EMISSION)

        # b12359 may coalesce text from an incomplete UTF-8 token with the next
        # position before the close. Raw IDs still count every thought token.
        # From the ASCII close to EOG, the probability positions must align 1:1.
        positions = _positions(raw_positions)
        tail = raw_ids[raw_close_at:]
        close_at = len(positions) - len(tail)
        if (
            close_at < 0 or [token.token_id for token in positions[close_at:]] != tail
            or any(token.token_id == closing for token in positions[:close_at])
        ):
            raise EvidenceRefusedError(ReadingRefusalReason.MISMATCHED_EMISSION)
        answer_at = close_at + len(self.config.end_token_ids)
        framing_text = _spelled(positions[close_at:answer_at])
        if framing_text != self.closer + self.framing:
            raise EvidenceRefusedError(ReadingRefusalReason.MISMATCHED_EMISSION)
        if answer_at >= len(positions) - 1 or positions[-1].bytes or positions[-1].text:
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION)
        verdict = _spelled(positions[answer_at:-1])
        try:
            reported_text = payload["content"].encode("utf-8")
        except UnicodeEncodeError:
            raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION) from None
        if b"".join(bytes(token.bytes) for token in positions) != reported_text:
            raise EvidenceRefusedError(ReadingRefusalReason.MISMATCHED_EMISSION)
        return verdict, _alternatives(raw_positions[answer_at])

    def _decoder_matches(self, settings: object) -> bool:
        """Refuse a runtime that ignored the requested grammar or changed its sampler."""
        if not isinstance(settings, dict):
            return False
        return (
            settings.get("grammar") == self.grammar
            and settings.get("grammar_lazy") is False
            and settings.get("preserved_tokens") == [self.config.end_token_ids[0]]
            and settings.get("stop") == []
            and settings.get("n_predict") == self.output_limit
            and settings.get("n_probs") == len(prompt.first_token_prefixes())
            and settings.get("post_sampling_probs") is False
            and type(settings.get("temperature")) in (int, float)
            and settings["temperature"] == 0
        )


def _native_object(raw: str | None) -> dict[str, Any] | None:
    if raw is None:
        return None
    try:
        payload = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(payload, dict) or "choices" in payload or "error" in payload:
        return None
    return payload


def _token_id(value: object) -> TypeGuard[int]:
    return type(value) is int and value >= 0


def _positions(raw: list[Any]) -> tuple[EmittedToken, ...]:
    result: list[EmittedToken] = []
    try:
        for position in raw:
            octets = position["bytes"]
            if not isinstance(octets, list):
                raise TypeError("selected bytes must be an array")
            result.append(EmittedToken(position["id"], position["token"], tuple(octets)))
    except (KeyError, TypeError, ValueError):
        raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION) from None
    return tuple(result)


def _spelled(positions: tuple[EmittedToken, ...]) -> str:
    try:
        if all(
            token.text and token.text.encode("utf-8") == bytes(token.bytes) for token in positions
        ):
            return "".join(token.text for token in positions)
    except UnicodeEncodeError:
        pass
    raise EvidenceRefusedError(ReadingRefusalReason.INVALID_EMISSION)


def _alternatives(position: dict[str, Any]) -> tuple[TokenChoice, ...]:
    window = position.get("top_logprobs")
    if not isinstance(window, list):
        return ()
    try:
        choices = []
        for item in window:
            token_id, token, logprob = item["id"], item["token"], item["logprob"]
            if (
                not _token_id(token_id) or not isinstance(token, str)
                or type(logprob) not in (int, float) or not isfinite(logprob) or logprob > 0
            ):
                return ()
            choices.append(TokenChoice(token_id, token, logprob))
    except (KeyError, TypeError, OverflowError):
        return ()
    return tuple(sorted(choices, key=lambda choice: choice.logprob, reverse=True))


def transport_reply(raw: str) -> Completion:
    """Keep usage even on a bad completed response; leave thought in private raw evidence only."""
    try:
        reply = parse_completion(raw, answer_at=-1)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        reply = Completion(content="", raw_response=raw)
    if reply.usage_reported:
        return replace(reply, content="")
    payload = _native_object(raw) or {}
    sent, generated = payload.get("tokens_evaluated"), payload.get("tokens_predicted")
    return replace(
        reply,
        content="",
        prompt_tokens=sent if _token_id(sent) else 0,
        completion_tokens=generated if _token_id(generated) else 0,
        usage_reported=_token_id(sent) and _token_id(generated),
    )
