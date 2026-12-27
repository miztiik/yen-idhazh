"""What a summary is scored against."""

from __future__ import annotations

from typing import Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model


class EvaluationConfig(Model):
    chunk_words: int = Field(
        default=900,
        ge=1,
        description=(
            "Words of article the faithfulness scorer reads in one window. Attention is "
            "quadratic in the premise, so a whole long article in one pass is the "
            "expensive shape. The default has never been calibrated (Guardrail #10): there "
            "are no human labels to tune it against, so a sweep would show only that the "
            "number moves. Moving it moves `scorer_version`."
        ),
    )
    chunk_overlap_words: int = Field(
        default=150,
        ge=0,
        description=(
            "Words shared between one window and the next, so a claim that straddles a "
            "boundary is still whole somewhere. Must sit below `chunk_words`."
        ),
    )
    max_window_response_bytes: int = Field(
        default=1024,
        gt=0,
        strict=True,
        description="Maximum reply bytes for one native digest faithfulness window.",
    )
    band_high_min: float = Field(default=0.80, ge=0.0, le=1.0)
    band_medium_min: float = Field(default=0.50, ge=0.0, le=1.0)
    spot_checks_per_week: int = Field(default=10, ge=0)

    @model_validator(mode="after")
    def _bands_and_ranges_are_ordered(self) -> Self:
        if self.band_medium_min >= self.band_high_min:
            raise ValueError("band_medium_min must sit below band_high_min")
        # The chunker steps `chunk_words - chunk_overlap_words`. An overlap at or
        # above the window makes that step zero or negative, and the clamp that
        # stops it looping walks a long article one word at a time - a job that
        # never finishes rather than a job that fails.
        if self.chunk_overlap_words >= self.chunk_words:
            raise ValueError("chunk_overlap_words must sit below chunk_words")
        return self
