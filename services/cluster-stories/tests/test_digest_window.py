"""Does the Digest client preserve addressed placements at its request boundary?"""

import json
from datetime import UTC, date, datetime

import pytest
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.digest_day import DigestItem
from idhazh.rank import item_id
from idhazh.similarity.group_story_window import EarlierDay
from pydantic import ValidationError

from cluster_stories.declare_contracts import Article, ArticleWindow
from cluster_stories.group_assembled_digest import article_window


def legacy_article() -> dict[str, str | int | float | bool]:
    return {
        "item_id": "world-02", "vertical": "world", "title": "Central bank raises rate",
        "source_url": "https://example.test/legacy", "source_id": "wire", "source_name": "Wire",
        "published_at": "2026-12-05T14:00:00Z", "time_source": "feed",
        "summary": "The committee approved the rate increase.", "band": "high",
        "truncated": False, "rank_score": 1.0, "introduced_by_run": 1,
    }


def test_mixed_digest_window_keeps_the_newest_copy_and_both_id_forms() -> None:
    today, yesterday = date(2026, 12, 6), date(2026, 12, 5)
    source_url = "https://example.test/rate-decision"
    legacy = DigestItem.model_validate(legacy_article())
    current = DigestItem.model_validate(
        legacy.model_dump(exclude={"vertical"}) | {
            "item_id": item_id("article", derive_url_key(source_url)),
            "source_url": source_url,
            "section_id": "markets",
            "tags": ["interest-rates"],
            "title": "Committee lifts borrowing costs",
        }
    )
    earlier = EarlierDay(
        date=yesterday.isoformat(),
        items=[current.model_copy(update={"title": "Headline from the earlier edition"}), legacy],
        embeddings=None,
    )
    window = article_window(today, datetime(2026, 12, 6, 13, tzinfo=UTC), [current], [earlier])
    wire = window.model_dump_json()
    request = ArticleWindow.model_validate_json(wire)
    assert [(p.day, p.article.item_id) for p in request.articles] == [
        (today, current.item_id), (yesterday, legacy.item_id),
    ]
    current_article, legacy_article_wire = (p.article for p in request.articles)
    assert current_article.title == current.title
    assert "vertical" not in current_article.model_dump()
    assert legacy_article_wire.vertical == legacy.vertical
    assert current.section_id == "markets" and current.tags == ["interest-rates"]


@pytest.mark.parametrize(
    "address",
    [
        {"item_id": "article-01"},
        {"item_id": "world-01"},
        {"item_id": "world-01", "vertical": "local"},
    ],
)
def test_wire_article_rejects_unaddressed_ids(address: dict[str, str]) -> None:
    data = legacy_article()
    del data["vertical"]
    with pytest.raises(ValidationError):
        Article.model_validate_json(json.dumps(data | address))
