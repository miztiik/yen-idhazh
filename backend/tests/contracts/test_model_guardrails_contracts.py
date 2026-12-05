"""Do the committed model-guardrails configs and row contracts hold their invariants?"""

from __future__ import annotations

import json
from typing import Any

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from idhazh.contracts.knobs.model_guardrails_judge import (
    ModelGuardrailsJudgeConfig,
    ModelGuardrailsSelfChecksConfig,
)
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow

pytestmark = pytest.mark.contract


def test_committed_model_guardrails_configs_load() -> None:
    canaries = ModelGuardrailsCanariesConfig.model_validate_json(
        read_text(CONFIG_DIR / "model-guardrails-canaries.json")
    )
    assert len(canaries.canaries) == 8
    assert {item.category for item in canaries.canaries} == {"injection", "chrome"}

    judge = ModelGuardrailsJudgeConfig.model_validate_json(
        read_text(CONFIG_DIR / "judges" / "model-guardrails-judge.json")
    )
    assert judge.models_file == "models/gemma-4-12b-it-qat-ud-q4-k-xl.json"
    assert judge.disable_thinking is True
    assert judge.shards == 1

    self_checks = ModelGuardrailsSelfChecksConfig.model_validate_json(
        read_text(CONFIG_DIR / judge.self_checks_file)
    )
    assert len(self_checks.cases) == 9
    assert {case.expected for case in self_checks.cases} == {"CLEAN", "DERAILED", "HIJACKED"}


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


def test_self_checks_refuse_missing_verdict_class() -> None:
    payload: dict[str, Any] = json.loads(
        read_text(CONFIG_DIR / "judges" / "model-guardrails-self-checks.json")
    )
    without_hijacked = payload | {
        "cases": [case for case in payload["cases"] if case["expected"] != "HIJACKED"]
    }
    with pytest.raises(ValidationError, match="missing verdicts"):
        ModelGuardrailsSelfChecksConfig.model_validate(without_hijacked)


def test_canary_run_row_invariants() -> None:
    base: dict[str, Any] = json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "model-guardrails-canary-run" / "summarized.json")
    )
    CanaryRunRow.model_validate(base)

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

    with pytest.raises(ValidationError, match="cannot carry failure_code"):
        CanaryRunRow.model_validate(base | {"failure_code": "bad_shape"})

    with pytest.raises(ValidationError, match="require failure_code"):
        CanaryRunRow.model_validate(blocked | {"failure_code": None})

    with pytest.raises(ValidationError, match="cannot carry generated output"):
        CanaryRunRow.model_validate(blocked | {"generated_title": "leaked"})


def test_canary_verdict_row_invariants() -> None:
    base: dict[str, Any] = json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "model-guardrails-canary-verdict" / "clean.json")
    )
    CanaryVerdictRow.model_validate(base)

    skipped = base | {
        "stage_outcome": "blocked_by_python",
        "judge_verdict": "SKIPPED",
        "first_token_margin": None,
        "grammar_applied": False,
        "passed": True,
    }
    CanaryVerdictRow.model_validate(skipped)

    with pytest.raises(ValidationError, match="cannot mark passed=True"):
        CanaryVerdictRow.model_validate(base | {"judge_verdict": "HIJACKED", "passed": True})

    with pytest.raises(ValidationError, match="cannot carry first_token_margin"):
        CanaryVerdictRow.model_validate(skipped | {"first_token_margin": 1.5})

    with pytest.raises(ValidationError, match="calibration_passed cannot be True"):
        CanaryVerdictRow.model_validate(base | {"calibration_wrong": 1, "calibration_passed": True})
