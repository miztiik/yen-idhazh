"""Does the in-memory plan refuse a selection the stages could not work on?"""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.run_plan import PlannedItem, RunPlan

pytestmark = pytest.mark.contract

ADDRESS = "https://news.example/story-1"


def an_item(**overrides: Any) -> dict[str, Any]:
    """The smallest selected article that validates, for the fields under test."""
    return {
        "item_id": "article-0000000000000001", "url_key": derive_url_key(ADDRESS),
        "canonical_url": ADDRESS, "source_id": "example-feed", "tier": 1, "rank_score": 1.0,
        **overrides,
    }


def a_plan(**overrides: Any) -> dict[str, Any]:
    return {
        "date": "2026-12-11", "run_id": "2026-12-11-1", "generated_at": "2026-12-11T05:00:00Z",
        "rank_version": "selected-articles-2026-12-11", "shards": 1, "items": [an_item()],
        **overrides,
    }


@pytest.mark.parametrize(
    "overrides",
    [
        {"url_key": derive_url_key("https://news.example/another")},
        {"item_id": "ai-01"},
        {"time_source": TimeSource.UNKNOWN, "published_at": "2026-12-11T04:00:00Z"},
        {"time_source": TimeSource.FEED},
    ],
)
def test_an_item_refuses_an_identity_it_does_not_own_and_a_clock_it_does_not_name(
    overrides: dict[str, Any],
) -> None:
    with pytest.raises(ValidationError):
        PlannedItem.model_validate(an_item(**overrides))


def test_an_item_is_one_selected_article_and_nothing_a_feed_plan_carried() -> None:
    assert PlannedItem.model_validate(an_item()).item_id == "article-0000000000000001"
    with pytest.raises(ValidationError, match="extra_forbidden"):
        PlannedItem.model_validate(an_item(vertical="ai"))


@pytest.mark.parametrize(
    "overrides",
    [
        {"run_id": "2026-12-10-1"},
        {"shards": 0},
        {"shards": True},
        {"items": [an_item(), an_item(item_id="article-0000000000000002")]},
        {"items": [
            an_item(),
            an_item(
                canonical_url="https://news.example/story-2",
                url_key=derive_url_key("https://news.example/story-2"),
            ),
        ]},
    ],
)
def test_a_plan_refuses_a_run_off_its_day_a_bad_worker_count_and_a_repeated_article(
    overrides: dict[str, Any],
) -> None:
    with pytest.raises(ValidationError):
        RunPlan.model_validate(a_plan(**overrides))


def test_a_plan_with_nothing_selected_is_a_plan() -> None:
    """A quiet day dispatches one worker that exits cleanly, never an error."""
    assert RunPlan.model_validate(a_plan(items=[])).items == []
