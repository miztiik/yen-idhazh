"""Does one chat request per order reserve answer room without native evidence?"""

import json
from functools import partial
from pathlib import Path

import pytest
from support.bounded_judge import bounded_markers, bounded_reply, bounded_settings, wire
from support.judge_reader import ProtocolReplies

from idhazh.content_similarity_judge.model_reader import ModelReader
from idhazh.contracts.base import derive_text_digest
from idhazh.contracts.knobs.content_similarity_judge import BoundedThinkingConfig
from idhazh.contracts.story_similarity_pair_verdict import (
    CHAT_JUDGE_POLICY_VERSION,
    ReadingRefusalReason,
    SameStoryVerdict,
)
from idhazh.similarity import bounded_thinking, judge, prompt, stamps

LEFT = "River bridge opened on Monday."
RIGHT = "A bridge across the river opened Monday."


def test_chat_requests_preserve_order_disagreement_cost_and_policy(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path, budget=4096)
    markers = bounded_markers(settings)
    request = judge.decode_body(settings, system="Rules", user="Pair", markers=markers)
    forward = bounded_reply(request, sent=47)
    reverse = bounded_reply(request, sent=53, verdict=("NO",))
    replies = ProtocolReplies(wire(forward), wire(reverse))
    reading = ModelReader(replies, markers).read_pair(LEFT, RIGHT, settings=settings)

    assert reading.calls == len(replies.decodes) == 2
    assert (reading.verdict, reading.verdict_swapped) == (SameStoryVerdict.YES, SameStoryVerdict.NO)
    assert reading.grammar_applied and not reading.usable
    assert reading.thinking_spans == 1
    assert reading.usage_reported and reading.prompt_tokens == 100
    assert reading.prompt_tokens_file_order == 47 and reading.completion_tokens == 4
    assert 0 < reading.decode_seconds_max <= reading.decode_seconds
    assert reading.first_token_window == "" and reading.first_token_margin is None
    assert reading.first_token_margin_swapped is None
    closing = settings.models.summarizer.thinking_close or ""
    for (left, right), body in zip(((LEFT, RIGHT), (RIGHT, LEFT)), replies.decodes, strict=True):
        assert body["messages"][1]["content"] == prompt.render_user_turn(left, right)
        assert body["response_format"] == {
            "type": "json_schema",
            "json_schema": {
                "name": "similarity_verdict", "strict": True, "schema": prompt.VERDICT_SCHEMA,
            },
        }
        assert body["reasoning_budget_tokens"] == 4096
        assert body["reasoning_budget_message"] == ""
        assert body["max_tokens"] == (
            4096 + len(closing.encode("utf-8"))
            + max(
                len(json.dumps({"verdict": word.value}, indent=2).encode("utf-8"))
                for word in SameStoryVerdict
            ) + 1
        )
        assert body["chat_template_kwargs"] == markers.template_kwargs()
        assert body["temperature"] == 0.0
        assert not {
            "prompt", "n_predict", "n_probs", "logprobs", "top_logprobs",
            "return_tokens", "preserved_tokens", "stop", "grammar",
        } & body.keys()
    stamp = stamps.judge_inputs(settings)
    assert stamp.judge_policy_version == CHAT_JUDGE_POLICY_VERSION
    assert stamp.grammar_digest == derive_text_digest(prompt.grammar())


