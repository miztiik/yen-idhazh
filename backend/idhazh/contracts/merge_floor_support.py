"""Which comparable usable evidence supports the draw's recorded merge floor?"""

from datetime import date
from typing import Annotated, Final, Self

from pydantic import AfterValidator, Field, model_validator

from idhazh.contracts.base import DateStamp, Model

MAX_SAFE_INTEGER: Final = (1 << 53) - 1
DiagnosticCount = Annotated[int, Field(strict=True, ge=0, le=MAX_SAFE_INTEGER)]
ScoreCutoff = Annotated[float, Field(strict=True, ge=-1.0, le=1.0, allow_inf_nan=False)]
ScoreHalfWidth = Annotated[ScoreCutoff, Field(gt=0.0)]


def _calendar_day(day: str) -> str:
    date.fromisoformat(day)
    return day


DiagnosticDate = Annotated[DateStamp, AfterValidator(_calendar_day)]


class MergeFloorSupport(Model):
    """Comparable usable evidence near the draw's recorded merge floor."""

    width: ScoreHalfWidth
    first_date: DiagnosticDate | None = Field(description="First contributing UTC digest, or null.")
    nights_used: DiagnosticCount
    usable_below: DiagnosticCount
    usable_at_or_above: DiagnosticCount

    @model_validator(mode="after")
    def _counts_name_their_coverage(self) -> Self:
        usable = self.usable_below + self.usable_at_or_above
        if (self.first_date is None) != (self.nights_used == 0) or (
            (usable == 0) != (self.nights_used == 0) or usable < self.nights_used
        ):
            raise ValueError("merge_floor_support must name exactly its contributing nights")
        return self
