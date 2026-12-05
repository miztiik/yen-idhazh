"""File the selected Top stories of the exact digest this assembly produced."""

from __future__ import annotations

from pathlib import Path
from typing import Final

from idhazh import completed_writes, ledger
from idhazh.ask_top_stories import TopStoriesSelectionResult
from idhazh.contracts.base import canonical_json, derive_text_digest
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.placement import PlacementConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.ledger.persist import rows_for_model

_LEDGER: Final = LedgerName.TOP_STORIES_SELECTED_TOP_STORIES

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
            desk=lead.desk,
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
