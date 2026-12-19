"""How does a published item carry a desk without losing the feed's own word?"""

from __future__ import annotations

import json
import logging
import math
import subprocess
import time
from dataclasses import replace
from pathlib import Path

import pytest
from support.digest_fragments import day_of, fragment_of
from support.dropped_steps import PLANTED, assert_dropped_once_and_said_why
from support.paths import CONFIG_DIR, REPO_ROOT
from support.search_encoder_service import SearchEncoderServer

from idhazh import assemble, classification, config, extract
from idhazh.ask_search_encoder import SEARCH_ENCODER_BINDING_VARIABLE
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.run_plan import PlannedItem
from idhazh.contracts.summary import Summary
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.sanitize import sanitizer_version
from idhazh.stages.work import (
    PreparedArticle,
    _bind_label_reply,
    _label_json,
    _run_label_command,
    stage_work,
)

from ._builders import (
    a_server_that_refuses_every_completion,
    article,
    digest_item,
    isolate_ledgers,
    plan,
    row,
    summary,
    with_an_analysis_service,
)

#
# A desk sitting beside the feed's own word, at the stage that builds a published
# item and a published day. Every case is built from the committed contract
# fixtures in memory; nothing reads the digest tree.


def relabelled_article() -> Article:
    """An energy feed's story about compute, addressed from the feed's word.

    `model_copy` rather than a new Article, so the url_key and every other field
    stay the fixture's own - the only thing under test is which of the two words
    ends up where.
    """
    return article().model_copy(
        update={"item_id": "energy-01", "vertical": "energy", "desk": "ai"}
    )


def test_a_published_item_carries_the_desk_and_keeps_the_feeds_address() -> None:
    """The oracle, at the stage that writes the item.

    The desk is what the day publishes it under. `item_id` is addressed from
    `vertical`, which did not move - so a link somebody shared this morning
    still resolves this evening.
    """
    item = assemble.to_digest_item(
        article=relabelled_article(),
        summary=summary().model_copy(update={"item_id": "energy-01"}),
        band=row().band,
        source_name="Example Lab",
        run_n=1,
    )

    assert item.vertical == "energy"
    assert item.desk == "ai"
    assert item.item_id.startswith("energy-")


def test_an_unlabelled_article_publishes_with_no_desk_at_all() -> None:
    """Nothing fills `desk` yet, and the published item may not invent one.

    Null is unknown, and the page falls back to the vertical. A default here
    would make every item claim a reading of itself that never happened.
    """
    item = assemble.to_digest_item(
        article=article(),
        summary=summary(),
        band=row().band,
        source_name="Example Lab",
        run_n=1,
    )

    assert item.desk is None


def test_a_story_relabelled_onto_a_desk_that_will_not_render_stays_put() -> None:
    """Decision 8, at the stage that decides it.

    A vertical under its feed floor is collected and never rendered. Letting
    another vertical's stories land there would render a topic the same day's
    payload flags as having planned nothing.
    """
    item = assemble.to_digest_item(
        article=relabelled_article(),
        summary=summary().model_copy(update={"item_id": "energy-01"}),
        band=row().band,
        source_name="Example Lab",
        run_n=1,
        below_floor_desks=frozenset({"ai"}),
    )

    assert item.desk == "energy", "the feed floor is about supply, and supply is per feed"


def test_a_day_lists_both_words_and_counts_each_under_its_own() -> None:
    """`count` is the feed's word; `desk_count` is what the page draws.

    Both names are owed a ref. The vertical needs one because `count` is a
    statement about its feeds, and the desk needs one because the page draws a
    heading, a pill and a route from it - so a day that listed only the desk
    would publish a count with nothing to attach it to, and one that listed only
    the vertical would render a story under a nameless topic.
    """
    day = day_of(
        fragment_of(
            [
                assemble.to_digest_item(
                    article=relabelled_article(),
                    summary=summary().model_copy(update={"item_id": "energy-01"}),
                    band=row().band,
                    source_name="Example Lab",
                    run_n=1,
                )
            ],
            run_id="2026-08-21-1",
            completed_at="2026-08-21T07:00:00Z",
        )
    )

    assert day.verticals is not None
    refs = {ref.id: ref for ref in day.verticals}
    assert set(refs) == {"energy", "ai"}
    assert refs["energy"].count == 1, "the feed that carried it still declares energy"
    assert refs["energy"].desk_count == 0, "and the page draws nothing under energy"
    assert refs["ai"].count == 0, "no ai feed carried this story"
    assert refs["ai"].desk_count == 1, "the reader finds it under ai"
    assert refs["ai"].display_name, "a desk a reader can reach needs a name to reach it by"


