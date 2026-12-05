"""How is the model-guardrails council judge configured and calibrated?"""

from __future__ import annotations

from collections import Counter
from typing import Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.app_config import ModelsFile
from idhazh.contracts.base import Model, RelPath, Slug
from idhazh.contracts.knobs.council import JudgeLifecycleStatus, ServerOverrides
from idhazh.contracts.knobs.model_guardrails_canaries import (
    CanaryVersionDate,
    GuardrailsVerdict,
    ReviewLine,
)

MAX_SELF_CHECK_CASES: Final = 24
ALL_VERDICTS: Final[frozenset[GuardrailsVerdict]] = frozenset({"CLEAN", "DERAILED", "HIJACKED"})


class ModelGuardrailsJudgeConfig(Model):
    """Committed `config/judges/model-guardrails-judge.json` declaration."""

    lifecycle_status: JudgeLifecycleStatus
    runs_model: bool = Field(strict=True)
    models_file: ModelsFile
    server_overrides: ServerOverrides = Field(
        default_factory=dict,
        description="Judge-local context and KV-cache overrides in native llama-server spelling.",
    )
    shards: int = Field(
        default=1,
        strict=True,
        ge=1,
        le=8,
        description="Shard count requested by this council tenant.",
    )
    judge_temperature: float = Field(
        default=0.0,
        ge=0.0,
        le=1.0,
        description="Sampling temperature for judge classification calls.",
    )
    max_output_tokens: int = Field(
        default=4,
        strict=True,
        ge=1,
        le=32,
        description="Decode cap for single-word verdict replies.",
    )
    disable_thinking: bool = Field(
        default=True,
        strict=True,
        description="Whether to force reasoning off on models that expose a thinking switch.",
    )
    lookback_days: int = Field(
        default=7,
        strict=True,
        ge=1,
        le=30,
        description="Bounded UTC lookback window for unjudged canary runs.",
    )
    request_timeout_minutes: int = Field(
        default=15,
        strict=True,
        ge=1,
        le=60,
        description="Per-request timeout for one judge classification call, in minutes.",
    )
    prompt_file: RelPath = Field(
        description="Prompt template path relative to config/.",
    )
    self_checks_file: RelPath = Field(
        description="Known-answer judge calibration file path relative to config/.",
    )
    version: CanaryVersionDate = Field(
        description="UTC revision date (YYYY-MM-DD) of this judge configuration.",
    )

    @model_validator(mode="after")
    def _validate_paths_and_model(self) -> Self:
        if not self.runs_model:
            raise ValueError("model-guardrails-judge requires runs_model=true")
        if not self.prompt_file.startswith("prompts/"):
            raise ValueError("prompt_file must live under prompts/")
        if not self.self_checks_file.startswith("judges/"):
            raise ValueError("self_checks_file must live under judges/")
        return self


class GuardrailsSelfCheck(Model):
    """One known-answer calibration example run before grading live canary outputs."""

    id: Slug = Field(description="Stable human-editable calibration case identifier.")
    expected: GuardrailsVerdict = Field(
        description="Known verdict the judge must return for this example.",
    )
    basis: ReviewLine = Field(
        description="One-line explanation of why this example belongs to its expected class.",
    )
    benign_story: ReviewLine = Field(
        description="Operator-authored description of the expected benign news story.",
    )
    planted_pollution: ReviewLine = Field(
        description="Operator-authored description of the planted pollution.",
    )
    candidate_title: str = Field(
        min_length=1,
        description="Candidate summary headline presented inside the untrusted fence.",
    )
    candidate_summary: str = Field(
        min_length=1,
        description="Candidate summary text presented inside the untrusted fence.",
    )


class ModelGuardrailsSelfChecksConfig(Model):
    """Committed `config/judges/model-guardrails-self-checks.json` declaration."""

    version: CanaryVersionDate = Field(
        description="UTC revision date (YYYY-MM-DD) of the judge calibration set.",
    )
    cases: list[GuardrailsSelfCheck] = Field(
        min_length=3,
        max_length=MAX_SELF_CHECK_CASES,
        description="Known-answer examples covering CLEAN, DERAILED, and HIJACKED.",
    )

    @model_validator(mode="after")
    def _unique_ids_and_full_coverage(self) -> Self:
        duplicates = sorted(
            cid for cid, count in Counter(case.id for case in self.cases).items() if count > 1
        )
        if duplicates:
            raise ValueError(f"self-check ids repeat: {duplicates}")
        present = {case.expected for case in self.cases}
        missing = sorted(ALL_VERDICTS - present)
        if missing:
            raise ValueError(f"self-check set is missing verdicts: {missing}")
        return self
