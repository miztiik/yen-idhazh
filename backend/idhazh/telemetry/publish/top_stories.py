"""File the selected Top stories and per-run selection metrics of an assembled digest."""

from __future__ import annotations

from datetime import date as calendar_date
from datetime import timedelta
from pathlib import Path
from typing import Final

from idhazh import completed_writes, ledger
from idhazh.contracts.base import canonical_json, derive_text_digest
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.placement import PlacementConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.top_stories_selection import TopStoriesSelectionResult
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.ledger.persist import rows_for_model

_LEDGER: Final = LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
_RUN_LEDGER: Final = LedgerName.TOP_STORIES_SELECTION_RUNS

#: Algorithm slug recorded on `SelectionRunRow` when `assemble.top_stories_api.enabled` is false.
LEGACY_TOP_STORIES_ALGORITHM: Final = "legacy-leading-stories"

_UI_SELECTION_KNOBS: Final[frozenset[str]] = frozenset(
    {
        "leading_stories",
        "leading_per_desk",
        "leading_min",
        "lead_cluster_floor",
        "lead_shared_subject_weight",
        "lead_max_yesterday",
        "lead_rank_weight",
        "lead_multi_outlet_floor",
        "lead_multi_outlet_weight",
        "lead_multi_outlet_cap",
        "lead_cluster_min_summary_words",
    }
)

_PLACEMENT_SELECTION_KNOBS: Final[frozenset[str]] = frozenset(
    {
        "freshness_offset_hours",
        "freshness_scale_hours",
        "freshness_decay_at_scale",
    }
)


def selection_config_digest(ui: UiConfig, placement: PlacementConfig) -> str:
    """Hash the committed lead and freshness knobs that govern Top stories selection."""
    return derive_text_digest(
        canonical_json(
            {
                **ui.model_dump(mode="json", include=set(_UI_SELECTION_KNOBS)),
                **placement.model_dump(mode="json", include=set(_PLACEMENT_SELECTION_KNOBS)),
            }
        )
    )


def record(
    state: Path,
    day: DigestDay,
    digest_json: str,
    *,
    selection: TopStoriesSelectionResult | None,
    ui: UiConfig,
    placement: PlacementConfig,
    identity: WriterIdentity,
    reuse_draft: bool = False,
) -> Path | None:
    """Persist one row per selected lead bound to this digest candidate; skip 0-lead runs."""
    if selection is None or not selection.leads:
        return None
    if selection.date != day.date:
        raise ValueError(
            f"{_LEDGER.value} selection date {selection.date!r} does not match digest {day.date!r}"
        )

    status = LedgerReadStatus()
    packed = ledger.load_stored_days(
        state, _LEDGER, [day.date], model=SelectedTopStoryRow, read_status=status, packed_only=True
    )
    if not status.complete:
        raise ValueError(f"{_LEDGER.value} {day.date}: previous compact evidence is incomplete")
    raw = [
        (
            held,
            ledger.load_registered_stored(
                [held.path], ledger=_LEDGER, model=SelectedTopStoryRow
            ),
        )
        for held in ledger.read_registered_day_files(state, _LEDGER, day.date)
    ]
    settled = rows_for_model(
        ledger.settle_rows([packed, *(entries for _, entries in raw)], ledger.door_key(_LEDGER)),
        model=SelectedTopStoryRow,
    )
    previous = sorted(
        (existing for existing in settled if existing.run_id == identity.run_id),
        key=lambda existing: existing.position,
    )

    digest_sha256 = derive_text_digest(digest_json)
    digest_revision = day.runs[-1].n
    leads_selected = len(selection.leads)
    config_sha256 = selection_config_digest(ui, placement)
    legacy_members = {item.item_id for item in day.items if not item.has_content_labels}
    rows = [
        SelectedTopStoryRow(
            version=SelectedTopStoryRow.schema_version(),
            date=day.date,
            run_id=identity.run_id,
            digest_revision=digest_revision,
            digest_sha256=digest_sha256,
            assembly_git_sha=identity.git_sha,
            algorithm=selection.algorithm,
            algorithm_version=selection.algorithm_version,
            selection_config_sha256=config_sha256,
            position=lead.position,
            leads_selected=leads_selected,
            item_id=lead.item_id,
            desk=lead.section_id if lead.item_id in legacy_members else None,
            source_id=lead.source_id,
            cluster_anchor_item_id=lead.cluster_anchor_item_id,
            score=lead.score,
            rank_score=lead.rank_score,
            shared_subject_term=lead.shared_subject_term,
            multi_outlet_term=lead.multi_outlet_term,
            also_covered_by=lead.also_covered_by,
            faithful_outlets_today=lead.faithful_outlets_today,
            freshness=lead.freshness,
            reason_kind=lead.reason_kind,
            from_yesterday=lead.from_yesterday,
            from_desk_fallback=lead.from_desk_fallback,
            rank_term=lead.rank_term,
            age_hours=lead.age_hours,
            primary_subject_id=lead.primary_subject_id,
        )
        for lead in selection.leads
    ]

    comparable = {"assembly_git_sha", "version"}
    if previous and [item.model_dump(exclude=comparable) for item in previous] == [
        item.model_dump(exclude=comparable) for item in rows
    ]:
        # A local rerun may still hold its own draft. Re-attach that receipt, not a rival's.
        if reuse_draft:
            for held, entries in reversed(raw):
                if held.envelope.identity == identity and sorted(
                    rows_for_model(entries, model=SelectedTopStoryRow),
                    key=lambda item: item.position,
                ) == previous:
                    completed_writes.record(held.path, held.path.read_bytes())
                    return held.path
        return None

    paths = ledger.persist(state, rows, ledger=_LEDGER, covers=day.date, identity=identity)
    return paths[0] if paths else None