def test_a_day_nothing_relabelled_publishes_the_same_two_numbers() -> None:
    """The ordinary day, which is every day published so far.

    `desk_count` is written on every day from now on rather than only when it
    differs, so a page never has to ask whether this day is one of the ones that
    said - and on a day nothing relabelled the two numbers agree.
    """
    day = day_of(
        fragment_of([digest_item()], run_id="2026-08-21-1", completed_at="2026-08-21T07:00:00Z")
    )

    assert day.verticals
    for ref in day.verticals:
        assert ref.desk_count == ref.count


def _classification_context(settings: config.Settings) -> classification.ClassificationContext:
    return classification.load_context(
        config=settings.app.classification_encoding,
        repo_root=REPO_ROOT, config_dir=settings.config_dir,
        taxonomy=settings.taxonomy, watchlist=settings.watchlist,
    )


def _prepared(item: PlannedItem, *, title: str, body: str) -> PreparedArticle:
    return PreparedArticle({
        "item_id": item.item_id, "url_key": item.url_key, "canonical_url": item.canonical_url,
        "source_id": item.source_id, "tier": item.tier, "rank_score": item.rank_score,
        "title": title, "text": body, "word_count": len(body.split()),
        "status": ArticleStatus.OK, "fetched_at": article().fetched_at,
        "extractor_version": extract.EXTRACTOR_VERSION, "sanitizer_version": sanitizer_version(),
    }, body)


def test_prepared_shard_persists_bound_labels_the_corpus_reader_parses(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, real_search_encoder: SearchEncoderServer
) -> None:
    settings = config.load(CONFIG_DIR)
    section_target = next(
        entry for entry in settings.taxonomy.verticals if entry.status is LifecycleStatus.ACTIVE
    )
    tag_target = next(
        entry for entry in settings.taxonomy.lenses
        if entry.id == "trade" and entry.status is LifecycleStatus.ACTIVE
    )
    run_plan = plan(item_count=2)
    items = run_plan.items
    prepared = {
        item.item_id: _prepared(item, title=target.display_name, body=target.definition)
        for item, target in zip(items, (section_target, tag_target), strict=True)
    }

    isolate_ledgers(tmp_path, monkeypatch)
    items_dir = tmp_path / "run" / run_plan.date / "items"
    with (
        with_an_analysis_service(settings) as read,
        a_server_that_refuses_every_completion() as server,
    ):
        stage_work(run_plan, settings=read, scorer=None, prepared=prepared,
                   model_endpoint=server.endpoint)
        assert server.served == len(prepared)
        paths = [items_dir / f"{item.item_id}.article.json" for item in items]
        saved = [Article.read(path) for path in paths]
        assert saved[0].section_id == section_target.id
        assert saved[1].section_id is None
        assert tag_target.id in saved[1].tags
        for item, record in zip(items, saved, strict=True):
            assert (record.item_id, record.url_key) == (item.item_id, item.url_key)
            assert record.vertical is None
            assert record.source_url is None
            assert record.carried_by is None
            summary_file = items_dir / f"{item.item_id}.summary.json"
            summary_wire = json.loads(summary_file.read_bytes())
            assert Summary.model_validate(summary_wire).item_id == item.item_id
            assert {"fetch_ms", "extract_ms"}.isdisjoint(summary_wire)
        current_wire = [json.loads(path.read_bytes()) for path in paths]

    parsed = subprocess.run(
        ["bun", "--no-install", "-e", """
import { SavedArticleSchema } from './src/read-saved-articles.ts';
process.stdout.write(JSON.stringify((await Bun.stdin.json()).map(row => SavedArticleSchema.parse(row))));
"""],
        cwd=REPO_ROOT / "services" / "harvest-corpus",
        input=_label_json(current_wire), capture_output=True, check=True,
        timeout=settings.app.run.shard_timeout_minutes * 60,
    )
    assert json.loads(parsed.stdout) == current_wire


