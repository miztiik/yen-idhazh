"""Can a vertical plan an earlier build wrote still be read?

Digest fragments embed `VerticalPlan`, and run manifests carry its counts, so a
payload written while the Python plan stage chose the day's articles has to load
today (`CLAUDE.md` section 10).
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from idhazh.contracts.run_manifest import VerticalCount
from idhazh.contracts.vertical_plan import VerticalPlan

from ._fixtures import desk

pytestmark = pytest.mark.contract


def test_a_plan_that_spells_live_feeds_still_reads() -> None:
    """The rename landed on 2026-09-02 and the model forbids unknown keys.

    Without the read migration a plan an earlier build wrote would be refused
    outright rather than degrade, which is a release blocker by section 10.
    """
    parsed = VerticalPlan.model_validate(desk())
    assert parsed.eligible_feeds == 3


def test_a_plan_that_never_carried_a_floor_is_given_none() -> None:
    """Absent reads as unknown, never as a floor of zero.

    A zero would say the desk had no floor to clear, which on a payload that
    recorded `below_feed_floor` is a claim the payload itself can contradict.
    """
    assert VerticalPlan.model_validate(desk()).feed_floor is None
    assert VerticalPlan.model_validate(desk(below_feed_floor=True, planned=0)).feed_floor is None


def test_a_plan_may_not_spell_the_count_twice() -> None:
    """The migration maps the old name and never merges two answers.

    A payload carrying both is not an old payload; it is a writer nobody has,
    and quietly preferring one of the two is how a count starts disagreeing
    with itself.
    """
    with pytest.raises(ValidationError):
        VerticalPlan.model_validate(desk(eligible_feeds=9))


def test_a_manifest_written_before_the_floor_was_recorded_reads_as_unknown() -> None:
    """`VerticalCount` never carried either number, so both are null on every
    manifest committed before today - and null is unknown rather than a desk
    with no sources."""
    count = VerticalCount.model_validate({"id": "ai", "planned": 5, "published": 4})
    assert count.eligible_feeds is None
    assert count.feed_floor is None
