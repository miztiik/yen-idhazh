"""Does the moved policy preserve guarded membership and uncapped earlier coverage?"""

from dataclasses import asdict
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.digest_day import DigestEmbeddings, DigestItem
from idhazh.embed import DIMENSIONS, DTYPE, EMBEDDER_ID, from_base64, to_base64
from idhazh.rank import item_id
from idhazh.similarity.group_story_window import EarlierDay, group_same_story
from pydantic import ValidationError

from cluster_stories.cluster_window import cluster_window
from cluster_stories.declare_contracts import (
    Article,
    ArticleWindow,
    DrawStoryPairsRequest,
    Placement,
)
from cluster_stories.declare_encoder_client_contracts import EncoderIdentity
from cluster_stories.draw_story_pairs import draw_story_pairs
from cluster_stories.group_assembled_digest import article_window
from cluster_stories.load_settings import identify_recipe, load_recipe, load_settings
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


def test_mixed_digest_window_keeps_the_newest_copy_and_scores_both_id_forms() -> None:
    recipe = load_recipe(ROOT, load_settings(ROOT / "config/cluster-stories/settings.json"))
    today, yesterday = date(2026, 12, 6), date(2026, 12, 5)
    source_url = "https://example.test/rate-decision"
    current = DigestItem.model_validate(
        item("world-01", "Committee lifts borrowing costs").model_dump(exclude={"vertical"})
        | {
            "item_id": item_id("article", derive_url_key(source_url)),
            "source_url": source_url,
            "section_id": "markets",
            "tags": ["interest-rates"],
        }
    )
    legacy = DigestItem.model_validate(
        item("world-02").model_dump() | {"published_at": "2026-12-05T14:00:00Z"}
    )
    earlier = EarlierDay(
        date=yesterday.isoformat(),
        items=[current.model_copy(update={"title": "Headline from the earlier edition"}), legacy],
        embeddings=None,
    )
    window = article_window(today, datetime(2026, 12, 6, 13, tzinfo=UTC), [current], [earlier])
    request = ArticleWindow.model_validate_json(window.model_dump_json())
    assert [(p.day, p.article.item_id) for p in request.articles] == [
        (today, current.item_id), (yesterday, legacy.item_id),
    ]
    current_article, legacy_article = (p.article for p in request.articles)
    assert current_article.title == current.title
    assert "vertical" not in current_article.model_dump()
    assert legacy_article.vertical == legacy.vertical

    represented = RepresentedWindow(
        articles=request.articles,
        full_vectors={current.item_id: (1.0, 0.0), legacy.item_id: (1.0, 0.0)},
        title_vectors={},
        skips=(),
    )
    (cluster,) = cluster_window(request, represented, recipe)
    assert cluster.member_item_ids == (current.item_id,)
    assert set(cluster.full_member_item_ids) == {current.item_id, legacy.item_id}
    assert current.section_id == "markets" and current.tags == ["interest-rates"]

    draw = DrawStoryPairsRequest(
        date=request.date, cutoff=request.cutoff, articles=request.articles,
        lower_threshold=0.5, run_id="2026-12-06-1", attempt=1, gaps=(),
    )
    identity = identify_recipe(
        recipe,
        EncoderIdentity(
            model_id="example/model", revision="a" * 40, preset_sha256="b" * 64,
            runtime="transformers-js-onnx-fp32", dimensions=768, max_tokens=2048,
        ),
    )
    assert sum(draw_story_pairs(draw, represented, recipe, identity).histogram.counts) == 1


@pytest.mark.parametrize(
    "address",
    [
        {"item_id": "article-01"},
        {"item_id": "world-01"},
        {"item_id": "world-01", "vertical": "local"},
    ],
)
def test_wire_article_rejects_unaddressed_ids(address: dict[str, str]) -> None:
    data = item("world-01").model_dump(exclude={"item_id", "vertical"})
    with pytest.raises(ValidationError):
        Article.model_validate(data | address)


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
