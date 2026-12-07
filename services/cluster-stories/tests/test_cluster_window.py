"""Does the moved policy preserve guarded membership and uncapped earlier coverage?"""

from dataclasses import asdict
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from idhazh.contracts.digest_day import DigestEmbeddings
from idhazh.embed import DIMENSIONS, DTYPE, EMBEDDER_ID, from_base64, to_base64
from idhazh.similarity.group_story_window import EarlierDay, group_same_story

from cluster_stories.cluster_window import cluster_window
from cluster_stories.declare_contracts import Article, ArticleWindow, Placement
from cluster_stories.load_settings import load_recipe, load_settings
from cluster_stories.represent_articles import RepresentedWindow

ROOT = Path(__file__).resolve().parents[3]


def item(item_id: str, title: str = "Central bank raises rate") -> Article:
    return Article.model_validate_json(
        '{"item_id":"' + item_id + '","vertical":"world","title":"' + title + '",'
        '"source_url":"https://example.test/' + item_id + '","source_id":"' + item_id + '",'
        '"source_name":"' + item_id + '","published_at":"2026-12-06T12:00:00Z",'
        '"time_source":"feed","summary":"The committee approved the rate increase.",'
        '"band":"high","truncated":false,"rank_score":1.0,"introduced_by_run":1}'
    )


def test_float_input_preserves_stored_vector_policy_and_full_membership() -> None:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = load_recipe(ROOT, settings)
    today = [item("world-01"), item("world-02")]
    earlier = [item(f"world-old-{index:02}") for index in range(5)]
    raw = to_base64([1.0] + [0.0] * (DIMENSIONS - 1))
    embeddings = DigestEmbeddings(
        model_id=EMBEDDER_ID,
        dimensions=DIMENSIONS,
        dtype=DTYPE,
        vectors={one.item_id: raw for one in today + earlier},
    )
    _, legacy = group_same_story(
        today,
        embeddings,
        same_story=recipe.policy,
        window_hours=recipe.window_hours,
        earlier=(EarlierDay(date="2026-12-05", items=earlier, embeddings=embeddings),),
    )
    request = ArticleWindow(
        date=date(2026, 12, 6),
        cutoff=datetime(2026, 12, 6, 13, tzinfo=UTC),
        articles=tuple(Placement(day=date(2026, 12, 6), article=one) for one in today)
        + tuple(Placement(day=date(2026, 12, 5), article=one) for one in earlier),
    )
    represented = RepresentedWindow(
        articles=request.articles,
        full_vectors={one.item_id: tuple(from_base64(raw)) for one in today + earlier},
        title_vectors={},
        skips=(),
    )
    actual = cluster_window(request, represented, recipe)
    assert actual[0].model_dump() == asdict(legacy[0])
    assert len(actual[0].full_member_item_ids) == len(today + earlier)
    assert actual[0].earlier_outlets_36h == len(earlier)


def test_high_similarity_cannot_overturn_the_figure_veto() -> None:
    settings = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = load_recipe(ROOT, settings)
    articles = (
        item("world-01", "Rate reaches 25 percent"),
        item("world-02", "Rate reaches 50 percent"),
    )
    request = ArticleWindow(
        date=date(2026, 12, 6),
        cutoff=datetime(2026, 12, 6, 13, tzinfo=UTC),
        articles=tuple(Placement(day=date(2026, 12, 6), article=one) for one in articles),
    )
    represented = RepresentedWindow(
        articles=request.articles,
        full_vectors={one.item_id: (1.0, 0.0) for one in articles},
        title_vectors={one.item_id: (1.0, 0.0) for one in articles},
        skips=(),
    )
    groups = cluster_window(request, represented, recipe)
    assert len(groups) == 2
    assert all(len(one.full_member_item_ids) == 1 for one in groups)
    with pytest.raises(TimeoutError, match="deadline"):
        cluster_window(request, represented, recipe, deadline=0.0)
