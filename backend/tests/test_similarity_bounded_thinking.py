"""Does the production reader make exactly one bounded request per article order?"""

import json
import math
from dataclasses import replace
from pathlib import Path

import pytest
from support.bounded_judge import (
    CLOSE_ID,
    FRAME_ID,
    WINDOW,
    bounded_markers,
    bounded_reply,
    bounded_settings,
    wire,
)
from support.judge_reader import ProtocolReplies

from idhazh.content_similarity_judge.model_reader import ModelReader
from idhazh.contracts.base import derive_text_digest
from idhazh.contracts.knobs.content_similarity_judge import BoundedThinkingConfig
from idhazh.contracts.story_similarity_pair_verdict import (
    BOUNDED_JUDGE_POLICY_VERSION,
    ReadingRefusalReason,
    SameStoryVerdict,
)
from idhazh.llm.server import EmittedToken, ProbeRefusedError
from idhazh.similarity import bounded_thinking, judge, prompt, stamps

LEFT = "River bridge opened on Monday."
RIGHT = "A bridge across the river opened Monday."


def test_one_bounded_request_per_order_preserves_disagreement_and_actual_cost(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    markers = bounded_markers(settings)
    request = judge.decode_body(settings, system="Rules", user="Pair", markers=markers)
    forward = bounded_reply(request, sent=47)
    reverse = bounded_reply(request, sent=53, thought=(), verdict=("NO",))
    replies = ProtocolReplies(wire(forward), wire(reverse), parse=bounded_thinking.transport_reply)

    reading = ModelReader(replies, markers).read_pair(LEFT, RIGHT, settings=settings)

    assert reading.calls == len(replies.decodes) == 2
    assert (reading.verdict, reading.verdict_swapped) == (SameStoryVerdict.YES, SameStoryVerdict.NO)
    assert reading.grammar_applied and not reading.usable
    assert reading.thinking_spans == 1
    assert reading.usage_reported and reading.prompt_tokens == 100
    assert reading.prompt_tokens_file_order == 47
    assert reading.completion_tokens == forward["tokens_predicted"] + reverse["tokens_predicted"]
    assert 0 < reading.decode_seconds_max <= reading.decode_seconds
    assert json.loads(reading.first_token_window) == [list(choice) for choice in WINDOW]
    yes, no = (math.exp(value) for _, value in WINDOW)
    assert reading.first_token_margin == pytest.approx((yes - no) / (yes + no))
    assert reading.first_token_margin_swapped == reading.first_token_margin

    grammar = (
        'root ::= !<[248069]>{0,64} <[248069]> <[271]> word\n'
        'word ::= " "? ("YES" | "NO" | "UNCLEAR")'
    )
    for (left, right), body in zip(((LEFT, RIGHT), (RIGHT, LEFT)), replies.decodes, strict=True):
        assert prompt.render_user_turn(left, right) in body["prompt"]
        assert body["prompt"].endswith("<think>\n") and "NO </think>" not in body["prompt"]
        assert body["grammar"] == grammar and body["grammar_lazy"] is False
        assert body["n_predict"] == 75 and "max_tokens" not in body
        assert body["temperature"] == 0.0 and body["n_probs"] == 25
        assert body["preserved_tokens"] == ["</think>"] and body["return_tokens"] is True
        assert body["stop"] == [] and body["post_sampling_probs"] is False
    stamp = stamps.judge_inputs(settings)
    assert stamp.judge_policy_version == BOUNDED_JUDGE_POLICY_VERSION
    assert stamp.grammar_digest == derive_text_digest(grammar)


@pytest.mark.parametrize(
    ("defect", "reason"),
    [
        ("wrong-grammar", ReadingRefusalReason.INVALID_EMISSION),
        ("positions-absent", ReadingRefusalReason.MISSING_EMISSION),
        ("missing-close", ReadingRefusalReason.MISSING_EMISSION),
        ("budget-overrun", ReadingRefusalReason.MISMATCHED_EMISSION),
        ("wrong-framing", ReadingRefusalReason.MISMATCHED_EMISSION),
        ("wrong-bytes", ReadingRefusalReason.MISMATCHED_EMISSION),
        ("wrong-text", ReadingRefusalReason.INVALID_EMISSION),
        ("extra-prose", ReadingRefusalReason.INVALID_LITERAL),
        ("limit-stop", ReadingRefusalReason.INVALID_LITERAL),
    ],
)
def test_completed_bad_evidence_refuses_only_that_order(
    tmp_path: Path, defect: str, reason: ReadingRefusalReason,
) -> None:
    settings = bounded_settings(tmp_path, budget=4)
    markers = bounded_markers(settings)
    decode = judge.decode_of(settings)
    body = decode.request(system="Rules", user="Pair", markers=markers)
    normal = bounded_reply(body, thought=("They agree.",), verdict=("YES",))
    broken = bounded_reply(body, thought=("They agree.",), verdict=("YES",))
    if defect == "wrong-grammar":
        broken["generation_settings"]["grammar"] = ""
    elif defect == "positions-absent":
        del broken["completion_probabilities"]
    elif defect == "missing-close":
        broken["tokens"][1] = 100
        broken["completion_probabilities"][1]["id"] = 100
    elif defect == "budget-overrun":
        broken = bounded_reply(body, thought=("loop",) * 5, verdict=("YES",))
    elif defect == "wrong-framing":
        broken["tokens"][2] = 999
    elif defect == "wrong-bytes":
        broken["content"] = broken["content"].removesuffix("YES") + "NO"
    elif defect == "wrong-text":
        broken["completion_probabilities"][-2]["token"] = "NO"
    elif defect == "extra-prose":
        broken = bounded_reply(body, thought=(), verdict=("YES", ". Because"))
    elif defect == "limit-stop":
        broken["stop_type"] = "limit"

    refused = judge.decision_of(bounded_thinking.transport_reply(wire(broken).decode()), decode=decode)
    assert refused.verdict is None and refused.reason is reason
    replies = ProtocolReplies(wire(broken), wire(normal), parse=bounded_thinking.transport_reply)
    reading = ModelReader(replies, markers).read_pair(LEFT, RIGHT, settings=settings)
    assert reading.calls == len(replies.decodes) == 2
    assert reading.verdict is None and reading.verdict_swapped is SameStoryVerdict.YES
    assert not reading.grammar_applied and not reading.usable
    assert reading.first_token_margin is None
    assert reading.completion_tokens == broken["tokens_predicted"] + normal["tokens_predicted"]


def test_probabilities_are_optional_but_usage_is_never_inferred(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    markers = bounded_markers(settings)
    body = judge.decode_body(settings, system="Rules", user="Pair", markers=markers)
    raw = bounded_reply(body, thought=("caf\u00e9",), verdict=("UN", "CLEAR"), window=())
    # Native position grouping may omit an earlier raw ID while UTF-8 is incomplete.
    raw["tokens"].insert(0, 900)
    del raw["tokens_predicted"]
    reply = bounded_thinking.transport_reply(wire(raw).decode())
    reader = ModelReader(
        ProtocolReplies(wire(raw), parse=bounded_thinking.transport_reply), markers
    )
    pair = reader.read_pair(LEFT, RIGHT, settings=settings)
    assert pair.usable and pair.verdict is SameStoryVerdict.UNCLEAR
    assert pair.first_token_margin is None and pair.first_token_window == ""
    assert not pair.usage_reported and pair.completion_tokens == 0
    assert reply.content == ""


def test_bounded_timeout_counts_both_actual_attempts_and_never_retries(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    markers = bounded_markers(settings)
    request = judge.decode_body(settings, system="Rules", user="Pair", markers=markers)
    completed = bounded_reply(request)
    replies = ProtocolReplies(
        wire(completed), TimeoutError("timed out"), parse=bounded_thinking.transport_reply,
    )
    with pytest.raises(judge.PairTimeoutError) as raised:
        ModelReader(replies, markers).read_pair(LEFT, RIGHT, settings=settings)
    assert raised.value.calls == len(replies.decodes) == 2
    assert raised.value.prompt_tokens == completed["tokens_evaluated"]
    assert raised.value.completion_tokens == completed["tokens_predicted"]
    assert 0 < raised.value.decode_seconds_max <= raised.value.decode_seconds


def test_tokenizer_and_template_mismatches_cannot_fall_back(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    decode = judge.decode_of(settings)
    assert decode.bounded is not None
    close = EmittedToken(CLOSE_ID, "</think>", tuple(b"</think>"))
    frame = EmittedToken(FRAME_ID, "\n\n", tuple(b"\n\n"))
    tokenizer = {"</think>": (close,), "</think>\n\n": (close, frame)}
    decode.bounded.prove_tokenizer(tokenizer.__getitem__)
    tokenizer["</think>\n\n"] = (close, replace(frame, token_id=999))
    with pytest.raises(ProbeRefusedError, match="tokenizer disagrees"):
        decode.bounded.prove_tokenizer(tokenizer.__getitem__)
    with pytest.raises(ProbeRefusedError, match="does not prefill"):
        decode.request(
            system="Rules", user="Pair",
            markers=replace(bounded_markers(settings), reply_opening_thinking="assistant\n"),
        )
    with pytest.raises(ValueError, match="grammar_lazy"):
        replace(decode, sampling={"grammar_lazy": True}).request(
            system="Rules", user="Pair", markers=bounded_markers(settings),
        )


@pytest.mark.parametrize("changes", [
    {"max_reasoning_tokens": 0},
    {"max_reasoning_tokens": 2001},
    {"end_token_ids": [CLOSE_ID, CLOSE_ID]},
    {"end_token_ids": [True, FRAME_ID]},
])
def test_budget_must_be_finite_and_configured_token_ids_exact(changes: dict[str, object]) -> None:
    with pytest.raises(ValueError):
        BoundedThinkingConfig.model_validate({
            "max_reasoning_tokens": 64, "end_token_ids": [CLOSE_ID, FRAME_ID],
        } | changes)
