"""What does a worker take from the planner's selected-articles file?"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from support.selected_articles import (
    DAY,
    PRODUCER_SHA,
    RUN_ID,
    article_row,
    selected_articles,
    write_selected_articles,
)

from idhazh.contracts.item_health import TimeSource
from idhazh.read_selected_articles import read_selected_input


def test_a_file_makes_the_plan_every_stage_reads(tmp_path: Path) -> None:
    unavailable = article_row(2, timing_at=None, timing_basis="unavailable", worker=1)
    first_seen = article_row(3, timing_basis="first_seen", worker=0)
    file = write_selected_articles(
        tmp_path / "selected-articles.json", article_row(1), unavailable, first_seen
    )

    selected = read_selected_input(file)

    plan = selected.plan
    assert (plan.date, plan.run_id, plan.generated_at) == (DAY, RUN_ID, f"{DAY}T05:00:00Z")
    assert [item.item_id for item in plan.items] == [f"article-{n:016d}" for n in (1, 2, 3)]
    assert plan.shards == 2
    assert plan.selected_input is not None
    assert plan.selected_input.producer_sha == PRODUCER_SHA
    assert plan.selected_input.rank_version == "selected-articles-2026-12-11"
    kept, no_time, seen = plan.items
    assert kept.rank_score == 7.5 + 0.25
    assert (kept.published_at, kept.time_source) == (f"{DAY}T04:00:00Z", TimeSource.FEED)
    assert (no_time.published_at, no_time.time_source) == (None, TimeSource.UNKNOWN)
    assert (seen.published_at, seen.time_source) == (f"{DAY}T04:00:00Z", TimeSource.FIRST_SEEN)
    assert (kept.source_id, kept.tier) == ("example-feed", 2)


def test_a_worker_takes_the_articles_assigned_to_it_not_the_ones_at_its_position(
    tmp_path: Path,
) -> None:
    rows = [article_row(n, worker=worker) for n, worker in enumerate((1, 0, 1, 0, 2), start=1)]
    selected = read_selected_input(write_selected_articles(tmp_path / "file.json", *rows))

    assert [a.title for a in selected.shard(0)] == ["Story 2", "Story 4"]
    assert [a.title for a in selected.shard(1)] == ["Story 1", "Story 3"]
    assert [a.title for a in selected.shard(2)] == ["Story 5"]
    assert selected.shard(3) == []


def test_the_reader_ignores_what_it_does_not_name(tmp_path: Path) -> None:
    row = article_row(1) | {"a_field_the_planner_adds_later": [1, 2]}
    row["ratings"] = row["ratings"] | {"another": 1}
    path = tmp_path / "file.json"
    path.write_text(
        json.dumps(selected_articles(row, newer_than_this_reader={"x": 1})), encoding="utf-8"
    )

    assert [item.item_id for item in read_selected_input(path).plan.items] == ["article-0000000000000001"]


def test_an_empty_selection_makes_a_plan_for_one_worker(tmp_path: Path) -> None:
    selected = read_selected_input(write_selected_articles(tmp_path / "file.json"))

    assert selected.plan.items == []
    assert selected.plan.shards == 1


def test_an_article_no_worker_was_assigned_is_refused(tmp_path: Path) -> None:
    file = write_selected_articles(tmp_path / "file.json", article_row(1, worker=None))

    with pytest.raises(ValueError, match="without a worker"):
        read_selected_input(file)


@pytest.mark.parametrize(
    "broken",
    [
        {"item_id": "not-an-item-id"},
        {"canonical_url": "ftp://news.example/story"},
        {"timing_basis": "sometime"},
    ],
)
def test_a_refusal_names_where_the_file_failed_and_never_what_it_held(
    tmp_path: Path, broken: dict[str, Any]
) -> None:
    secret = "A-SENTENCE-THE-OPEN-WEB-WROTE"
    file = write_selected_articles(tmp_path / "file.json", article_row(1, text=secret, **broken))

    with pytest.raises(ValueError, match=f"articles.0.{next(iter(broken))}") as refused:
        read_selected_input(file)

    assert secret not in str(refused.value)
    assert refused.value.__cause__ is None


def test_a_file_that_is_not_json_is_refused_without_echoing_it(tmp_path: Path) -> None:
    file = tmp_path / "file.json"
    file.write_text("A-SENTENCE-THE-OPEN-WEB-WROTE {", encoding="utf-8")

    with pytest.raises(ValueError, match="json_invalid") as refused:
        read_selected_input(file)

    assert "A-SENTENCE" not in str(refused.value)
