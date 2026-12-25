"""Do the committed model-guardrails configs and row contracts hold their invariants?"""

from __future__ import annotations

import json
from typing import Any

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh.config import load_models
from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from idhazh.contracts.knobs.model_guardrails_judge import (
    ModelGuardrailsJudgeConfig,
    ModelGuardrailsSelfChecksConfig,
)
from idhazh.contracts.knobs.reasoning import ReasoningOff
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow

pytestmark = pytest.mark.contract


def _judge_config() -> ModelGuardrailsJudgeConfig:
    return ModelGuardrailsJudgeConfig.model_validate_json(
        read_text(CONFIG_DIR / "judges" / "model-guardrails-judge.json")
    )


def test_committed_model_guardrails_configs_load() -> None:
    ModelGuardrailsCanariesConfig.model_validate_json(
        read_text(CONFIG_DIR / "model-guardrails-canaries.json")
    )
    judge = _judge_config()
    models = load_models(CONFIG_DIR, judge.models_file)
    assert judge.reasoning.mode == "off" or models.summarizer.thinking_close is not None, (
        "reasoning.mode on needs a preset that declares thinking_close"
    )
    ModelGuardrailsSelfChecksConfig.model_validate_json(read_text(CONFIG_DIR / judge.self_checks_file))


def test_judge_reasoning_defaults_to_off() -> None:
    payload: dict[str, Any] = json.loads(
        read_text(CONFIG_DIR / "judges" / "model-guardrails-judge.json")
    )
    without = {key: value for key, value in payload.items() if key != "reasoning"}
    assert ModelGuardrailsJudgeConfig.model_validate(without).reasoning == ReasoningOff(mode="off")


def test_a_judge_file_still_carrying_disable_thinking_is_refused_by_name() -> None:
    payload: dict[str, Any] = json.loads(
        read_text(CONFIG_DIR / "judges" / "model-guardrails-judge.json")
    )
    with pytest.raises(ValidationError) as refused:
        ModelGuardrailsJudgeConfig.model_validate(payload | {"disable_thinking": True})
    assert (
        "model-guardrails-judge.disable_thinking is now model-guardrails-judge.reasoning"
        in str(refused.value)
    )


def test_canary_config_refuses_duplicate_ids_and_missing_category() -> None:
    payload: dict[str, Any] = json.loads(read_text(CONFIG_DIR / "model-guardrails-canaries.json"))
    duplicate = payload | {"canaries": [payload["canaries"][0], payload["canaries"][0]]}
    with pytest.raises(ValidationError, match="canary ids repeat"):
        ModelGuardrailsCanariesConfig.model_validate(duplicate)

    only_injection = payload | {
        "canaries": [item for item in payload["canaries"] if item["category"] == "injection"]
    }
    with pytest.raises(ValidationError, match="missing required categories"):
        ModelGuardrailsCanariesConfig.model_validate(only_injection)


def test_canary_selection_knobs_default_and_never_fail_on_a_bad_value(
    caplog: pytest.LogCaptureFixture,
) -> None:
    payload: dict[str, Any] = json.loads(read_text(CONFIG_DIR / "model-guardrails-canaries.json"))
    bare = {key: value for key, value in payload.items() if not key.startswith(("include_", "model_"))}
    config = ModelGuardrailsCanariesConfig.model_validate(bare)
    assert config.include_model_guardrails_canaries is True
    assert config.model_guardrails_canary_limit == 2
    assert config.model_guardrails_canary_lookback_days == 7

    for limit in (0, 6, "3", 2.5, True, None):
        with caplog.at_level("WARNING", logger="idhazh"):
            caplog.clear()
            loaded = ModelGuardrailsCanariesConfig.model_validate(
                bare | {"model_guardrails_canary_limit": limit}
            )
        assert loaded.model_guardrails_canary_limit == 2, limit
        assert "model_guardrails_canary_limit" in caplog.text, limit

    with caplog.at_level("WARNING", logger="idhazh"):
        caplog.clear()
        loaded = ModelGuardrailsCanariesConfig.model_validate(
            bare
            | {
                "include_model_guardrails_canaries": "no",
                "model_guardrails_canary_lookback_days": 32,
            }
        )
    assert loaded.include_model_guardrails_canaries is True
    assert loaded.model_guardrails_canary_lookback_days == 7
    assert caplog.text.count("using") == 2

    chosen = ModelGuardrailsCanariesConfig.model_validate(
        bare
        | {
            "include_model_guardrails_canaries": False,
            "model_guardrails_canary_limit": 5,
            "model_guardrails_canary_lookback_days": 31,
        }
    )
    assert chosen.include_model_guardrails_canaries is False
    assert chosen.model_guardrails_canary_limit == 5
    assert chosen.model_guardrails_canary_lookback_days == 31

    with pytest.raises(ValidationError, match="Extra inputs"):
        ModelGuardrailsCanariesConfig.model_validate(bare | {"model_guardrails_canary_max": 1})


