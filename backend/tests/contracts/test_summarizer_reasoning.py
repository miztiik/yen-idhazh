"""Does the Python copy of the digest's `summarizer_reasoning` accept and refuse what its TypeScript twin does, and does the digest follow it?"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from support.paths import read_text

from idhazh import config
from idhazh.contracts import canonical_json
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.reasoning import ReasoningOff, ReasoningOn, ReasoningSetting
from idhazh.contracts.knobs.summarizer_reasoning import choose_digest_thinking_close

from ._fixtures import copy_config, entry_with

pytestmark = pytest.mark.contract

# The first four tests run under the same names as the cases in
# `packages/common-contracts/test/declare-summarizer-reasoning.test.ts`, and the two sentences
# below are spelled out in both languages' tests so that an edit to one copy fails.
BUDGET_REFUSAL = (
    "summarizer_reasoning takes no budget_tokens: the digest does not cap thinking separately, "
    "and sampling.max_tokens in the model file bounds the whole reply. Leave budget_tokens out."
)
THINKING_REFUSAL = (
    'The digest sets summarizer_reasoning.mode "on", but {preset} declares no thinking_close, '
    "so its model cannot think. Remove summarizer_reasoning, set its mode "
    '"off", or name a preset that declares thinking_close.'
)
CLOSE = "</think>"

#: What the digest's run thinks with, for each way a setting and a preset can meet.
DECISIONS = [
    pytest.param(None, CLOSE, CLOSE, id="absent-and-the-preset-thinks"),
    pytest.param(None, None, None, id="absent-and-the-preset-does-not"),
    pytest.param({"mode": "off"}, CLOSE, None, id="off-stops-a-thinking-preset"),
    pytest.param({"mode": "off"}, None, None, id="off-on-a-preset-that-does-not-think"),
    pytest.param({"mode": "on"}, CLOSE, CLOSE, id="on-and-the-preset-thinks"),
]


def _app(setting: object) -> AppConfig:
    return AppConfig.model_validate(
        {"models_file": "models/test.json", "summarizer_reasoning": setting}
    )


def _setting(value: object) -> ReasoningSetting | None:
    return None if value is None else _app(value).summarizer_reasoning


def _accepts(value: object) -> bool:
    try:
        _app(value)
    except ValidationError:
        return False
    return True


def _set_summarizer_reasoning(root: Path, setting: object) -> None:
    path = root / "config" / "idhazh.json"
    path.write_text(
        canonical_json({**json.loads(read_text(path)), "summarizer_reasoning": setting}),
        encoding="utf-8",
        newline="\n",
    )


def test_summarizer_reasoning_accepts_off_and_on() -> None:
    assert isinstance(_app({"mode": "off"}).summarizer_reasoning, ReasoningOff)
    on = _app({"mode": "on"}).summarizer_reasoning
    assert isinstance(on, ReasoningOn) and on.budget_tokens is None


def test_summarizer_reasoning_round_trips_through_its_own_dump() -> None:
    for value in ({"mode": "off"}, {"mode": "on"}):
        app = _app(value)
        assert json.loads(app.to_json())["summarizer_reasoning"] == value
        assert AppConfig.from_json(app.to_json()) == app


def test_summarizer_reasoning_refuses_a_budget_by_name_in_the_words_the_typescript_contract_uses() -> None:
    with pytest.raises(ValidationError) as raised:
        _app({"mode": "on", "budget_tokens": 128})
    assert [error["msg"] for error in raised.value.errors()] == [f"Value error, {BUDGET_REFUSAL}"]


def test_summarizer_reasoning_refuses_what_the_shared_vocabulary_refuses() -> None:
    refused: list[object] = [
        {"mode": "on", "budget_tokens": 0},
        {"mode": "on", "budget_tokens": None},
        {"mode": "off", "budget_tokens": 128},
        {"mode": "auto"},
        {"budget_tokens": 128},
        {"mode": "off", "extra": 1},
        {"mode": "on", "extra": 1},
        "off",
        None,
    ]
    for value in refused:
        assert not _accepts(value), value


def test_an_absent_summarizer_reasoning_is_none_and_a_dump_leaves_it_out() -> None:
    app = AppConfig.model_validate({"models_file": "models/test.json"})
    assert app.summarizer_reasoning is None
    assert "summarizer_reasoning" not in json.loads(app.to_json())
    assert AppConfig.from_json(app.to_json()) == app


@pytest.mark.parametrize(("setting", "declared", "closes_with"), DECISIONS)
def test_the_digest_thinks_as_its_preset_declares_unless_summarizer_reasoning_says_otherwise(
    setting: object, declared: str | None, closes_with: str | None
) -> None:
    assert (
        choose_digest_thinking_close(
            _setting(setting), thinking_close=declared, declared_by="models/test.json"
        )
        == closes_with
    )


def test_on_against_a_preset_that_declares_no_thinking_close_is_refused_by_name() -> None:
    with pytest.raises(ValueError) as raised:
        choose_digest_thinking_close(
            _setting({"mode": "on"}), thinking_close=None, declared_by="models/test.json"
        )
    assert str(raised.value) == THINKING_REFUSAL.format(preset="models/test.json")


def test_config_load_refuses_on_against_the_selected_preset_when_it_cannot_think(
    tmp_path: Path,
) -> None:
    pointer = copy_config(tmp_path, models=entry_with(thinking_close=None))
    _set_summarizer_reasoning(tmp_path, {"mode": "on"})
    with pytest.raises(ValueError) as raised:
        config.load(tmp_path / "config")
    assert str(raised.value) == THINKING_REFUSAL.format(preset=pointer)

    (tmp_path / "config" / pointer).write_text(
        canonical_json(entry_with(thinking_close=CLOSE)), encoding="utf-8", newline="\n"
    )
    assert config.load(tmp_path / "config").app.summarizer_reasoning == ReasoningOn(mode="on")
    _set_summarizer_reasoning(tmp_path, {"mode": "off"})
    assert config.load(tmp_path / "config").app.summarizer_reasoning == ReasoningOff(mode="off")
