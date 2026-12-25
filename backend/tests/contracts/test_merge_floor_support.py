"""Does merge-floor support retain its evidence coverage and constrained primitive types?"""

import pytest
from pydantic import ValidationError

from idhazh.contracts.merge_floor_support import MergeFloorSupport

pytestmark = pytest.mark.contract


def test_support_counts_name_exactly_their_contributing_nights() -> None:
    empty = {
        "width": 0.03, "first_date": None, "nights_used": 0,
        "usable_below": 0, "usable_at_or_above": 0,
    }
    assert MergeFloorSupport.model_validate(empty).first_date is None
    measured = empty | {"first_date": "2026-12-18", "nights_used": 2, "usable_below": 3}
    assert MergeFloorSupport.model_validate(measured).usable_below == 3
    for changed in (
        {"first_date": None}, {"nights_used": 0}, {"nights_used": 4},
        {"width": 0}, {"width": 1.1}, {"width": float("nan")},
        {"first_date": "2026-02-30"}, {"nights_used": True},
        {"usable_below": 1 << 53},
    ):
        with pytest.raises(ValidationError):
            MergeFloorSupport.model_validate(measured | changed)
