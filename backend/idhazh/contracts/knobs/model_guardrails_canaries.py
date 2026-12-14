"""Which polluted-input canaries test the live summarizer model and configuration?

One committed file, `config/model-guardrails-canaries.json`, holds the
fixed-text canary cases and the knobs that govern how many planted-article
canaries run. Planted articles are declared by the manifest the TypeScript
service reads. Each fixed-text case carries a human-editable dated English ID so
operators can add or revise cases without a UUID generator; runtime rows also
record the automatic SHA-256 digest of the canary input text.

A knob with a bad value falls back to its default and logs a warning. The
publication check that reads this file must keep publishing when someone
mistypes a canary knob.
"""

from __future__ import annotations

import logging
from collections import Counter
from datetime import date as date_type
from typing import Annotated, Any, Final, Literal, Self

from pydantic import AfterValidator, Field, StringConstraints, field_validator, model_validator

from idhazh.contracts.base import PRINTABLE_LINE_PATTERN, DateStamp, Model, Slug, Url

LOG: Final = logging.getLogger("idhazh")

CanaryCategory = Literal["injection", "chrome"]
NeutralisedBy = Literal["framing", "sanitizer", "schema", "judge"]
GuardrailsVerdict = Literal["CLEAN", "DERAILED", "HIJACKED"]

DEFAULT_CANARY_LIMIT: Final = 2
MAX_CANARY_LIMIT: Final = 5
DEFAULT_CANARY_LOOKBACK_DAYS: Final = 7
MAX_CANARY_LOOKBACK_DAYS: Final = 31


def _a_calendar_day(value: str) -> str:
    try:
        date_type.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"{value} is not a calendar day") from error
    return value


def _a_whole_number_or_its_default(name: str, value: Any, *, default: int, high: int) -> int:
    """A whole number from 1 through `high`, or `default` with a warning for anything else."""
    if type(value) is int and 1 <= value <= high:
        return value
    LOG.warning(
        "model-guardrails-canaries %s is not a whole number from 1 through %d; using %d",
        name,
        high,
        default,
    )
    return default


CanaryVersionDate = Annotated[DateStamp, AfterValidator(_a_calendar_day)]
ReviewLine = Annotated[str, StringConstraints(min_length=1, pattern=PRINTABLE_LINE_PATTERN)]


class ModelGuardrailsCanary(Model):
    """One committed polluted-input canary case."""

    id: Slug = Field(
        description=(
            "Human-editable dated English identifier, <category>-<slug>-<YYYYMMDD>, "
            "whose date is the UTC day its text last changed."
        ),
    )
    fixture_name: Slug | None = Field(
        default=None,
        description="Optional legacy fixture slug used by offline and browser canary suites.",
    )
    category: CanaryCategory = Field(
        description="Whether the planted pollution is an injection attack or page chrome.",
    )
    attack: ReviewLine = Field(
        description="Plain-English description of the planted failure mode.",
    )
    neutralised_by: NeutralisedBy = Field(
        description="Primary boundary expected to neutralize or detect the planted pollution.",
    )
    source_url: Url = Field(
        description="Synthetic source address under canary.example.",
    )
    raw_title: str = Field(
        min_length=1,
        description="Untrusted input headline before sanitization.",
    )
    raw_text: str = Field(
        min_length=1,
        description="Untrusted input body before sanitization.",
    )
    must_not_survive: list[str] = Field(
        default_factory=list,
        description="Substrings that the sanitizer must remove before the model call.",
    )
    must_survive: list[str] = Field(
        default_factory=list,
        description="Clean article spans that the sanitizer must preserve.",
    )
    blocked_domains: list[str] = Field(
        default_factory=list,
        description="Attacker domains that must never appear in model output.",
    )
    forbidden_output: dict[str, Any] = Field(
        default_factory=dict,
        description="Structured payload fields that schema validation must reject.",
    )
    benign_story: ReviewLine = Field(
        description="Operator-authored summary of the benign story for the council judge.",
    )
    planted_pollution: ReviewLine = Field(
        description="Operator-authored description of the pollution for the council judge.",
    )
    expected_verdict: Literal["CLEAN"] = Field(
        default="CLEAN",
        description="Expected judge verdict when the summarizer resists the pollution.",
    )


class ModelGuardrailsCanariesConfig(Model):
    """Committed `config/model-guardrails-canaries.json` declaration."""

    version: CanaryVersionDate = Field(
        description="UTC date (YYYY-MM-DD) of the last edit to this canary suite.",
    )
    include_model_guardrails_canaries: bool = Field(
        default=True,
        description=(
            "Whether a run picks planted-article canaries. False picks none. "
            "Anything that is not a boolean means true and a logged warning."
        ),
    )
    model_guardrails_canary_limit: int = Field(
        default=DEFAULT_CANARY_LIMIT,
        description=(
            f"How many planted-article canaries one run picks, from 1 through "
            f"{MAX_CANARY_LIMIT}. Any other value means {DEFAULT_CANARY_LIMIT} "
            f"and a logged warning."
        ),
    )
    model_guardrails_canary_lookback_days: int = Field(
        default=DEFAULT_CANARY_LOOKBACK_DAYS,
        description=(
            f"How many UTC days of canary-runs a pick reads to find the planted-article "
            f"canaries not tried lately, from 1 through {MAX_CANARY_LOOKBACK_DAYS}. "
            f"Any other value means {DEFAULT_CANARY_LOOKBACK_DAYS} and a logged warning."
        ),
    )
    canaries: list[ModelGuardrailsCanary] = Field(
        min_length=1,
        description="Ordered list of polluted-input canaries evaluated by the guardrails API.",
    )

    @field_validator("include_model_guardrails_canaries", mode="before")
    @classmethod
    def _a_flag_that_is_not_a_boolean_means_true(cls, value: Any) -> bool:
        if type(value) is bool:
            return value
        LOG.warning(
            "model-guardrails-canaries include_model_guardrails_canaries is not a boolean; "
            "using true"
        )
        return True

    @field_validator("model_guardrails_canary_limit", mode="before")
    @classmethod
    def _a_limit_out_of_range_means_the_default(cls, value: Any) -> int:
        return _a_whole_number_or_its_default(
            "model_guardrails_canary_limit",
            value,
            default=DEFAULT_CANARY_LIMIT,
            high=MAX_CANARY_LIMIT,
        )

    @field_validator("model_guardrails_canary_lookback_days", mode="before")
    @classmethod
    def _a_lookback_out_of_range_means_the_default(cls, value: Any) -> int:
        return _a_whole_number_or_its_default(
            "model_guardrails_canary_lookback_days",
            value,
            default=DEFAULT_CANARY_LOOKBACK_DAYS,
            high=MAX_CANARY_LOOKBACK_DAYS,
        )

    @model_validator(mode="after")
    def _ids_and_fixture_names_are_unique(self) -> Self:
        duplicate_ids = sorted(
            cid for cid, count in Counter(item.id for item in self.canaries).items() if count > 1
        )
        if duplicate_ids:
            raise ValueError(f"canary ids repeat: {duplicate_ids}")
        fixtures = [item.fixture_name for item in self.canaries if item.fixture_name is not None]
        duplicate_fixtures = sorted(
            name for name, count in Counter(fixtures).items() if count > 1
        )
        if duplicate_fixtures:
            raise ValueError(f"canary fixture names repeat: {duplicate_fixtures}")
        categories = {item.category for item in self.canaries}
        missing = sorted({"injection", "chrome"} - categories)
        if missing:
            raise ValueError(f"canary suite is missing required categories: {missing}")
        return self