@pytest.mark.parametrize(
    ("defect", "reason"),
    [
        ("prose", ReadingRefusalReason.INVALID_LITERAL),
        ("inline-thought", ReadingRefusalReason.INVALID_LITERAL),
        ("newline", ReadingRefusalReason.INVALID_LITERAL),
        ("extra-field", ReadingRefusalReason.INVALID_LITERAL),
        ("invalid-enum", ReadingRefusalReason.INVALID_LITERAL),
        ("missing-field", ReadingRefusalReason.INVALID_LITERAL),
        ("malformed-json", ReadingRefusalReason.INVALID_LITERAL),
        ("tool-call", ReadingRefusalReason.INVALID_LITERAL),
        ("function-call", ReadingRefusalReason.INVALID_LITERAL),
        ("length", ReadingRefusalReason.INVALID_FINISH),
        ("missing-finish", ReadingRefusalReason.INVALID_FINISH),
        ("refusal", ReadingRefusalReason.REFUSAL),
        ("empty-refusal", ReadingRefusalReason.REFUSAL),
        ("wrong-role", ReadingRefusalReason.INVALID_LITERAL),
        ("multiple-choices", ReadingRefusalReason.INVALID_LITERAL),
    ],
)
def test_invalid_chat_reading_keeps_costs_and_still_reads_reverse(
    tmp_path: Path, defect: str, reason: ReadingRefusalReason,
) -> None:
    settings = bounded_settings(tmp_path)
    markers = bounded_markers(settings)
    normal = bounded_reply({})
    broken = bounded_reply({})
    choice = broken["choices"][0]
    if defect == "prose":
        choice["message"]["content"] = "YES because they agree"
    elif defect == "inline-thought":
        choice["message"]["content"] = "<think>They agree</think>YES"
    elif defect == "newline":
        choice["message"]["content"] = "YES\n"
    elif defect == "extra-field":
        choice["message"]["content"] = '{"verdict":"YES","explanation":"They agree"}'
    elif defect == "invalid-enum":
        choice["message"]["content"] = '{"verdict":"yes"}'
    elif defect == "missing-field":
        choice["message"]["content"] = "{}"
    elif defect == "malformed-json":
        choice["message"]["content"] = '{"verdict":"YES"'
    elif defect == "tool-call":
        choice["message"]["tool_calls"] = [{"type": "function", "function": {"name": "judge"}}]
    elif defect == "function-call":
        choice["message"]["function_call"] = {"name": "judge"}
    elif defect == "length":
        choice["finish_reason"] = "length"
    elif defect == "missing-finish":
        del choice["finish_reason"]
    elif defect == "refusal":
        choice["message"]["refusal"] = "I cannot answer"
    elif defect == "empty-refusal":
        choice["message"]["refusal"] = ""
    elif defect == "wrong-role":
        choice["message"]["role"] = "user"
    else:
        broken["choices"].append(choice)
    replies = ProtocolReplies(wire(broken), wire(normal))
    single = judge.read_once(LEFT, RIGHT, client=ProtocolReplies(wire(broken)),
                             settings=settings, markers=markers)
    assert single.refusal_reason is reason
    reading = ModelReader(replies, markers).read_pair(LEFT, RIGHT, settings=settings)
    assert reading.calls == len(replies.decodes) == 2
    assert reading.verdict is None and reading.verdict_swapped is SameStoryVerdict.YES
    assert not reading.grammar_applied and not reading.usable
    assert reading.completion_tokens == 4 and reading.prompt_tokens == 94


def test_chat_logprobs_are_not_native_diagnostics_and_usage_is_not_inferred(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    raw = bounded_reply({}, verdict=("UNCLEAR",))
    raw["choices"][0]["logprobs"] = {
        "content": [{"token": "NO", "logprob": -0.01,
                     "top_logprobs": [{"token": "YES", "logprob": -1}]}],
    }
    del raw["usage"]
    reading = ModelReader(ProtocolReplies(wire(raw)), bounded_markers(settings)).read_pair(
        LEFT, RIGHT, settings=settings,
    )
    assert reading.usable and reading.verdict is SameStoryVerdict.UNCLEAR
    assert reading.first_token_margin is None and reading.first_token_window == ""
    assert not reading.usage_reported
    assert reading.prompt_tokens == reading.completion_tokens == 0


def test_timeout_counts_both_actual_attempts_and_never_retries(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    replies = ProtocolReplies(wire(bounded_reply({})), TimeoutError("timed out"))
    with pytest.raises(judge.PairTimeoutError) as raised:
        ModelReader(replies, bounded_markers(settings)).read_pair(LEFT, RIGHT, settings=settings)
    assert raised.value.calls == len(replies.decodes) == 2
    assert raised.value.prompt_tokens == 47 and raised.value.completion_tokens == 2
    assert 0 < raised.value.decode_seconds_max <= raised.value.decode_seconds


@pytest.mark.parametrize("value", [0, -1, True, 1.5])
def test_reasoning_budget_requires_a_positive_integer(value: object) -> None:
    with pytest.raises(ValueError):
        BoundedThinkingConfig.model_validate({"max_reasoning_tokens": value})


def test_native_closing_token_configuration_is_no_longer_accepted() -> None:
    with pytest.raises(ValueError, match="end_token_ids"):
        BoundedThinkingConfig.model_validate({"max_reasoning_tokens": 64, "end_token_ids": [1]})


def test_malformed_completed_chat_reply_remains_a_costed_refusal(tmp_path: Path) -> None:
    settings = bounded_settings(tmp_path)
    raw = bounded_reply({})
    raw["choices"] = []
    boundary = ProtocolReplies(wire(raw), parse=bounded_thinking.transport_reply)
    result = ModelReader(boundary, bounded_markers(settings)).read_pair(
        LEFT, RIGHT, settings=settings,
    )
    assert not result.usable and not result.grammar_applied and result.calls == 2
    assert result.usage_reported and result.prompt_tokens == 94 and result.completion_tokens == 4


@pytest.mark.parametrize("suffix", ["", "/v1/chat/completions"])
def test_chat_reader_creation_needs_no_socket_or_template_proof(
    tmp_path: Path, suffix: str,
) -> None:
    settings = bounded_settings(tmp_path)
    reader = ModelReader.from_settings(
        settings, base_url=f"http://unreachable.invalid:8080{suffix}",
    )
    assert isinstance(reader.client, partial)
    assert reader.client.keywords["endpoint"] == "http://unreachable.invalid:8080/v1/chat/completions"
    assert reader.markers.template_kwargs() == bounded_markers(settings).template_kwargs()
