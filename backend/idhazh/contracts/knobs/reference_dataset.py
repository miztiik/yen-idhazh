"""Which floors and fetch limits govern the independently built reference dataset?"""

from __future__ import annotations

from pydantic import Field

from idhazh.contracts.base import Model


class ReferenceDatasetConfig(Model):
    """Configurable floors for the frozen development and test splits."""

    rows_per_split_min: int = Field(
        default=200, ge=1, description="Minimum articles on each side of the split."
    )
    domains_per_split_min: int = Field(
        default=20, ge=1, description="Minimum distinct registrable domains per split."
    )
    rows_per_domain_max: int = Field(
        default=7, ge=1, description="Maximum articles contributed by one outlet."
    )
    article_words_min: int = Field(
        default=120, ge=1, description="Minimum article words available for human labelling."
    )
    request_delay_seconds: float = Field(
        default=1.0, ge=0.0, description="Pause between the builder's manual fetches."
    )