def test_label_command_requires_complete_evidence_and_exact_worker_reply() -> None:
    settings = config.load(CONFIG_DIR)
    encoding = settings.app.classification_encoding
    assert encoding is not None
    context = classification.read_context(
        config=encoding, repo_root=REPO_ROOT, config_dir=settings.config_dir,
        taxonomy=settings.taxonomy, watchlist=settings.watchlist,
    )
    section_group, tag_group = classification.current_label_groups(context)
    floor, margin = section_group.config.minimum_similarity, section_group.config.ambiguity_margin
    tag_floor = tag_group.config.minimum_similarity
    assert floor is not None and margin is not None and tag_floor is not None
    sections = sorted(target.id for target in section_group.targets)
    tags = sorted(target.id for target in tag_group.targets)
    primary, runner_up = sections[:2]
    tag_id = tags[0]
    qualified, ambiguous, foreign = plan(item_count=3).items
    low_sections = dict.fromkeys(sections, math.nextafter(floor, -math.inf))
    tag_scores = dict.fromkeys(tags, math.nextafter(tag_floor, -math.inf)) | {tag_id: tag_floor}
    rows = [
        {"item_id": qualified.item_id, "kind": "semantic",
         "sections": low_sections | {primary: floor}, "tags": tag_scores},
        {"item_id": ambiguous.item_id, "kind": "semantic",
         "sections": low_sections | {primary: floor, runner_up: floor}, "tags": tag_scores},
    ]
    batch = {"max_items": settings.app.run.safety_ceiling_per_run,
             "sections": {"ids": sections, "floor": floor, "margin": margin},
             "tags": {"ids": tags, "floor": tag_floor}, "items": rows}
    encoded = _label_json(batch)
    deadline = time.monotonic() + settings.app.run.shard_timeout_minutes * 60
    reply = _run_label_command(encoded, deadline=deadline, reply_limit=len(encoded))
    received = _bind_label_reply(
        reply, item_ids={qualified.item_id, ambiguous.item_id}, sections=sections, tags=tags
    )
    assert received[qualified.item_id] == {"section_id": primary, "tags": [tag_id]}
    assert received[ambiguous.item_id] == {
        "section_id": None if margin > 0 else primary, "tags": [tag_id],
    }

    invalid = _label_json(batch | {"items": [rows[0] | {"tags": {}}]})
    with pytest.raises(RuntimeError):
        _run_label_command(invalid, deadline=deadline, reply_limit=len(encoded))
    with pytest.raises(ValueError):
        _run_label_command(encoded, deadline=deadline, reply_limit=len(reply) - 1)
    for refused, ids in (
        (b"[]", {qualified.item_id, ambiguous.item_id}),
        (reply, {qualified.item_id, foreign.item_id}),
        (_label_json([json.loads(reply)[0]] * len(rows)), {qualified.item_id, ambiguous.item_id}),
    ):
        with pytest.raises(ValueError):
            _bind_label_reply(refused, item_ids=ids, sections=sections, tags=tags)


def test_a_shard_without_a_binding_keeps_phrase_tags_and_says_why_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
    settings = config.load(CONFIG_DIR)
    term = settings.taxonomy.lens_terms()["trade"][0]
    run_plan = plan(item_count=2)
    body = f"Officials discussed {term} and scheduled a public hearing on the terms."
    prepared = {
        item.item_id: _prepared(item, title="Reporting", body=body)
        for item in run_plan.items
    }
    isolate_ledgers(tmp_path, monkeypatch)

    with (
        caplog.at_level(logging.WARNING, logger="idhazh"),
        with_an_analysis_service(settings) as read,
        a_server_that_refuses_every_completion() as server,
    ):
        stage_work(run_plan, settings=read, scorer=None, prepared=prepared,
                   model_endpoint=server.endpoint)
        assert server.served == len(prepared)

    items_dir = tmp_path / "run" / run_plan.date / "items"
    for item_id in prepared:
        record = Article.read(items_dir / f"{item_id}.article.json")
        assert record.section_id is None
        assert "trade" in record.tags
    assert_dropped_once_and_said_why(
        "article-tags", caplog, capsys.readouterr().err,
        error="SearchEncoderError", distributions=(),
    )


