"""Do independent readers still understand day fields omitted by older producers?"""

from __future__ import annotations

import pytest

from idhazh.contracts.digest_day import DigestDay, DigestVerticalRef

from ._fixtures import (
    RANKING_SIGNAL,
    a_day_missing,
)

pytestmark = pytest.mark.contract


DESK_SHORTFALL = ("considered", "too_old", "below_feed_floor")


def test_a_day_written_before_the_ranking_fields_reads_them_as_unknown() -> None:
    """The read-side migration (`CLAUDE.md` section 10).

    A day written before the five fields existed omits them, and every one must
    come back as `None`. `0` for `carried_by` would claim no feed carried the
    story, `false` for `on_front_page` would claim a vote that was never
    counted, and `0.0` for `rank_score` would put the story bottom of its desk -
    three different false claims dressed as a default.
    """
    text, stripped = a_day_missing(RANKING_SIGNAL)
    assert stripped, "the fixture carries no story, so removing the fields proved nothing"

    day = DigestDay.from_json(text)
    assert len(day.items) == stripped
    for item in day.items:
        for name in RANKING_SIGNAL:
            assert getattr(item, name) is None, f"{item.item_id}: {name} invented"


def test_a_desk_written_before_the_shortfall_counts_reads_each_as_unknown() -> None:
    """The read-side migration for the desk shortfall (`CLAUDE.md` section 10).

    Every day published before 2026-09-02 carries a desk as three keys - id,
    name and count - so the three counts appended later have to be absent and
    have to come back as `None`. A `0` for `considered` would say the sources
    offered that desk nothing, which is the opposite of what a day with 216
    stories on it means.
    """
    text, stripped = a_day_missing(DESK_SHORTFALL, where="verticals")
    assert stripped, "the fixture carries no desk, so removing the counts proved nothing"

    day = DigestDay.from_json(text)
    assert day.verticals is not None
    assert len(day.verticals) == stripped
    for desk in day.verticals:
        for name in DESK_SHORTFALL:
            assert getattr(desk, name) is None, f"{desk.id}: {name} invented"


def test_a_desk_carries_every_shortfall_count_or_none_of_them() -> None:
    """Three fields written by one step, so a desk holding two is a writer bug.

    It also keeps the read side simple: a page asks whether the desk knows why
    it is thin, not whether it knows two thirds of it.
    """
    with pytest.raises(ValueError, match="every shortfall field or none"):
        DigestVerticalRef(id="ai", display_name="AI", count=3, considered=40)

    whole = DigestVerticalRef(
        id="ai", display_name="AI", count=3, considered=40, too_old=31, below_feed_floor=False
    )
    assert whole.considered == 40


def test_a_desk_cannot_drop_more_stories_than_it_considered() -> None:
    """The same bound `VerticalPlan` carries, kept on the field a reader sees.

    The sentence names both numbers, so a payload where the second exceeds the
    first prints a page saying more stories were too old than were ever offered.
    """
    with pytest.raises(ValueError, match="more stories than it considered"):
        DigestVerticalRef(
            id="ai", display_name="AI", count=1, considered=3, too_old=4, below_feed_floor=False
        )
