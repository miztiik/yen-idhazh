"""A planner selected-articles file, built in memory for the tests that read one.

The planner's file carries many fields the digest jobs never read. The builder
writes the ones a job reads, a few it ignores and the planner's own spelling of
each, so a test sees what a worker sees without a recorded file on disk.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.selected_articles_file import SELECTED_ARTICLES_VERSION

DAY = "2026-12-11"
RUN_ID = f"{DAY}-4101"
PRODUCER_SHA = "a" * 40
BODY = (
    "Example Lab released a smaller model on Friday, claiming a 34 percent lower cost per "
    "million tokens and 2.1 times the throughput of the model it replaces on commodity "
    "processors. The weights are published under a permissive licence."
)


def article_row(
    number: int, *, worker: int | None = 0, text: str = BODY, **overrides: Any
) -> dict[str, Any]:
    """One selected article, the way the planner writes it."""
    canonical = f"https://news.example/story-{number}"
    row: dict[str, Any] = {
        "item_id": f"article-{number:016d}",
        "url_key": derive_url_key(canonical),
        "canonical_url": canonical,
        "feed_id": "example-feed",
        "tier": 2,
        "title": f"Story {number}",
        "categories": [],
        "editorial_rank": number,
        "worker_assignment": worker,
        "ratings": {"base_article_score": 7.5, "marginal_score": 7.0},
        "timing_at": f"{DAY}T04:00:00.987Z",
        "timing_basis": "published_at",
        "fetched_at": f"{DAY}T05:06:07.456Z",
        "occurrence_id": "3f2b8c1e-5d4a-4b7e-9c1d-0a1b2c3d4e5f",
        "extractor_version": "extractor-1",
        "sanitizer_version": "sanitizer-1",
        "article_text": text,
    }
    return row | overrides


def selected_articles(*articles: dict[str, Any], **overrides: Any) -> dict[str, Any]:
    """A whole file: articles in the order given, which is the planner's editorial order."""
    file: dict[str, Any] = {
        "schema_version": SELECTED_ARTICLES_VERSION,
        "run_id": RUN_ID,
        "attempt": 1,
        "date": DAY,
        "evaluated_at": f"{DAY}T05:00:00.321Z",
        "producer_sha": PRODUCER_SHA,
        "config_sha256": "b" * 64,
        "rank_offset": 0.25,
        "articles": list(articles),
    }
    return file | overrides


def write_selected_articles(path: Path, *articles: dict[str, Any], **overrides: Any) -> Path:
    """Write the file where a job is told to read it and return that path."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(selected_articles(*articles, **overrides)), encoding="utf-8")
    return path


_TIMING_BASIS = {
    TimeSource.FEED: "published_at",
    TimeSource.FIRST_SEEN: "first_seen",
    TimeSource.UNKNOWN: "unavailable",
}


def selection_of(run_plan: RunPlan, texts: Mapping[str, str]) -> dict[str, Any]:
    """The planner's file for the articles of `run_plan`, each carrying the text given for its id.

    Every article goes to worker 0, so a test that runs one shard works all of them. An article
    keeps its plan row's identity, source, tier, headline, score and clock, so the plan a job
    reads back from the file is the plan the test started from.
    """
    rows = []
    for number, item in enumerate(run_plan.items, start=1):
        basis = _TIMING_BASIS[item.time_source or TimeSource.UNKNOWN]
        rows.append(article_row(
            number,
            text=texts[item.item_id],
            item_id=item.item_id,
            url_key=item.url_key,
            canonical_url=item.canonical_url,
            feed_id=item.source_id,
            tier=item.tier,
            title=item.title or f"Story {number}",
            ratings={"base_article_score": item.rank_score, "marginal_score": item.rank_score},
            timing_at=None if basis == "unavailable" else item.published_at,
            timing_basis=basis,
        ))
    return selected_articles(
        *rows,
        date=run_plan.date,
        run_id=run_plan.run_id,
        evaluated_at=run_plan.generated_at,
        rank_offset=0.0,
    )
