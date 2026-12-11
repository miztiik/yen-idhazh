"""Why a desk contributed what it did on one run, including when it contributed nothing.

Digest fragments written while the Python plan stage chose the day's articles
carry one of these per desk, and the published day still draws its desk counts
from them. Nothing writes a new one: the feed planner selects articles without
a feed-to-desk assignment, so a current fragment records none.
"""

from __future__ import annotations

from typing import Any, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model, Slug


class VerticalPlan(Model):
    """Why a vertical contributed what it did, including when it contributed nothing."""

    id: Slug
    considered: int = Field(ge=0, description="Distinct URLs the feeds offered.")
    planned: int = Field(ge=0)
    eligible_feeds: int = Field(
        ge=0,
        description=(
            "Feeds on this desk whose configured address this run may lawfully ask: "
            "not a curated tombstone, not a retired endpoint, and not one robots.txt "
            "refused or left unknown. A resting or failing endpoint is counted, "
            "because the floor measures how many independent sources a desk has "
            "rather than how many answered today."
        ),
    )
    feed_floor: int | None = Field(
        default=None,
        ge=0,
        description=(
            "The vertical feed floor from collect.vertical_feed_floors this count "
            "was measured against, so a "
            "payload can be read without the config that produced it. Null on a plan "
            "written before the field existed - unknown, never a floor of zero."
        ),
    )
    below_feed_floor: bool = Field(
        default=False, description="Under its floor, so it is collected but never rendered."
    )
    too_old: int = Field(
        default=0,
        ge=0,
        description=(
            "Of those considered, how many were past collect.max_age_hours. A desk "
            "whose feeds serve a back catalogue thins for this reason and no other, "
            "and a thin desk that cannot say why reads as a broken run."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _the_old_name_still_reads(cls, data: Any) -> Any:
        """`live_feeds` was renamed on 2026-09-02. A plan spelling it still loads.

        The count changed meaning as well as name - it excluded a curated
        tombstone and nothing else - so the old value is carried across as the
        best answer that payload has, and `feed_floor` stays absent rather than
        being invented from today's config. The model forbids unknown keys, so
        without this a plan an earlier build wrote would be refused outright
        (section 11).

        Digest fragments embed this shape, and those written before the rename
        still need their vertical counts read as written.
        """
        if isinstance(data, dict) and "live_feeds" in data and "eligible_feeds" not in data:
            migrated = dict(data)
            migrated["eligible_feeds"] = migrated.pop("live_feeds")
            return migrated
        return data

    @model_validator(mode="after")
    def _cannot_plan_more_than_it_saw(self) -> Self:
        if self.planned > self.considered:
            raise ValueError("a vertical cannot plan more items than it considered")
        if self.too_old > self.considered:
            raise ValueError("a vertical cannot drop more items than it considered")
        if self.below_feed_floor and self.planned:
            raise ValueError("a vertical under its feed floor plans nothing")
        return self
