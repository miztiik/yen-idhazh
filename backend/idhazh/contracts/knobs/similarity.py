"""How long must the hand-marked holdout remain available?

The `similarity` block of `config/idhazh.json` holds the marks' retention floor.
Data explorer chooses its own bounded period.
"""

from __future__ import annotations

from pydantic import Field

from idhazh.contracts.base import Model


class SimilarityConfig(Model):
    """How far back compaction must preserve the marks."""

    holdout_reach_days: int = Field(
        default=730,
        ge=1,
        description=(
            "How many UTC days back compaction must preserve the holdout marks. "
            "The reader selects its own period."
        ),
    )
