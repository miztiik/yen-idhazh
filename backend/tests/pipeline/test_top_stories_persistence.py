"""Does Python Top-stories telemetry persist selected leads, blackouts, and legacy fallbacks?"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import pytest
from pytest import MonkeyPatch
from support.digest_fragments import day_of, fragment_of
from support.paths import CONFIG_DIR

from idhazh import completed_writes, config, ledger
from idhazh.contracts.base import (
    ServerJob,
    derive_output_digest,
    derive_text_digest,
    derive_url_key,
)
from idhazh.contracts.digest_day import DigestItem, DigestLead
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.placement import TopStoriesApiConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.summary import Summary
from idhazh.contracts.top_stories_selection import (
    TOP_STORIES_ALGORITHM,
    TOP_STORIES_CONTRACT_VERSION,
    SelectedTopStory,
    TopStoriesSelectionResult,
    TopStoriesStats,
)
from idhazh.evals import metrics
from idhazh.stages import common
from idhazh.stages.assemble import (
    PreparedStoryDay,
    ProjectedStoryFields,
    SettledStoryClusterState,
    StoryDayContext,
    stage_assemble,
)
from idhazh.telemetry.publish import top_stories

from ._builders import article_for, isolate_ledgers, plan, summary_for

DAY = "2026-12-05"


def _item(
    item_id: str,
    *,
    vertical: str = "world",
    source_id: str,
    source_name: str,
    title: str,
    published_at: str = "2026-12-05T14:00:00Z",
) -> DigestItem:
    return DigestItem(
        item_id=item_id,
        vertical=vertical,
        title=title,
        source_url=f"https://example.test/{item_id}",
        source_id=source_id,
        source_name=source_name,
        published_at=published_at,
        time_source=TimeSource.FEED,
        summary=(
            "Four independent newsrooms reported the agreement after regulators published "
            "the final binding order in the afternoon session."
        ),
        band=ConfidenceBand.HIGH,
        truncated=False,
        rank_score=1.0,
        carried_by=1,
        introduced_by_run=1,
    )


def test_stage_assemble_requires_top_stories_observations_when_enabled_and_skips_when_disabled(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = plan(item_count=1)
    isolate_ledgers(tmp_path, monkeypatch)
    items = common.VAR_ROOT / run_plan.date / "items"
    items.mkdir(parents=True)
    source = "Officials approved twelve grid substations."
    item = run_plan.items[0]
    extracted = article_for(item).model_copy(
        update={
            "text": source,
            "word_count": metrics.word_count(source),
            "source_word_count": metrics.word_count(source),
            "truncated": False,
        }
    )
    original = summary_for(item)
    written = Summary.model_validate(
        {
            **original.model_dump(),
            "summary": source,
            "output_digest": derive_output_digest(source, title=original.title),
        }
    )
    (items / f"{item.item_id}.article.json").write_text(extracted.to_json(), encoding="utf-8")
    (items / f"{item.item_id}.summary.json").write_text(written.to_json(), encoding="utf-8")

    committed = config.load(CONFIG_DIR)
    assert committed.app.assemble.top_stories_api.enabled is True

    class _MissingLeadsPreparer:
        window_hours = 36.0
        recipe_sha256 = "b" * 64

        def prepare_story_day(self, **kwargs: object) -> PreparedStoryDay:
            return PreparedStoryDay(
                same_story_floor_applied=0.85,
                projected_items={
                    entry.item_id: ProjectedStoryFields(
                        item_id=entry.item_id,
                        same_story_as=None,
                        also_covered_by=0,
                        also_ran_earlier=(),
                    )
                    for entry in kwargs["items"]  # type: ignore[attr-defined]
                },
                leads=(),
                candidate_cluster_state=None,
                top_stories_observations=None,
            )

        def record_story_clusters(
            self,
            *,
            state: Path,
            digest_json: str,
            settled: SettledStoryClusterState,
            identity: WriterIdentity,
            reuse_draft: bool,
            deadline: float | None,
        ) -> Path | None:
            del state, digest_json, settled, identity, reuse_draft, deadline
            return None

    base_dir = tmp_path / "story-base"
    base_dir.mkdir()
    ctx = StoryDayContext(
        preparer=_MissingLeadsPreparer(),
        accepted_base="a" * 40,
        base_dir=base_dir,
        now=datetime.fromisoformat(f"{run_plan.date}T12:00:00Z").astimezone(UTC),
    )

    with pytest.raises(RuntimeError, match="omitted Top stories observations"):
        stage_assemble(
            run_plan,
            settings=committed,
            commit_sha="a" * 40,
            runner="fixture",
            clustering=ctx,
        )

    disabled_assemble = committed.app.assemble.model_copy(
        update={"top_stories_api": TopStoriesApiConfig(enabled=False)}
    )
    disabled_settings = replace(
        committed,
        app=committed.app.model_copy(update={"assemble": disabled_assemble}),
    )
    with completed_writes.collect() as fallback_evidence:
        day = stage_assemble(
            run_plan,
            settings=disabled_settings,
            commit_sha="a" * 40,
            runner="fixture",
            clustering=ctx,
        )
    assert len(day.items) == 1
    assert day.leads == []
    assert not ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
    ).exists()
    fallback_run_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTION_RUNS
    ) / day.date.replace("-", "/")
    assert not [path for path in fallback_evidence if path.parent == fallback_run_dir]


def test_top_stories_telemetry_writes_selected_rows_reuses_drafts_and_records_blackout_and_legacy(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    isolate_ledgers(tmp_path, monkeypatch)
    committed = config.load(CONFIG_DIR)
    day_stamp = DAY
    run_id = f"{day_stamp}-1"
    generated_at = f"{day_stamp}T12:00:00Z"
    entries = (
        ("ai", "Nvidia opens regional compute hub in Europe", "nvidia"),
        ("world", "Parliament approves cross border energy treaty", None),
        ("energy", "Grid operator expands battery storage fleet", None),
    )
    planned_items: list[PlannedItem] = []
    items_dir = common.VAR_ROOT / day_stamp / "items"
    items_dir.mkdir(parents=True)
    for idx, (section, title, _subject) in enumerate(entries, start=1):
        url = f"https://example.test/{section}-{idx}"
        item = PlannedItem(
            item_id=f"article-{idx:016d}",
            url_key=derive_url_key(url),
            canonical_url=url,
            source_id=f"feed-{section}",
            tier=1,
            title=title,
            published_at=f"{day_stamp}T10:00:00Z",
            time_source=TimeSource.FEED,
            rank_score=1.8 - idx * 0.1,
        )
        planned_items.append(item)
        source_text = (
            f"{title}. Officials published the final technical schedule and budget "
            "allocations after completing regulatory reviews across participating sites."
        )
        extracted = article_for(item).model_copy(
            update={
                "section_id": section,
                "fetched_at": generated_at,
                "text": source_text,
                "word_count": metrics.word_count(source_text),
                "source_word_count": metrics.word_count(source_text),
                "truncated": False,
            }
        )
        written_summary = Summary.model_validate(
            {
                **summary_for(item).model_dump(),
                "title": title,
                "summary": source_text,
                "output_digest": derive_output_digest(source_text, title=title),
                "generated_at": generated_at,
            }
        )
        (items_dir / f"{item.item_id}.article.json").write_text(
            extracted.to_json(), encoding="utf-8"
        )
        (items_dir / f"{item.item_id}.summary.json").write_text(
            written_summary.to_json(), encoding="utf-8"
        )

    run_plan = RunPlan(
        date=day_stamp,
        run_id=run_id,
        generated_at=generated_at,
        rank_version=plan().rank_version,
        shards=1,
        items=planned_items,
    )
    identity = WriterIdentity(
        run_id=run_id,
        attempt=1,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="stages.assemble",
        git_sha="a" * 40,
    )

    class _PreparedLeadsService:
        window_hours = 36.0
        recipe_sha256 = "b" * 64

        def prepare_story_day(self, **kwargs: object) -> PreparedStoryDay:
            items = list(kwargs["items"])  # type: ignore[call-overload]
            leads = [
                SelectedTopStory(
                    position=pos,
                    item_id=entry.item_id,
                    reason=(
                        "Nvidia is on our watchlist."
                        if pos == 1
                        else f"The lead story on our {entry.section_id} desk."
                    ),
                    reason_kind="watchlist" if pos == 1 else "desk-fallback",
                    section_id=entry.section_id,
                    source_id=entry.source_id,
                    score=round(2.0 - pos * 0.2, 4),
                    rank_score=entry.rank_score,
                    rank_term=entry.rank_score or 1.0,
                    shared_subject_term=0.0,
                    multi_outlet_term=0.0,
                    also_covered_by=0,
                    faithful_outlets_today=1,
                    age_hours=2.0,
                    freshness=1.0,
                    from_yesterday=False,
                    from_desk_fallback=pos > 1,
                    cluster_anchor_item_id=entry.item_id,
                    primary_subject_id="nvidia" if pos == 1 else None,
                    matched_subjects=["nvidia"] if pos == 1 else [],
                )
                for pos, entry in enumerate(items, start=1)
            ]
            selection = TopStoriesSelectionResult(
                version=TOP_STORIES_CONTRACT_VERSION,
                algorithm=TOP_STORIES_ALGORITHM,
                algorithm_version=TOP_STORIES_CONTRACT_VERSION,
                date=day_stamp,
                leads=leads,
                omitted=[],
                stats=TopStoriesStats(
                    items_in=3,
                    eligible_items=3,
                    candidate_count=3,
                    selected_count=3,
                    real_reason_count=1,
                    from_yesterday_count=0,
                    yesterday_overflow_count=0,
                    under_leading_min=False,
                    eligible_multi_outlet_clusters=0,
                    selected_multi_outlet_clusters=0,
                    omitted_band_low=0,
                    omitted_truncated=0,
                    omitted_clock_not_feed=0,
                    omitted_folded_into_cluster=0,
                    omitted_degenerate_text=0,
                    omitted_boilerplate_cluster=0,
                    omitted_no_reason=0,
                    omitted_desk_full=0,
                    omitted_source_cap=0,
                    omitted_cluster_cap=0,
                    omitted_subject_cap=0,
                    omitted_block_full=0,
                    cutoff_score=leads[-1].score,
                    best_uncapped_omitted_score=None,
                    capped_above_cutoff_count=0,
                    best_capped_score=None,
                ),
            )
            return PreparedStoryDay(
                same_story_floor_applied=0.85,
                projected_items={
                    entry.item_id: ProjectedStoryFields(
                        item_id=entry.item_id,
                        same_story_as=None,
                        also_covered_by=0,
                        also_ran_earlier=(),
                    )
                    for entry in items
                },
                leads=tuple(
                    DigestLead(item_id=lead.item_id, reason=lead.reason) for lead in leads
                ),
                candidate_cluster_state=None,
                top_stories_observations=selection,
            )

        def record_story_clusters(
            self,
            *,
            state: Path,
            digest_json: str,
            settled: SettledStoryClusterState,
            identity: WriterIdentity,
            reuse_draft: bool,
            deadline: float | None,
        ) -> Path | None:
            del state, digest_json, settled, identity, reuse_draft, deadline
            return None

    base_dir = tmp_path / "prepared-base"
    base_dir.mkdir()
    with completed_writes.collect() as evidence:
        day = stage_assemble(
            run_plan,
            settings=committed,
            commit_sha=identity.git_sha,
            runner="fixture",
            writer_identity=identity,
            clustering=StoryDayContext(
                preparer=_PreparedLeadsService(),
                accepted_base=identity.git_sha,
                base_dir=base_dir,
                now=datetime.fromisoformat(generated_at).astimezone(UTC),
            ),
        )

    assert len(day.leads) == 3
    raw_day_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
    ) / day_stamp.replace("-", "/")
    (parquet_path,) = [path for path in evidence if path.parent == raw_day_dir]
    rows = ledger.load([parquet_path], model=SelectedTopStoryRow)
    digest_json = (
        common.PUBLIC_ROOT / day_stamp.replace("-", "/") / "digest.json"
    ).read_text(encoding="utf-8")
    expected_digest_sha = derive_text_digest(digest_json)
    expected_config_sha = top_stories.selection_config_digest(
        committed.app.ui, committed.app.placement
    )
    assert [row.position for row in rows] == [1, 2, 3]
    assert [row.item_id for row in rows] == [lead.item_id for lead in day.leads]
    assert all(
        row.date == day_stamp
        and row.run_id == run_id
        and row.digest_sha256 == expected_digest_sha
        and row.selection_config_sha256 == expected_config_sha
        and row.desk is None
        for row in rows
    )

    run_raw_day_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTION_RUNS
    ) / day_stamp.replace("-", "/")
    (run_parquet_path,) = [path for path in evidence if path.parent == run_raw_day_dir]
    (run_row,) = ledger.load([run_parquet_path], model=SelectionRunRow)
    assert run_row.selection_mode == "api"
    assert run_row.algorithm == TOP_STORIES_ALGORITHM
    assert run_row.algorithm_version == TOP_STORIES_CONTRACT_VERSION
    assert run_row.real_reason_count == 1
    assert run_row.cutoff_score == pytest.approx(rows[-1].score)

    replay_selection = TopStoriesSelectionResult(
        version=TOP_STORIES_CONTRACT_VERSION,
        algorithm=TOP_STORIES_ALGORITHM,
        algorithm_version=TOP_STORIES_CONTRACT_VERSION,
        date=day_stamp,
        leads=[
            SelectedTopStory(
                position=row.position,
                item_id=row.item_id,
                reason="Verified lead.",
                reason_kind=row.reason_kind,
                section_id=row.desk,
                source_id=row.source_id,
                score=row.score,
                rank_score=row.rank_score,
                rank_term=row.rank_term if row.rank_term is not None else 0.0,
                shared_subject_term=row.shared_subject_term,
                multi_outlet_term=row.multi_outlet_term,
                also_covered_by=row.also_covered_by,
                faithful_outlets_today=row.faithful_outlets_today,
                age_hours=row.age_hours,
                freshness=row.freshness,
                from_yesterday=row.from_yesterday,
                from_desk_fallback=row.from_desk_fallback,
                cluster_anchor_item_id=row.cluster_anchor_item_id,
                primary_subject_id=row.primary_subject_id,
                matched_subjects=(
                    [row.primary_subject_id] if row.primary_subject_id is not None else []
                ),
            )
            for row in rows
        ],
        omitted=[],
        stats=TopStoriesStats(
            items_in=3,
            eligible_items=3,
            candidate_count=3,
            selected_count=3,
            real_reason_count=1,
            from_yesterday_count=0,
            yesterday_overflow_count=0,
            under_leading_min=False,
            eligible_multi_outlet_clusters=0,
            selected_multi_outlet_clusters=0,
            omitted_band_low=0,
            omitted_truncated=0,
            omitted_clock_not_feed=0,
            omitted_folded_into_cluster=0,
            omitted_degenerate_text=0,
            omitted_boilerplate_cluster=0,
            omitted_no_reason=0,
            omitted_desk_full=0,
            omitted_source_cap=0,
            omitted_cluster_cap=0,
            omitted_subject_cap=0,
            omitted_block_full=0,
            cutoff_score=rows[-1].score,
            best_uncapped_omitted_score=None,
            capped_above_cutoff_count=0,
            best_capped_score=None,
        ),
    )
    assert (
        top_stories.record(
            common.STATE_ROOT,
            day,
            digest_json,
            selection=replay_selection,
            ui=committed.app.ui,
            placement=committed.app.placement,
            identity=identity,
            reuse_draft=True,
        )
        == parquet_path
    )
    assert (
        top_stories.record_selection_run(
            common.STATE_ROOT,
            day,
            digest_json,
            selection=replay_selection,
            ui=committed.app.ui,
            placement=committed.app.placement,
            identity=identity,
            reuse_draft=True,
        )
        == run_parquet_path
    )

    empty_state = tmp_path / "zero-leads-state"
    blackout_day = day.model_copy(update={"leads": []})
    blackout_json = blackout_day.to_json()
    zero_selection = TopStoriesSelectionResult(
        version=TOP_STORIES_CONTRACT_VERSION,
        algorithm=TOP_STORIES_ALGORITHM,
        algorithm_version=TOP_STORIES_CONTRACT_VERSION,
        date=day_stamp,
        leads=[],
        omitted=[],
        stats=TopStoriesStats(
            items_in=3,
            eligible_items=2,
            candidate_count=1,
            selected_count=0,
            real_reason_count=0,
            from_yesterday_count=0,
            yesterday_overflow_count=0,
            under_leading_min=True,
            eligible_multi_outlet_clusters=0,
            selected_multi_outlet_clusters=0,
            omitted_band_low=1,
            omitted_truncated=0,
            omitted_clock_not_feed=0,
            omitted_folded_into_cluster=0,
            omitted_degenerate_text=0,
            omitted_boilerplate_cluster=0,
            omitted_no_reason=1,
            omitted_desk_full=0,
            omitted_source_cap=0,
            omitted_cluster_cap=0,
            omitted_subject_cap=0,
            omitted_block_full=0,
            cutoff_score=None,
            best_uncapped_omitted_score=None,
            capped_above_cutoff_count=0,
            best_capped_score=None,
        ),
    )
    assert (
        top_stories.record(
            empty_state,
            blackout_day,
            blackout_json,
            selection=zero_selection,
            ui=committed.app.ui,
            placement=committed.app.placement,
            identity=identity,
        )
        is None
    )
    blackout_run_path = top_stories.record_selection_run(
        empty_state,
        blackout_day,
        blackout_json,
        selection=zero_selection,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
    )
    assert blackout_run_path is not None and blackout_run_path.is_file()
    (blackout_run,) = ledger.load([blackout_run_path], model=SelectionRunRow)
    assert blackout_run.selection_mode == "api"
    assert blackout_run.selected_count == 0
    assert blackout_run.under_leading_min is True

    legacy_state = tmp_path / "legacy-state"
    legacy_items = [
        _item(
            "ai-71", vertical="ai", source_id="feed-ai", source_name="AI Dispatch",
            title="Nvidia opens regional compute hub in Europe",
            published_at="2026-12-04T22:00:00Z",
        ),
        _item(
            "world-72", source_id="feed-world", source_name="World Desk",
            title="Parliament approves cross border energy treaty",
        ),
    ]
    legacy_leads = [
        DigestLead(item_id="ai-71", reason="Nvidia is on our watchlist."),
        DigestLead(item_id="world-72", reason="The lead story on our World desk."),
    ]
    legacy_day = day_of(
        fragment_of(legacy_items, run_id=run_id, completed_at=generated_at)
    ).model_copy(update={"leads": legacy_leads})
    legacy_run_path = top_stories.record_selection_run(
        legacy_state,
        legacy_day,
        legacy_day.to_json(),
        selection=None,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
    )
    assert legacy_run_path is not None and legacy_run_path.is_file()
    (legacy_run,) = ledger.load([legacy_run_path], model=SelectionRunRow)
    assert legacy_run.selection_mode == "fallback-legacy"
    assert legacy_run.selected_count == 2
    assert legacy_run.real_reason_count == 1
    assert legacy_run.from_yesterday_count == 1
