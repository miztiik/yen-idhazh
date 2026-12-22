"""Does native selected-token evidence survive parsing without changing other consumers?"""

from __future__ import annotations

import dataclasses
import json
from typing import Any

import pytest
from support.paths import FIXTURES_DIR, read_text

from idhazh.llm import server
from idhazh.llm.server import Completion, parse_completion


def _native_reply(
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


def test_selected_positions_are_not_ranked_alternatives() -> None:
    """Sorting the alternatives must not replace the token the decoder emitted."""
    raw = _native_reply(
        "UNCLEAR", pieces=(" ", "UN", "CLEAR"),
        alternatives=(("Sure", -0.01), (" UN", -2.0)),
    ).decode()
    reply = parse_completion(raw)

    assert reply.emitted_tokens == (
        server.EmittedToken(0, " ", (32,)),
        server.EmittedToken(1, "UN", (85, 78)),
        server.EmittedToken(2, "CLEAR", (67, 76, 69, 65, 82)),
    )
    assert reply.first_token_choices[0].token == "Sure"
    assert reply.raw_response == raw


@pytest.mark.parametrize(
    "position",
    [
        {},
        {"id": -1, "token": "YES", "bytes": [89]},
        {"id": True, "token": "YES", "bytes": [89]},
        {"id": "1", "token": "YES", "bytes": [89]},
        {"id": 1, "token": None, "bytes": [89]},
        {"id": 1, "token": "YES", "bytes": [256]},
        {"id": 1, "token": "YES", "bytes": [True]},
        {"id": 1, "token": "YES", "bytes": "YES"},
    ],
)
def test_invalid_optional_emission_does_not_fail_an_unrelated_completion(
    position: dict[str, object],
) -> None:
    reply = parse_completion(json.dumps({
        "content": "ordinary summary",
        "tokens_predicted": 3,
        "completion_probabilities": [position],
    }))

    assert reply.content == "ordinary summary"
    assert reply.completion_tokens == 3
    assert reply.emitted_tokens is None


def test_unreported_evidence_retains_compatible_defaults() -> None:
    assert Completion("ordinary summary").emitted_tokens is None
    assert Completion("ordinary summary").raw_response is None
    assert parse_completion('{"content":"ordinary summary"}').emitted_tokens is None
    assert parse_completion('{"choices":[{"message":{"content":"ordinary summary"}}]}').content == (
        "ordinary summary"
    )


def test_historical_alternatives_are_read_at_the_explicit_answer_position() -> None:
    recorded = read_text(
        FIXTURES_DIR / "completions" / "rendered" / "answer-behind-an-inline-think.json"
    )
    opening = parse_completion(recorded)
    answer = parse_completion(recorded, answer_at=2)
    past_the_end = parse_completion(recorded, answer_at=9)

    assert [choice.token for choice in opening.first_token_choices] == ["</think>", " So"]
    assert [choice.token for choice in answer.first_token_choices] == ["NO", "YES", "UN"]
    assert answer.first_token_choices[0].logprob == -0.88
    assert past_the_end.first_token_choices == ()


def test_an_explicit_answer_offset_excludes_earlier_positions() -> None:
    reply = parse_completion(_native_reply("YES", pieces=("thought", "Y", "ES")).decode(), answer_at=1)
    assert reply.emitted_tokens == (
        server.EmittedToken(1, "Y", (89,)), server.EmittedToken(2, "ES", (69, 83))
    )


def test_selected_token_values_are_validated_and_frozen() -> None:
    token = server.EmittedToken(1, "N", (78,))
    with pytest.raises(dataclasses.FrozenInstanceError):
        token.text = "Y"  # type: ignore[misc]
    with pytest.raises(ValueError, match="nonnegative"):
        server.EmittedToken(-1, "N", (78,))
    with pytest.raises(ValueError, match="byte range"):
        server.EmittedToken(1, "N", (256,))
