"""Does the Python copy of the reasoning setting accept and refuse what its TypeScript twin does?"""

from __future__ import annotations

import pytest
from pydantic import TypeAdapter, ValidationError

from idhazh.contracts.knobs.reasoning import ReasoningOff, ReasoningOn, ReasoningSetting

pytestmark = pytest.mark.contract

# `packages/common-contracts/test/declare-reasoning-setting.test.ts` runs these cases under the
# same names against the Zod copy.
ADAPTER: TypeAdapter[ReasoningOff | ReasoningOn] = TypeAdapter(ReasoningSetting)


def _accepts(value: object) -> bool:
    try:
        ADAPTER.validate_python(value)
    except ValidationError:
        return False
    return True


def test_reasoning_setting_accepts_off_on_and_on_with_a_budget() -> None:
    assert isinstance(ADAPTER.validate_python({"mode": "off"}), ReasoningOff)
    on = ADAPTER.validate_python({"mode": "on"})
    assert isinstance(on, ReasoningOn) and on.budget_tokens is None
    capped = ADAPTER.validate_python({"mode": "on", "budget_tokens": 128})
    assert isinstance(capped, ReasoningOn) and capped.budget_tokens == 128
    assert _accepts({"mode": "on", "budget_tokens": 1})


def test_reasoning_setting_round_trips_through_its_own_dump() -> None:
    for value in ({"mode": "off"}, {"mode": "on"}, {"mode": "on", "budget_tokens": 128}):
        setting = ADAPTER.validate_python(value)
        assert setting.model_dump() == value
        assert ADAPTER.validate_python(setting.model_dump()) == setting
        assert ADAPTER.validate_json(setting.model_dump_json()) == setting


def test_the_reasoning_on_schema_offers_no_null_budget() -> None:
    budget = ReasoningOn.model_json_schema()["properties"]["budget_tokens"]
    assert budget["type"] == "integer" and budget["minimum"] == 1


def test_reasoning_setting_refuses_a_budget_that_is_not_a_whole_number_of_at_least_one() -> None:
    for budget in (0, -1, 1.5, "128", None, True):
        assert not _accepts({"mode": "on", "budget_tokens": budget}), budget
    with pytest.raises(ValidationError, match="null is not a second spelling"):
        ADAPTER.validate_python({"mode": "on", "budget_tokens": None})


def test_reasoning_setting_refuses_a_budget_on_off() -> None:
    assert not _accepts({"mode": "off", "budget_tokens": 128})


def test_reasoning_setting_refuses_a_missing_or_unknown_mode_and_extra_keys() -> None:
    refused: list[object] = [
        {"mode": "auto"},
        {"budget_tokens": 128},
        {"mode": "off", "extra": 1},
        {"mode": "on", "extra": 1},
        "off",
        None,
    ]
    for value in refused:
        assert not _accepts(value), value