def _is_legacy_desk_fallback(reason: str) -> bool:
    return reason.startswith("The lead story on our ") and reason.endswith(" desk.")


def _legacy_real_reason_count(day: DigestDay) -> int:
    return sum(1 for lead in day.leads if not _is_legacy_desk_fallback(lead.reason))


def _legacy_from_yesterday_count(day: DigestDay) -> int:
    yesterday = (calendar_date.fromisoformat(day.date) - timedelta(days=1)).isoformat()
    by_id = {item.item_id: item for item in day.items}
    return sum(
        1
        for lead in day.leads
        if (item := by_id.get(lead.item_id)) is not None
        and (item.published_at or "").startswith(yesterday)
    )


def record_selection_run(
    state: Path,
    day: DigestDay,
    digest_json: str,
    *,
    selection: TopStoriesSelectionResult | None,
    ui: UiConfig,
    placement: PlacementConfig,
    identity: WriterIdentity,
    reuse_draft: bool = False,
) -> Path | None:
    """Persist one per-run Top stories summary row bound to this digest candidate."""
    if selection is None and any(item.has_content_labels for item in day.items):
        return None
    if selection is not None:
        if selection.date != day.date:
            raise ValueError(
                f"{_RUN_LEDGER.value} selection date {selection.date!r} does not match "
                f"digest {day.date!r}"
            )
        if selection.stats.selected_count != len(day.leads):
            raise ValueError(
                f"{_RUN_LEDGER.value} stats.selected_count ({selection.stats.selected_count}) "
                f"does not match digest leads ({len(day.leads)})"
            )
        if selection.stats.items_in != len(day.items):
            raise ValueError(
                f"{_RUN_LEDGER.value} stats.items_in ({selection.stats.items_in}) "
                f"does not match digest items ({len(day.items)})"
            )

    status = LedgerReadStatus()
    packed = ledger.load_stored_days(
        state, _RUN_LEDGER, [day.date], model=SelectionRunRow, read_status=status, packed_only=True
    )
    if not status.complete:
        raise ValueError(f"{_RUN_LEDGER.value} {day.date}: previous compact evidence is incomplete")
    raw = [
        (
            held,
            ledger.load_registered_stored(
                [held.path], ledger=_RUN_LEDGER, model=SelectionRunRow
            ),
        )
        for held in ledger.read_registered_day_files(state, _RUN_LEDGER, day.date)
    ]
    settled = rows_for_model(
        ledger.settle_rows(
            [packed, *(entries for _, entries in raw)], ledger.door_key(_RUN_LEDGER)
        ),
        model=SelectionRunRow,
    )
    previous = next((existing for existing in settled if existing.run_id == identity.run_id), None)

    digest_sha256 = derive_text_digest(digest_json)
    digest_revision = day.runs[-1].n
    config_sha256 = selection_config_digest(ui, placement)

    if selection is not None:
        stats = selection.stats
        row = SelectionRunRow(
            version=SelectionRunRow.schema_version(),
            date=day.date,
            run_id=identity.run_id,
            digest_revision=digest_revision,
            digest_sha256=digest_sha256,
            assembly_git_sha=identity.git_sha,
            selection_mode="api",
            algorithm=selection.algorithm,
            algorithm_version=selection.algorithm_version,
            selection_config_sha256=config_sha256,
            items_in=stats.items_in,
            selected_count=stats.selected_count,
            real_reason_count=stats.real_reason_count,
            from_yesterday_count=stats.from_yesterday_count,
            under_leading_min=stats.under_leading_min,
            eligible_items=stats.eligible_items,
            candidate_count=stats.candidate_count,
            yesterday_overflow_count=stats.yesterday_overflow_count,
            eligible_multi_outlet_clusters=stats.eligible_multi_outlet_clusters,
            selected_multi_outlet_clusters=stats.selected_multi_outlet_clusters,
            omitted_band_low=stats.omitted_band_low,
            omitted_truncated=stats.omitted_truncated,
            omitted_clock_not_feed=stats.omitted_clock_not_feed,
            omitted_folded_into_cluster=stats.omitted_folded_into_cluster,
            omitted_degenerate_text=stats.omitted_degenerate_text,
            omitted_boilerplate_cluster=stats.omitted_boilerplate_cluster,
            omitted_no_reason=stats.omitted_no_reason,
            omitted_desk_full=stats.omitted_desk_full,
            omitted_source_cap=stats.omitted_source_cap,
            omitted_cluster_cap=stats.omitted_cluster_cap,
            omitted_subject_cap=stats.omitted_subject_cap,
            omitted_block_full=stats.omitted_block_full,
            cutoff_score=stats.cutoff_score,
            best_uncapped_omitted_score=stats.best_uncapped_omitted_score,
            capped_above_cutoff_count=stats.capped_above_cutoff_count,
            best_capped_score=stats.best_capped_score,
        )
    else:
        row = SelectionRunRow(
            version=SelectionRunRow.schema_version(),
            date=day.date,
            run_id=identity.run_id,
            digest_revision=digest_revision,
            digest_sha256=digest_sha256,
            assembly_git_sha=identity.git_sha,
            selection_mode="fallback-legacy",
            algorithm=LEGACY_TOP_STORIES_ALGORITHM,
            algorithm_version=SelectionRunRow.schema_version(),
            selection_config_sha256=config_sha256,
            items_in=len(day.items),
            selected_count=len(day.leads),
            real_reason_count=_legacy_real_reason_count(day),
            from_yesterday_count=_legacy_from_yesterday_count(day),
            under_leading_min=len(day.leads) == 0,
        )

    comparable = {"assembly_git_sha", "version"}
    if previous is not None and previous.model_dump(exclude=comparable) == row.model_dump(
        exclude=comparable
    ):
        if reuse_draft:
            for held, entries in reversed(raw):
                if (
                    held.envelope.identity == identity
                    and rows_for_model(entries, model=SelectionRunRow) == [previous]
                ):
                    completed_writes.record(held.path, held.path.read_bytes())
                    return held.path
        return None

    paths = ledger.persist(state, [row], ledger=_RUN_LEDGER, covers=day.date, identity=identity)
    return paths[0] if paths else None