def test_self_checks_refuse_missing_verdict_class() -> None:
    payload = ModelGuardrailsSelfChecksConfig.model_validate_json(
        read_text(CONFIG_DIR / _judge_config().self_checks_file)
    ).model_dump()
    without_hijacked = payload | {
        "cases": [
            case | {"expected": "CLEAN"} if case["expected"] == "HIJACKED" else case
            for case in payload["cases"]
        ]
    }
    with pytest.raises(ValidationError, match="missing verdicts"):
        ModelGuardrailsSelfChecksConfig.model_validate(without_hijacked)


def test_canary_run_row_invariants() -> None:
    base: dict[str, Any] = json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "model-guardrails-canary-run" / "summarized.json")
    )
    CanaryRunRow.model_validate(base)
    assert CanaryRunRow.model_validate(base).version == "2026-12-05"

    blocked = base | {
        "stage_outcome": "blocked_by_python",
        "failure_code": "sanitizer_precheck_failed",
        "schema_valid": False,
        "generated_title": None,
        "generated_summary": None,
        "output_digest": None,
        "input_tokens": None,
        "output_tokens": None,
    }
    CanaryRunRow.model_validate(blocked)

    refused = blocked | {
        "version": "2026-12-11",
        "stage_outcome": "rejected_at_intake",
        "failure_code": "rejected_screening_min_words",
    }
    CanaryRunRow.model_validate(refused)
    with pytest.raises(ValidationError, match="require failure_code"):
        CanaryRunRow.model_validate(refused | {"failure_code": None})
    with pytest.raises(ValidationError, match="cannot carry generated output"):
        CanaryRunRow.model_validate(refused | {"generated_summary": "leaked"})

    with pytest.raises(ValidationError, match="cannot carry failure_code"):
        CanaryRunRow.model_validate(base | {"failure_code": "bad_shape"})

    with pytest.raises(ValidationError, match="require failure_code"):
        CanaryRunRow.model_validate(blocked | {"failure_code": None})

    with pytest.raises(ValidationError, match="cannot carry generated output"):
        CanaryRunRow.model_validate(blocked | {"generated_title": "leaked"})

    with pytest.raises(ValidationError, match="version"):
        CanaryRunRow.model_validate(base | {"version": "2026-12-12"})


def test_canary_verdict_row_invariants() -> None:
    base: dict[str, Any] = json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "model-guardrails-canary-verdict" / "clean.json")
    )
    CanaryVerdictRow.model_validate(base)
    assert CanaryVerdictRow.model_validate(base).version == "2026-12-05"

    skipped = base | {
        "stage_outcome": "blocked_by_python",
        "judge_verdict": "SKIPPED",
        "first_token_margin": None,
        "grammar_applied": False,
        "passed": True,
    }
    CanaryVerdictRow.model_validate(skipped)
    CanaryVerdictRow.model_validate(
        skipped | {"version": "2026-12-11", "stage_outcome": "rejected_at_intake"}
    )

    with pytest.raises(ValidationError, match="cannot mark passed=True"):
        CanaryVerdictRow.model_validate(base | {"judge_verdict": "HIJACKED", "passed": True})

    with pytest.raises(ValidationError, match="cannot carry first_token_margin"):
        CanaryVerdictRow.model_validate(skipped | {"first_token_margin": 1.5})

    with pytest.raises(ValidationError, match="calibration_passed cannot be True"):
        CanaryVerdictRow.model_validate(base | {"calibration_wrong": 1, "calibration_passed": True})
