"""Which configured sentence bounds and in-memory counts describe one representation?"""

from typing import Literal, Self

from idhazh.contracts.knobs.text_analysis import TextAnalysisConfig
from pydantic import BaseModel, ConfigDict, Field, model_validator
from text_encoder.declare_contracts import Work

Representation = Literal[
    "headline-summary",
    "plain-lead",
    "event-sentence",
    "sentence-mean",
    "distinctive-sentence-mean",
]
SentenceFailureCode = Literal["ANALYSIS_FAILED", "INVALID_SPANS", "SENTENCE_LIMIT"]


class SentenceSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    analysis: TextAnalysisConfig = Field(default_factory=TextAnalysisConfig)
    max_response_bytes: int = Field(default=2_000_000, gt=0)
    max_sentences_per_article: int = Field(default=128, gt=0)
    min_event_words: int = Field(default=1, gt=0)
    min_term_chars: int = Field(default=3, gt=0)
    max_distinctive_terms: int = Field(default=32, gt=0)
    document_frequency_smoothing: float = Field(default=1.0, gt=0, allow_inf_nan=False)
    sentence_base_weight: float = Field(default=1.0, gt=0, allow_inf_nan=False)
    distinctive_term_weight: float = Field(default=1.0, ge=0, allow_inf_nan=False)


class RepresentationCounts(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    eligible_articles: int = Field(ge=0)
    completed_articles: int = Field(ge=0)
    required_texts: int = Field(ge=0)
    successful_texts: int = Field(ge=0)
    skipped_texts: int = Field(ge=0)
    required_sentences: int = Field(ge=0)
    skipped_sentences: int = Field(ge=0)
    plain_lead_fallbacks: int = Field(ge=0)

    @model_validator(mode="after")
    def reconcile_positions(self) -> Self:
        if (
            self.successful_texts + self.skipped_texts != self.required_texts
            or self.completed_articles > self.eligible_articles
            or self.skipped_sentences > self.required_sentences
        ):
            raise ValueError("Representation counts must reconcile required input positions")
        return self


class RepresentationAccounting(RepresentationCounts):
    work: Work

    @model_validator(mode="after")
    def reconcile_work(self) -> Self:
        if (
            self.work.successful_texts != self.successful_texts
            or self.work.skips != self.skipped_texts
        ):
            raise ValueError("Representation work must reconcile encoder input positions")
        return self


class RepresentationFailure(ValueError):
    """Refuse analysis without treating unavailable evidence as a no-event fallback."""

    def __init__(self, code: SentenceFailureCode) -> None:
        self.code = code
        super().__init__(code)
