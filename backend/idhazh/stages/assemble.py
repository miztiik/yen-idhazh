"""Collect whatever finished, publish it, and append the ledger.

One stage, one module. `idhazh.cli` chooses which stage runs and holds no stage
body of its own (CLAUDE.md section 1a, "A router is the sharpest case").
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import date as date_type
from datetime import datetime, timedelta
from pathlib import Path
from typing import Final

from idhazh import (
    ask_top_stories,
    assemble,
    atomic_write,
    completed_writes,
    config,
    ledger,
    publication,
    rank,
    run_context,
    telemetry,
)
from idhazh.contracts.base import ServerJob
from idhazh.contracts.digest_day import DigestDay, DigestItem
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.item_health import ItemOutcome
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import ModelRole, ModelUse, RunManifest
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.seen import PublishedRow
from idhazh.contracts.source_health_view import SourceHealthView
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.visual_decision import VisualDecision, VisualKind
from idhazh.embed import Embedder
from idhazh.evals import sampling, score, writer
from idhazh.fingerprint import (
    prose_changed_alone,
)
from idhazh.render import write_charts_from_decisions
from idhazh.similarity.assemble_story_clusters import AssemblyClustering, ClusteredStories
from idhazh.similarity.group_story_window import project_story_groups
from idhazh.stages import common
from idhazh.stages.common import (
    INPUTS_PAYLOAD,
    LOG,
    _extraction_health,
    _item_payloads,
    _load_day,
    _load_manifest,
    _run_dir,
)
from idhazh.telemetry import run_shards, source_health
from idhazh.telemetry.publish import day_metrics, dispatch, story_clusters, top_stories
from idhazh.telemetry.publish import source_health as source_health_publish

#: The shard element of this job's segment names. `assemble` runs once for the
#: whole day rather than fanning out, so it is shard 0 of one - the same answer
#: the machine probe gives for every job that is not a work shard.
ASSEMBLE_SHARD: Final = 0

#: The name a file this stage writes through the ledger door carries as its
#: producer: this module's own dotted name, less the package.
PRODUCER: Final = __name__.partition(".")[2]


def _index_root() -> Path:
    """Where a month's search index goes, derived from the digest root it projects.

    Derived rather than a constant of its own, because a constant does not move
    when a caller moves the days. A test that redirects `PUBLIC_ROOT` at a
    temporary tree used to leave this pointing at the repository, so the suite
    rebuilt the committed shard out of fixture days - which is how the shard on
    `main` came to name one item no published day holds.
    """
    return common.PUBLIC_ROOT.parent / "assist" / "index"


def _earlier_days(
    date: str, *, window_hours: float, cutoff: datetime | None = None,
) -> list[assemble.EarlierDay]:
    """The published days the same-story window can still reach, newest first.

    **Guardrail #12 declaration.** This read is bounded by the window and never
    by the archive. The count is `ceil(window_hours / 24)` days - two at the
    36-hour default - so it is the same work on the thousandth day as on the
    third, and raising the window is the only thing that can make it more. Each
    day is one `digest.json` already on disk, opened once.

    A bounded fixture cannot answer the question this read asks, which is the
    other half of the declaration: the question is whether a story published
    this morning is the story an EARLIER PUBLISHED DAY already carried, and only
    that day's own payload holds the vectors to answer it. A day the pass cannot
    see is a duplicate the reader gets.

    A day that is not on disk is a quiet miss rather than a failure: the
    archive starts somewhere, and a run near that start reads fewer days than
    the window allows.
    """
    if window_hours <= 0.0:
        return []
    today = date_type.fromisoformat(date)
    reach = (
        (today - (cutoff - timedelta(hours=window_hours)).date()).days
        if cutoff is not None else math.ceil(window_hours / 24.0)
    )
    found: list[assemble.EarlierDay] = []
    for back in range(1, reach + 1):
        stem = (today - timedelta(days=back)).isoformat()
        day = _load_day(assemble.day_dir(common.PUBLIC_ROOT, stem) / "digest.json")
        if day is None:
            continue
        found.append(assemble.EarlierDay(date=stem, items=day.items, embeddings=day.embeddings))
    return found


def _recorded_inputs(items_dir: Path) -> PipelineInputs | None:
    """What the shards recorded, or nothing when no shard summarized anything."""
    path = items_dir / INPUTS_PAYLOAD
    if not path.is_file():
        return None
    return PipelineInputs.model_validate_json(path.read_text(encoding="utf-8"))


def _report_prose_change(inputs: PipelineInputs | None, previous: RunManifest | None) -> None:
    """Say when the words we asked for moved and the machine reading them did not.

    The one alarm that survives the retired stamp (maintainer decision, 2026-09-10).
    It reports and never blocks: the run publishes, every number is read, and
    the operator is told which input moved.

    The comparison is against the newest earlier run on the same manifest, which
    the caller already holds in memory - one payload, whatever the archive has
    grown to (Guardrail #12).
    """
    if inputs is None or previous is None:
        return
    earlier = next((run.inputs for run in reversed(previous.runs) if run.inputs is not None), None)
    moved = prose_changed_alone(earlier, inputs)
    if not moved:
        return
    message = (
        f"the words we ask for moved and the model and the binary did not: "
        f"{', '.join(moved)}. Summaries written before and after this run answer "
        f"a different ask."
    )
    print(f"::warning title=Prose changed, model did not::{message}")
    LOG.warning("%s", message)


def _report_nothing_published(day: DigestDay, plan: RunPlan) -> None:
    """A run that had stories to write and wrote none says so on the summary.

    This stage runs on a bad day on purpose - `digest.yml` gives it
    `if: always()`, because a run that publishes nothing on a bad day is a run
    whose bad days are invisible. The cost of that is a stage that can decide
    nothing and still exit 0, and on 2026-09-14 it did: 80 stories planned, 80
    recorded `not_attempted`, an empty day committed, exit 0, and the only
    sentence naming the cause was in a work-job log that expires. The published
    record keeps the symptom for ever and kept the cause for ninety days.

    So it speaks, and it does not exit non-zero. Failing here would skip the
    steps that commit the day, which is the invisibility the `if: always()` was
    put there to prevent - the day has to land AND the run summary has to carry
    a red line saying the day is empty and where the reason is. Raising instead
    would trade one silence for another.

    A day that planned nothing is not this: the pipeline found no new article,
    which is a quiet day and not a fault.
    """
    if day.items or not day.items_planned:
        return
    message = (
        f"{plan.date} planned {day.items_planned} stories and published none of them "
        f"({day.items_failed} recorded as failed). The day is still committed, so the "
        f"reader sees an empty day and the console sees the counts. The reason is in "
        f"the work jobs of this run, not in anything this run published"
    )
    print(f"::error title=The run published nothing::{message}")
    LOG.error("%s", message)


def _log_api_leads(result: ask_top_stories.TopStoriesSelectionResult) -> None:
    """Log the Top stories service selection counters and refusal summary."""
    selected = result.stats.selected_count
    real = result.stats.real_reason_count
    LOG.info(
        "leading stories date=%s block=%s real_reasons=%s coverage=%s from_yesterday=%s "
        "algorithm=%s version=%s candidates=%s",
        result.date,
        selected,
        real,
        f"{real / selected:.2f}" if selected else "n/a",
        result.stats.from_yesterday_count,
        result.algorithm,
        result.algorithm_version,
        result.stats.candidate_count,
    )
    for entry in result.omitted:
        LOG.info(
            "leading stories date=%s omitted item=%s because=%s",
            result.date,
            entry.item_id,
            entry.refusal,
        )


def stage_assemble(
    plan: RunPlan,
    *,
    settings: config.Settings,
    commit_sha: str,
    runner: str = "local",
    regenerate_only: bool = False,
    writer_identity: WriterIdentity | None = None,
    reuse_fragment: bool = False,
    top_stories_origin: str | None = None,
    clustering: AssemblyClustering | None = None,
) -> DigestDay:
    """Collect whatever finished, publish it, and append the ledger.

    The plan records the count its matrix dispatched. This stage never counts
    the work jobs that filed a row: a denominator taken from those rows could
    not disagree with them, and disagreeing is the only thing the cell is for.
    """
    if plan.selected_input is not None and plan.selected_input.producer_sha != commit_sha:
        raise ValueError("selected assembly must retain the producing revision")
    publication.read_inventory(common.PUBLIC_ROOT.parent)
    items_dir = _run_dir(plan.date) / "items"
    names = assemble.source_names(settings.sources)
    target = assemble.day_dir(common.PUBLIC_ROOT, plan.date)
    previous_day = _load_day(target / "digest.json")
    if previous_day is not None and any(
        item.updated_by_run is not None for item in previous_day.items
    ):
        raise ValueError("cannot rebuild a corrected edition from its original fragments")
    previous_manifest = _load_manifest(target / "run.json", day=previous_day)
    # The plan's own id, because the work shards filed their ledger rows under it
    # and this stage writes the day's census into the same files. Deriving a
    # second one here would key assemble's rows differently from the shards' and
    # land every item twice.
    run_id = plan.run_id
    # The names this run collected but will not render. A story relabelled onto
    # one of them publishes under its feed's vertical instead, so the page and
    # the operator surface cannot say opposite things about the same name.
    below_floor_desks = rank.desks_below_floor(plan.verticals)
    digest_items = []
    summaries: list[Summary] = []
    rows = []
    decisions: list[VisualDecision] = []
    # Every planned item's census row. A shard that reached the item sealed the
    # row itself and left it beside the payloads, so this prefers that row: it
    # carries 119 cells where the article and the summary between them carry 40,
    # and it names the worker and the workflow job that ran the item. The rebuild
    # is what an item no shard reached gets, which is what keeps the denominator
    # in this file - and it passes neither `shard` nor `job`, because this stage
    # runs once for the whole day on a machine that read none of these items.
    item_health_rows = [
        telemetry.census_row(
            recorded=payload.recorded,
            planned=payload.planned,
            article=payload.article,
            summary=payload.summary,
            date=plan.date,
            run_id=run_id,
            extraction=_extraction_health(payload.article, settings),
        )
        for payload in _item_payloads(plan, items_dir)
    ]

    for payload in _item_payloads(plan, items_dir, require_summary=True):
        article = payload.article
        summary = payload.summary
        if article is None or summary is None:
            continue
        if plan.selected_input is not None and (
            article.vertical is not None or article.item_id != payload.planned.item_id
            or article.url_key != payload.planned.url_key
            or article.canonical_url != payload.planned.canonical_url
            or article.source_id != payload.planned.source_id
            or summary.item_id != payload.planned.item_id
            or summary.url_key != payload.planned.url_key
        ):
            raise ValueError("worker payloads do not agree with the selected plan member")
        summaries.append(summary)
        if summary.status is not SummaryStatus.OK:
            continue

        # A saved row keeps its original band; fresh publication grades its HHEM
        # score under today's policy. No evaluation means explicitly unscored.
        if payload.eval_path.exists():
            row = EvalRow.read(payload.eval_path)
            rows.append(row)
            decided = score.verdict(row.hhem, config=settings.app.evaluation)
        else:
            decided = score.verdict(None, config=settings.app.evaluation)
        decision = (
            VisualDecision.read(payload.decision_path) if payload.decision_path.exists() else None
        )
        if decision is not None:
            decisions.append(decision)
        digest_items.append(
            assemble.to_digest_item(
                article=article,
                summary=summary,
                band=decided.band,
                band_reason=decided.reason,
                source_name=names.get(article.source_id, article.source_id),
                run_n=1,
                decision=decision,
                planned=payload.planned,
                below_floor_desks=below_floor_desks,
            )
        )

    generated_at = assemble.utc_now()
    embedder = Embedder(config.REPO_ROOT, settings.app.assist)
    identity = writer_identity or WriterIdentity(
        run_id=run_id,
        attempt=run_context.run_attempt(),
        job=ServerJob.ASSEMBLE,
        shard=ASSEMBLE_SHARD,
        producer=PRODUCER,
        git_sha=commit_sha,
    )

    # This run's own block, under a name no other run of the day can reach, so
    # there is nothing here for a rebase to merge. It is written before the day
    # because the day is assembled out of it.
    fragment_file = assemble.fragment_path(common.STATE_ROOT, date=plan.date, run_id=run_id)
    # A run that comes back keeps the clock it already filed under. That clock
    # is what puts this run's block where it is, so moving it would move a whole
    # block past one a reader has already read.
    landed_at = (
        DigestRunFragment.read(fragment_file).completed_at
        if fragment_file.exists()
        else generated_at
    )
    failed_item_ids = [row.item_id for row in item_health_rows if row.outcome is ItemOutcome.FAILED]
    legacy_statistics = (
        None if plan.selected_input is not None or (
            digest_items and all(item.has_content_labels for item in digest_items)
        )
        else list(plan.verticals)
    )
    retained_fragment = (
        DigestRunFragment.read(fragment_file) if reuse_fragment and fragment_file.exists() else None
    )
    sealed_fields = {"band", "band_reason", "source_kind"}
    if retained_fragment is not None and (
        retained_fragment.date != plan.date
        or retained_fragment.run_id != run_id
        # Sealed confidence and historical publisher provenance are not content mismatches.
        or [item.model_dump(exclude=sealed_fields) for item in retained_fragment.items]
        != [item.model_dump(exclude=sealed_fields) for item in digest_items]
        or retained_fragment.items_planned != len(plan.items)
        or retained_fragment.failed_item_ids != failed_item_ids
        or retained_fragment.verticals != legacy_statistics
    ):
        raise ValueError("retained source fragment does not match the saved completed items")
    if retained_fragment is not None:
        completed_writes.record(fragment_file, fragment_file.read_bytes())
    if (
        not regenerate_only
        and retained_fragment is None
        and ledger.accepts_new_rows(LedgerName.DIGEST_FRAGMENTS, len(digest_items))
    ):
        atomic_write.write_atomic(
            fragment_file,
            DigestRunFragment(
                version=DigestRunFragment.schema_version(),
                date=plan.date,
                run_id=run_id,
                completed_at=landed_at,
                items=digest_items,
                verticals=legacy_statistics,
                items_planned=len(plan.items),
                failed_item_ids=failed_item_ids,
                embeddings=assemble.build_embeddings(digest_items, embedder),
            ).to_json(),
        )

    if previous_day is not None and assemble.predates_fragments(previous_day):
        # This date was published before runs filed their own blocks, so the
        # blocks that built it do not exist and never will. Assembling from what
        # is on disk would publish this run alone and delete every story the
        # reader has already been shown, so the day it already has stands and
        # this run's block waits in `state/` for nothing.
        day = previous_day
    else:
        fragments = assemble.read_fragments(common.STATE_ROOT, plan.date)
        clustered: ClusteredStories | None = None
        completed_ids = frozenset(item.item_id for item in digest_items)

        def cluster_members(
            items: Sequence[DigestItem],
        ) -> tuple[list[DigestItem], list[assemble.StoryClusterSummary]]:
            nonlocal clustered
            if clustering is None:
                # Local builds without the publishing job have search vectors,
                # not permission to use them as story-grouping evidence.
                return list(items), []
            earlier_days = _earlier_days(
                plan.date, window_hours=clustering.service.window_hours,
                cutoff=clustering.base.cutoff,
            )
            clustered = clustering.service.cluster(
                clustering.base, plan.run_id, items, earlier_days, completed_ids,
                deadline=clustering.deadline,
            )
            return (
                project_story_groups(items, earlier_days, clustered.groups),
                list(clustered.groups),
            )

        prepared = assemble.prepare_day(
            fragments,
            taxonomy=settings.taxonomy,
            placement=settings.app.placement,
            cluster_members=cluster_members,
        )
        top_stories_selection: ask_top_stories.TopStoriesSelectionResult | None = None
        if settings.app.assemble.top_stories_api.enabled:
            origin = (
                top_stories_origin
                if top_stories_origin is not None
                else common.TOP_STORIES_ORIGIN
            )
            top_stories_selection = ask_top_stories.select_top_stories(
                date=prepared.date,
                now=prepared.generated_at,
                items=prepared.items,
                story_clusters=prepared.clusters,
                watchlist=settings.watchlist,
                desk_names=prepared.desk_names,
                ui=settings.app.ui,
                placement=settings.app.placement,
                api=settings.app.assemble.top_stories_api,
                config_dir=settings.config_dir,
                origin=origin,
            )
            _log_api_leads(top_stories_selection)
            leads = top_stories_selection.to_digest_leads()
        else:
            leads = assemble.leading_stories(
                prepared.items,
                date=prepared.date,
                watchlist=settings.watchlist,
                ui=settings.app.ui,
                placement=settings.app.placement,
                now=prepared.generated_at,
                desk_names=prepared.desk_names,
            )
        day = assemble.build_assembled_day(
            prepared,
            retention_window_months=settings.app.retention.image_months,
            leads=leads,
        )
        digest_json = day.to_json()
        atomic_write.write_atomic(target / "digest.json", digest_json)
        if clustering is not None and clustering.base.may_settle and clustered is not None:
            story_clusters.record(
                common.STATE_ROOT, day, digest_json, candidate=clustered.candidate,
                previous=clustering.base.previous, recipe_sha256=clustering.service.recipe_sha256,
                identity=identity, max_lifecycle_entries=clustering.service.max_lifecycle_entries,
                completed_item_ids={
                    item for group in clustered.groups for item in group.member_item_ids
                },
                reuse_draft=not regenerate_only,
            )
        top_stories.record(
            common.STATE_ROOT,
            day,
            digest_json,
            selection=top_stories_selection,
            ui=settings.app.ui,
            placement=settings.app.placement,
            identity=identity,
            reuse_draft=not regenerate_only,
        )
        top_stories.record_selection_run(
            common.STATE_ROOT,
            day,
            digest_json,
            selection=top_stories_selection,
            ui=settings.app.ui,
            placement=settings.app.placement,
            identity=identity,
            reuse_draft=not regenerate_only,
        )

    # Each format has its own writer. In particular, a grid decision must never
    # be parsed as VisualData by the chart writer. Both run before inventory
    # records the day, because the inventory skips a file that is not there.
    write_charts_from_decisions(
        day,
        (decision for decision in decisions if decision.kind is VisualKind.CHART),
        public_root=common.PUBLIC_ROOT.parent,
    )

    # The month shard is a projection of the days on disk, so it is rebuilt after
    # the day is written and never patched in place.
    index = assemble.rebuild_search_index(
        digest_root=common.PUBLIC_ROOT, index_root=_index_root(), month=assemble.month_of(plan.date)
    )

    # The committed payload tree, which is what this stage can see. It is not the
    # published site and the Pages cap is not measured here - the site is built
    # by a later step in this same job, and `idhazh site-weight` measures it
    # there. See docs/architecture/publishing/layout.md.
    publication.record_day(common.PUBLIC_ROOT.parent, day)
    site_bytes, site_files = assemble.site_size(common.PUBLIC_ROOT)
    observability = settings.app.observability
    # The instrument that actually wrote this run's rows. No rows means no
    # instrument, which is what tells a run that was switched off or not drawn
    # apart from one whose weights would not load.
    instruments = sorted({row.scorer_version for row in rows})
    recorded_inputs = _recorded_inputs(items_dir)
    manifest = assemble.build_manifest(
        plan=plan,
        day=day,
        previous=previous_manifest,
        summaries=summaries,
        models=[
            ModelUse(role=ModelRole.SUMMARIZER, model_ref=settings.models.summarizer),
        ],
        commit_sha=commit_sha,
        runner=runner,
        started_at=plan.generated_at,
        completed_at=generated_at,
        config_digests=settings.digests,
        site_bytes=site_bytes,
        site_files=site_files,
        shards=plan.shards,
        inputs=recorded_inputs,
        item_health_rows=item_health_rows,
        decisions=decisions,
        evaluation_enabled=observability.evaluation_enabled,
        evaluation_sample_rate=observability.sample_rate,
        evaluation_sampled=sampling.run_is_sampled(run_id, observability.sample_rate),
        scorer_version=instruments[0] if len(instruments) == 1 else None,
        rank_version=(
            rank.RANK_VERSION if plan.selected_input is None
            else plan.selected_input.rank_version
        ),
        same_story_floor_applied=clustering.service.floor if clustering is not None else None,
    )
    _report_prose_change(recorded_inputs, previous_manifest)
    atomic_write.write_atomic(target / "run.json", manifest.to_json())
    publication.record_files(
        common.PUBLIC_ROOT.parent,
        paths=[f"digest/{plan.date.replace('-', '/')}/run.json"],
    )
    publication.record_month(common.PUBLIC_ROOT.parent, assemble.month_of(plan.date))
    # This job's own raw files, never another writer's. A work shard recorded the
    # same items hours ago on another runner, and each files its own file through
    # the ledger door; the settlement keeps one row an item. `assemble` runs once
    # for the whole day, so it is shard 0 of one.
    run_shards.record(common.STATE_ROOT, manifest, identity=identity)
    published = (
        0
        if regenerate_only
        else ledger.append_published(
            common.STATE_ROOT, day.date, _published_rows(day, plan), identity=identity
        )
    )
    filed = (
        []
        if regenerate_only
        else ledger.persist(
            common.STATE_ROOT,
            item_health_rows,
            ledger=LedgerName.ITEM_HEALTH,
            covers=plan.date,
            identity=identity,
        )
    )
    item_health = len(item_health_rows) if filed else 0
    landed = (
        0
        if regenerate_only
        else writer.file_measurements(common.STATE_ROOT, rows, identity=identity)
    )
    # Every projection of the instrument, in the one order `dispatch` names. It
    # runs after the ledgers this stage appended and reads those files rather
    # than anything in memory here, so a run that failed to append publishes the
    # record as it stands rather than as it hoped.
    #
    instrument = dispatch.publish_all(
        state_root=common.STATE_ROOT,
        digest_root=common.PUBLIC_ROOT,
        date=plan.date,
        # The run appended to one month, so that is the only one that can have
        # changed. Every other shard is rebuilt only if it is missing.
        month=assemble.month_of(plan.date),
        # The day this run publishes, not the wall clock. A run that crosses
        # midnight UTC would otherwise prune against one month and write into
        # another.
        today=date_type.fromisoformat(plan.date),
        run_id=run_id,
        generated_at=generated_at,
        day=day,
        manifest=manifest,
        settings=settings,
        # Nothing waits any more. Every writer files its own path under the day
        # its rows name, so a run that died three days ago left those rows in
        # that day rather than in a ledger somebody had to drain.
        compaction_lag_days=0,
        rows_uncompacted=0,
        # The day this run assembled. It is the newest day the record can cover,
        # because this run is the one writing it.
        covers_through=plan.date,
        include_source_health=plan.selected_input is None and writer_identity is None,
    )
    yield_alarm = None if instrument.sources is None else source_health_publish.yield_alarm(
        instrument.sources,
        alarm_point=settings.app.collect.source_yield_alarm_point,
        min_decisions=settings.app.collect.source_yield_alarm_min_decisions,
    )
    if yield_alarm is not None:
        # Same shape as the site-budget alarm below: an Actions workflow command,
        # so a person sees it on the run summary. The console has carried these
        # counts all along and nobody read them, which is why this speaks.
        print(f"::warning title=Sources answering but not reading::{yield_alarm}")
        LOG.warning("%s", yield_alarm)
    if not regenerate_only and instrument.sources is not None:
        _retire_low_yield_sources(
            instrument.sources,
            plan=plan,
            run_id=run_id,
            settings=settings,
            commit_sha=commit_sha,
            writer_identity=identity,
        )
    _report_nothing_published(day, plan)
    LOG.info(
        "published date=%s items=%s partial=%s eval_rows=%s addresses=%s item_health_rows=%s "
        "search_index=%s/%s day_metrics=%s projections=%s",
        plan.date,
        len(day.items),
        day.partial,
        landed,
        published,
        item_health,
        len(index.entries),
        index.vector_bytes // index.dimensions,
        day_metrics.day_metrics_relpath(plan.date),
        ",".join(instrument.dispatched),
    )
    return day


def _retire_low_yield_sources(
    view: SourceHealthView,
    *,
    plan: RunPlan,
    run_id: str,
    settings: config.Settings,
    commit_sha: str,
    writer_identity: WriterIdentity | None = None,
) -> int:
    """File a retirement for every source that has held under the mark long enough.

    **Behind `collect.source_quality_auto_retire`, default off.** A countdown
    nobody has watched fire is a countdown nobody has checked, so the first
    release draws the dwell on `/console/voices/` and files nothing. The flag
    carries its removal condition on the line that declares it (Guardrail #6).

    It runs after the console view is published rather than before, and reads
    that view's own rows. The console and the retirement then rest on one
    reading of the record: a person watching `retires in 2 days` sees exactly
    the number that fires.

    Nothing here edits `config/sources.json`. Retirement is filed against the
    endpoint, so a curator who disagrees edits that feed's URL and the address
    is asked again with a clean record.
    """
    if not settings.app.collect.source_quality_auto_retire:
        return 0
    feeds = source_health_publish.active_feeds(
        settings.sources, [vertical.id for vertical in settings.taxonomy.verticals]
    )
    filed = source_health.low_yield_retirements(
        feeds,
        view=view,
        already={row.endpoint_key for row in ledger.load_retirements(common.STATE_ROOT)},
        date=plan.date,
        run_id=run_id,
    )
    if not filed:
        return 0
    landed = source_health.file_retirements(
        common.STATE_ROOT,
        filed,
        writer_identity
        or WriterIdentity(
            run_id=run_id,
            attempt=run_context.run_attempt(),
            job=ServerJob.ASSEMBLE,
            shard=ASSEMBLE_SHARD,
            producer=PRODUCER,
            git_sha=commit_sha,
        ),
    )
    knobs = settings.app.collect
    print(
        "::warning title=Sources retired on their own yield::"
        f"{len(filed)} source(s) stayed under {knobs.source_yield_alarm_point:.0%} for "
        f"{knobs.source_quality_dwell_days} days running and will not be asked again: "
        f"{', '.join(row.feed_id for row in filed)}. Edit that feed's URL in "
        "config/sources.json to ask it again."
    )
    return len(landed)


def _published_rows(day: DigestDay, plan: RunPlan) -> list[PublishedRow]:
    """What this digest actually carried, as addresses a later run can skip.

    The digest item knows the item id and the plan knows the key, so the two are
    joined here rather than widening the published payload with anything the
    skip read does not open.

    That join is also the filter, and it is load-bearing: `ledger.append_published`
    files every row it is handed, so nothing downstream would collapse a
    repeat. A day carries yesterday's items forward, and re-recording them would
    move their published date every morning. They do not survive the join
    because `rank.plan_vertical` has already dropped every address
    `load_published` returned, and an item id comes from its address - so a
    carried item's id is absent from this run's plan and it is skipped. The
    filter reads as "everything the day holds" and behaves as "what this run
    added", and the two only agree while those upstream facts hold.
    """
    addresses = {item.item_id: item for item in plan.items}
    rows: list[PublishedRow] = []
    for item in day.items:
        planned = addresses.get(item.item_id)
        if planned is None:
            continue
        rows.append(
            PublishedRow(
                version=PublishedRow.schema_version(),
                url_key=planned.url_key,
                published_on=day.date,
                item_id=item.item_id,
            )
        )
    return rows