def test_a_text_the_real_encoder_skips_drops_the_comparison_for_the_next_article(
    real_search_encoder: SearchEncoderServer,
    caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str],
) -> None:
    settings = config.load(CONFIG_DIR)
    context = _classification_context(settings)
    assert context.encoder is not None
    sections, tags = classification.current_label_groups(context)
    limits = json.loads((CONFIG_DIR / "text-encoder" / "search-settings.json").read_bytes())
    oversized = PLANTED + "a" * limits["max_text_chars"]

    with caplog.at_level(logging.WARNING, logger="idhazh"):
        gathered = [
            classification.collect_label_evidence(
                item_id, "Reporting", body, context,
                sections=sections, tags=tags,
            )
            for item_id, body in (("first", oversized), ("second", sections.targets[0].text))
        ]

    assert [evidence["kind"] for evidence, _ in gathered] == ["phrases", "phrases"]
    assert_dropped_once_and_said_why(
        "article-tags", caplog, capsys.readouterr().err,
        error="SearchEncoderError", distributions=(),
    )


def test_a_wrong_weights_binding_refuses_the_shard_before_writing_an_article(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, real_search_encoder: SearchEncoderServer,
) -> None:
    settings = config.load(CONFIG_DIR)
    binding = real_search_encoder.binding()
    binding["encoder"]["weights_sha256"] = "0" * 64
    monkeypatch.setenv(SEARCH_ENCODER_BINDING_VARIABLE, json.dumps(binding))
    run_plan = plan(item_count=1)
    item = run_plan.items[0]
    prepared = {item.item_id: _prepared(item, title="Reporting", body="The sanitized body.")}
    isolate_ledgers(tmp_path, monkeypatch)
    with a_server_that_refuses_every_completion() as server:
        with pytest.raises(ValueError, match="weights other than the committed model"):
            stage_work(run_plan, settings=settings, scorer=None, prepared=prepared,
                       model_endpoint=server.endpoint)
        assert server.served == 0

    items_dir = tmp_path / "run" / run_plan.date / "items"
    assert not (items_dir / f"{item.item_id}.article.json").exists()


def test_a_wrong_committed_asset_digest_refuses_even_without_a_binding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
    settings = config.load(CONFIG_DIR)
    encoding = settings.app.classification_encoding
    assert encoding is not None
    changed = encoding.model_copy(update={
        "model_digests": {**encoding.model_digests, encoding.model_file: "0" * 64},
    })
    with pytest.raises(ValueError, match=r"classification_encoding\.model_digests"):
        classification.load_context(
            config=changed, repo_root=REPO_ROOT, config_dir=settings.config_dir,
            taxonomy=settings.taxonomy, watchlist=settings.watchlist,
        )


def test_prepared_shard_without_time_for_labels_leaves_no_article_or_summary(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = config.load(CONFIG_DIR)
    run = settings.app.run.model_copy(update={"shard_wrap_up_minutes": settings.app.run.shard_timeout_minutes})
    settings = replace(settings, app=settings.app.model_copy(update={"run": run}))
    run_plan = plan(item_count=1)
    item = run_plan.items[0]
    draft = _prepared(item, title="Prepared article", body="The sanitized source body.")
    isolate_ledgers(tmp_path, monkeypatch)
    with a_server_that_refuses_every_completion() as server:
        with pytest.raises(TimeoutError):
            stage_work(run_plan, settings=settings, scorer=None, prepared={item.item_id: draft},
                       model_endpoint=server.endpoint)
        assert server.served == 0
    items_dir = tmp_path / "run" / run_plan.date / "items"
    assert not (items_dir / f"{item.item_id}.article.json").exists()
    assert not (items_dir / f"{item.item_id}.summary.json").exists()
