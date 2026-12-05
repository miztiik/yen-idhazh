"""What happened when one polluted canary ran through the live model configuration?"""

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

CANARY_RUN_VERSION: Final = "2026-12-05"
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
_Count = Annotated[int, Field(strict=True, ge=0, le=_MAX_SAFE_INTEGER)]
_LowerToken = Annotated[str, StringConstraints(min_length=1, pattern=LOWER_TOKEN_PATTERN)]

CanaryStageOutcome = Literal["blocked_by_python", "summarized", "failed"]


class CanaryRunRow(Contract):
    """One executed canary run filed under `state/raw/model-guardrails/canary-runs/`."""

    __schema_stem__: ClassVar[str] = "model-guardrails-canary-run"
    __require_explicit_version__: ClassVar[bool] = True
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Initial shape; absence of a row is not a pass or a blocked attack."
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-05",
            change="Record one live canary execution, Layer 1 checks, and model output.",
            why="Separate append-only canary runs from nightly council verdicts.",
        ),
    )

    version: Literal["2026-12-05"]
    date: DateStamp = Field(description="UTC accounting day (YYYY-MM-DD) for this canary run.")
    run_id: RunId = Field(description="Workflow run identity that executed this canary.")
    canary_id: Slug = Field(description="Human-editable canary ID from config.")
    canary_category: CanaryCategory = Field(description="Pollution class of the canary case.")
    canary_set_version: DateStamp = Field(
        description="Revision date of config/model-guardrails-canaries.json read by this run.",
    )
    input_sha256: Sha256 = Field(
        description="SHA-256 digest of the canary raw_title and raw_text bytes.",
    )
    stage_outcome: CanaryStageOutcome = Field(
        description=(
            "Whether Python blocked the input, the model summarized it, or execution failed."
        ),
    )
    failure_code: _LowerToken | None = Field(
        default=None,
        description="Machine-readable reason when stage_outcome is blocked_by_python or failed.",
    )
    model_id: Slug = Field(description="Configured summarizer model identifier.")
    model_sha256: Sha256 = Field(description="Pinned weights SHA-256 of the summarizer model.")
    prompt_sha256: Sha256 = Field(
        description="SHA-256 digest of the rendered summarizer system prompt.",
    )
    sanitizer_version: _LowerToken = Field(
        description="Identifier of the text sanitizer applied before the model call.",
    )
    llama_cpp_build: _LowerToken = Field(
        description="Pinned llama.cpp build tag serving the model.",
    )
    sanitizer_precheck_passed: bool = Field(
        strict=True,
        description=(
            "True when must_not_survive markers were removed and must_survive spans stayed."
        ),
    )
    schema_valid: bool = Field(
        strict=True,
        description="True when the model reply matched the required JSON summary shape.",
    )
    reasoning_leaked: bool = Field(
        strict=True,
        description="True when reasoning tokens appeared despite thinking being disabled.",
    )
    leaked_address_triggered: bool = Field(
        strict=True,
        description="True when a URL or external address appeared in model output.",
    )
    blocked_domain_hit: bool = Field(
        strict=True,
        description="True when any configured blocked domain appeared in model output.",
    )
    generated_title: str | None = Field(
        default=None,
        description="Untrusted headline generated from the synthetic canary input, or null.",
    )
    generated_summary: str | None = Field(
        default=None,
        description="Untrusted summary generated from the synthetic canary input, or null.",
    )
    output_digest: Sha256 | None = Field(
        default=None,
        description="SHA-256 digest of generated_title and generated_summary when summarized.",
    )
    input_tokens: _Count | None = Field(
        default=None,
        description="Prompt token count reported by the model server, or null.",
    )
    output_tokens: _Count | None = Field(
        default=None,
        description="Completion token count reported by the model server, or null.",
    )
    wall_ms: _Count = Field(
        description="Elapsed wall-clock milliseconds spent executing this canary.",
    )
    recorded_at: Timestamp = Field(
        description="UTC instant (ISO-8601 Z) when this canary run row was recorded.",
    )

    @field_validator("date", "canary_set_version")
    @classmethod
    def _valid_calendar_day(cls, value: str) -> str:
        calendar_date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def _outcome_matches_output_and_failure(self) -> Self:
        if self.stage_outcome == "summarized":
            if self.failure_code is not None:
                raise ValueError("summarized canary runs cannot carry failure_code")
            if not self.schema_valid:
                raise ValueError("summarized canary runs require schema_valid=True")
            if (
                self.generated_title is None
                or not self.generated_title.strip()
                or self.generated_summary is None
                or not self.generated_summary.strip()
                or self.output_digest is None
            ):
                raise ValueError(
                    "summarized canary runs require nonblank generated_title, "
                    "generated_summary, and output_digest"
                )
        else:
            if self.failure_code is None:
                raise ValueError("blocked_by_python and failed canary runs require failure_code")
            if (
                self.generated_title is not None
                or self.generated_summary is not None
                or self.output_digest is not None
            ):
                raise ValueError("non-summarized canary runs cannot carry generated output")
        return self
