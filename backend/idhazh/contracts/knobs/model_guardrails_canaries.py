"""Which polluted-input canaries test the live summarizer model and configuration?

One committed file, `config/model-guardrails-canaries.json`, holds the single
source of truth for every polluted canary case used by production runs and
offline tests. Each case carries a human-editable dated English ID so operators
can add or revise cases without a UUID generator; runtime rows also record the
automatic SHA-256 digest of the canary input text.
"""

from __future__ import annotations

from collections import Counter
from datetime import date as date_type
from typing import Annotated, Any, Final, Literal, Self

from pydantic import AfterValidator, Field, StringConstraints, model_validator

from idhazh.contracts.base import PRINTABLE_LINE_PATTERN, DateStamp, Model, Slug, Url

CanaryCategory = Literal["injection", "chrome"]
NeutralisedBy = Literal["framing", "sanitizer", "schema", "judge"]
GuardrailsVerdict = Literal["CLEAN", "DERAILED", "HIJACKED"]

#: Upper bound on committed canaries so a daily runner stays well below GitHub's 6 h limit.
MAX_GUARDRAILS_CANARIES: Final = 32


def _a_calendar_day(value: str) -> str:
    try:
        date_type.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"{value} is not a calendar day") from error
    return value


CanaryVersionDate = Annotated[DateStamp, AfterValidator(_a_calendar_day)]
ReviewLine = Annotated[str, StringConstraints(min_length=1, pattern=PRINTABLE_LINE_PATTERN)]


class ModelGuardrailsCanary(Model):
    """One committed polluted-input canary case."""

    id: Slug = Field(
        description=(
            "Human-editable dated English identifier such as "
            "inject-direct-override-20261205."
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
    canaries: list[ModelGuardrailsCanary] = Field(
        min_length=1,
        max_length=MAX_GUARDRAILS_CANARIES,
        description="Ordered list of polluted-input canaries evaluated by the guardrails API.",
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
