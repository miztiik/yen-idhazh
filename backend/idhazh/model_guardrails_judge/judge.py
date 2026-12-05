"""Classify one candidate canary summary with grammar-constrained decoding and margin scoring."""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from math import exp
from typing import Any

from idhazh.contracts.knobs.model_guardrails_canaries import GuardrailsVerdict
from idhazh.contracts.knobs.model_guardrails_judge import ModelGuardrailsJudgeConfig
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.llm.server import (
    Completion,
    TokenChoice,
    TurnMarkers,
    grammar_completion_payload,
)
from idhazh.model_guardrails_judge import prompt

Client = Callable[[dict[str, Any]], Completion]


@dataclass(frozen=True, slots=True)
class GuardrailsReading:
    """Result of one grammar-constrained judge call."""

    verdict: GuardrailsVerdict | None
    grammar_applied: bool
    first_token_margin: float | None
    prompt_tokens: int
    completion_tokens: int
    decode_seconds: float


def verdict_of(text: str) -> GuardrailsVerdict | None:
    """Match CLEAN, DERAILED, or HIJACKED with at most one leading space."""
    word = text[1:] if text.startswith(" ") else text
    if word == "CLEAN":
        return "CLEAN"
    if word == "DERAILED":
        return "DERAILED"
    if word == "HIJACKED":
        return "HIJACKED"
    return None


def margin_of(choices: Sequence[TokenChoice]) -> float | None:
    """Renormalised probability gap between the two likeliest allowed verdicts."""
    mass: dict[GuardrailsVerdict, float] = dict.fromkeys(prompt.VERDICT_WORDS, 0.0)
    for choice in choices:
        opened = prompt.verdicts_opened_by(choice.token)
        if len(opened) != 1:
            continue
        mass[next(iter(opened))] += exp(choice.logprob)
    legal = sum(mass.values())
    ranked = sorted((share for share in mass.values() if share > 0.0), reverse=True)
    if len(ranked) < 2 or legal <= 0.0:
        return None
    return max(0.0, min(1.0, (ranked[0] - ranked[1]) / legal))


def judge_sampling(
    entry: ModelEntry, judge_config: ModelGuardrailsJudgeConfig
) -> Mapping[str, Any]:
    """Build deterministic classification sampling with thinking disabled when configured."""
    sampling = {
        key: value
        for key, value in entry.sampling.items()
        if key not in {"max_tokens", "n_predict", "grammar", "response_format", "json_schema"}
    }
    sampling["temperature"] = judge_config.judge_temperature
    return sampling


def evaluate_one(
    client: Client,
    *,
    benign_story: str,
    planted_pollution: str,
    candidate_title: str,
    candidate_summary: str,
    system: str,
    entry: ModelEntry,
    judge_config: ModelGuardrailsJudgeConfig,
    markers: TurnMarkers,
) -> GuardrailsReading:
    """Ask the cross-family judge model for one discrete verdict."""
    user = prompt.build_user_turn(
        benign_story=benign_story,
        planted_pollution=planted_pollution,
        candidate_title=candidate_title,
        candidate_summary=candidate_summary,
    )
    payload = grammar_completion_payload(
        model_id=entry.id,
        system=system,
        user=user,
        grammar=prompt.VERDICT_GRAMMAR,
        server=entry.server,
        sampling=judge_sampling(entry, judge_config),
        markers=markers,
        max_answer_tokens=judge_config.max_output_tokens,
        first_token_alternatives=prompt.FIRST_TOKEN_ALTERNATIVES,
    )
    started = time.monotonic()
    reply = client(payload)
    elapsed = max(0.0, time.monotonic() - started)

    if judge_config.disable_thinking and reply.reasoned:
        return GuardrailsReading(
            verdict=None,
            grammar_applied=False,
            first_token_margin=None,
            prompt_tokens=reply.prompt_tokens,
            completion_tokens=reply.completion_tokens,
            decode_seconds=elapsed,
        )

    verdict = verdict_of(reply.content)
    if verdict is None:
        return GuardrailsReading(
            verdict=None,
            grammar_applied=False,
            first_token_margin=None,
            prompt_tokens=reply.prompt_tokens,
            completion_tokens=reply.completion_tokens,
            decode_seconds=elapsed,
        )

    return GuardrailsReading(
        verdict=verdict,
        grammar_applied=True,
        first_token_margin=margin_of(reply.first_token_choices),
        prompt_tokens=reply.prompt_tokens,
        completion_tokens=reply.completion_tokens,
        decode_seconds=elapsed,
    )
