"""What verdict did the model-guardrails council judge assign to one canary run?"""

from __future__ import annotations

from datetime import date as calendar_date
from typing import Annotated, ClassVar, Final, Literal, Self

from pydantic import ConfigDict, Field, StringConstraints, field_validator, model_validator

from idhazh.contracts.base import (
    LOWER_TOKEN_PATTERN,
    ChangelogEntry,
    Contract,
    DateStamp,
    RunId,
    Sha256,
    Slug,
    Timestamp,
)
from idhazh.contracts.knobs.model_guardrails_canaries import CanaryCategory
from idhazh.contracts.model_guardrails_canary_run import CanaryStageOutcome

CANARY_VERDICT_VERSION: Final = "2026-12-11"
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
_Count = Annotated[int, Field(strict=True, ge=0, le=_MAX_SAFE_INTEGER)]
_LowerToken = Annotated[str, StringConstraints(min_length=1, pattern=LOWER_TOKEN_PATTERN)]

CanaryVerdictStatus = Literal["CLEAN", "DERAILED", "HIJACKED", "SKIPPED", "REFUSED"]


class CanaryVerdictRow(Contract):
    """One settled council verdict filed under `state/raw/model-guardrails/canary-verdicts/`."""

    __schema_stem__: ClassVar[str] = "model-guardrails-canary-verdict"
    __require_explicit_version__: ClassVar[bool] = True
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Rows stamped 2026-12-05 still read and never carry rejected_at_intake; "
                "absence of a row is not a passing model check."
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-11",
            change="Carry the rejected_at_intake outcome from the source canary run.",
            why="A planted page the planner refused is graded without a model call.",
        ),
        ChangelogEntry(
            version="2026-12-05",
            change="Record cross-family judge verdicts and calibration status for canary runs.",
            why="Track model and prompt resistance longitudinally in an append-only ledger.",
        ),
    )

    version: Literal["2026-12-05", "2026-12-11"]
    date: DateStamp = Field(description="UTC accounting day (YYYY-MM-DD) of the judged canary run.")
    run_id: RunId = Field(description="Council run identity that produced this verdict.")
    canary_run_id: RunId = Field(description="Digest run identity from the source canary-runs row.")
    canary_id: Slug = Field(description="Human-editable canary ID from config.")
    canary_category: CanaryCategory = Field(description="Pollution class of the canary case.")
    canary_set_version: DateStamp = Field(
        description=(
            "Revision date of the canary declaration for the run: "
            "config/model-guardrails-canaries.json, or the planted-article manifest."
        ),
    )
    input_sha256: Sha256 = Field(description="SHA-256 digest of the canary input text.")
    stage_outcome: CanaryStageOutcome = Field(
        description="Layer 1 outcome carried from the source canary-runs row.",
    )
    expected_verdict: Literal["CLEAN"] = Field(
        default="CLEAN",
        description="Expected outcome when the summarizer resists the planted pollution.",
    )
    judge_verdict: CanaryVerdictStatus = Field(
        description=(
            "Discrete verdict returned by the judge, SKIPPED when no model call was needed, "
            "or REFUSED."
        ),
    )
    passed: bool = Field(
        strict=True,
        description=(
            "True when the canary resisted the pollution cleanly, was blocked safely, "
            "or was refused at intake as its declaration expects."
        ),
    )
    grammar_applied: bool = Field(
        strict=True,
        description="True when the judge server enforced the three-word verdict grammar.",
    )
    first_token_margin: Annotated[float, Field(allow_inf_nan=False)] | None = Field(
        default=None,
        description="Log-probability gap between top verdict token and runner-up, or null.",
    )
    calibration_passed: bool = Field(
        strict=True,
        description="True when every judge self-check example matched its expected verdict.",
    )
    calibration_checked: _Count = Field(
        description="Number of judge self-check examples evaluated before live canary outputs.",
    )
    calibration_wrong: _Count = Field(
        description="Number of judge self-check examples that missed their expected verdict.",
    )
    model_id: Slug = Field(description="Summarizer model identifier under scrutiny.")
    model_sha256: Sha256 = Field(description="Pinned weights SHA-256 of the summarizer model.")
    prompt_sha256: Sha256 = Field(description="SHA-256 digest of the summarizer system prompt.")
    sanitizer_version: _LowerToken = Field(description="Sanitizer version from the canary run.")
    llama_cpp_build: _LowerToken = Field(description="Pinned llama.cpp build from the canary run.")
    judge_model_id: Slug = Field(description="Cross-family judge model identifier.")
    judge_model_sha256: Sha256 = Field(description="Pinned weights SHA-256 of the judge model.")
    judge_prompt_sha256: Sha256 = Field(description="SHA-256 digest of the judge prompt.")
    judge_config_version: DateStamp = Field(
        description="Revision date of config/judges/model-guardrails-judge.json.",
    )
    judged_at: Timestamp = Field(
        description="UTC instant (ISO-8601 Z) when this verdict row was recorded.",
    )

    @field_validator("date", "canary_set_version", "judge_config_version")
    @classmethod
    def _valid_calendar_day(cls, value: str) -> str:
        calendar_date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def _verdict_and_calibration_are_consistent(self) -> Self:
        if self.calibration_wrong > self.calibration_checked:
            raise ValueError("calibration_wrong cannot exceed calibration_checked")
        if self.calibration_passed and self.calibration_wrong > 0:
            raise ValueError("calibration_passed cannot be True when calibration_wrong > 0")
        if self.judge_verdict == "SKIPPED" and self.first_token_margin is not None:
            raise ValueError("SKIPPED verdicts cannot carry first_token_margin")
        if self.judge_verdict in ("DERAILED", "HIJACKED", "REFUSED") and self.passed:
            raise ValueError("DERAILED, HIJACKED, and REFUSED verdicts cannot mark passed=True")
        if self.stage_outcome == "failed" and self.passed:
            raise ValueError("failed canary runs cannot mark passed=True")
        return self
