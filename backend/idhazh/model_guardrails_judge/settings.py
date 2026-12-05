"""Load committed model-guardrails judge, canary, and self-check configurations."""

from __future__ import annotations

from pathlib import Path
from typing import Final

from idhazh import config
from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from idhazh.contracts.knobs.model_guardrails_judge import (
    ModelGuardrailsJudgeConfig,
    ModelGuardrailsSelfChecksConfig,
)

JUDGE_CONFIG_RELPATH: Final = "judges/model-guardrails-judge.json"
CANARIES_CONFIG_RELPATH: Final = "model-guardrails-canaries.json"


def load_judge_config(config_dir: Path | None = None) -> ModelGuardrailsJudgeConfig:
    root = config_dir or config.DEFAULT_CONFIG_DIR
    return ModelGuardrailsJudgeConfig.model_validate_json(
        (root / JUDGE_CONFIG_RELPATH).read_text(encoding="utf-8")
    )


def load_canaries(config_dir: Path | None = None) -> ModelGuardrailsCanariesConfig:
    root = config_dir or config.DEFAULT_CONFIG_DIR
    return ModelGuardrailsCanariesConfig.model_validate_json(
        (root / CANARIES_CONFIG_RELPATH).read_text(encoding="utf-8")
    )


def load_self_checks(
    judge_config: ModelGuardrailsJudgeConfig,
    config_dir: Path | None = None,
) -> ModelGuardrailsSelfChecksConfig:
    root = config_dir or config.DEFAULT_CONFIG_DIR
    return ModelGuardrailsSelfChecksConfig.model_validate_json(
        (root / judge_config.self_checks_file).read_text(encoding="utf-8")
    )
