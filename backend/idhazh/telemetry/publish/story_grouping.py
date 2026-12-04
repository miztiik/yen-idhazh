"""File the grouping outcome of the exact digest this assembly produced."""

from __future__ import annotations

from collections import Counter
from pathlib import Path, PurePosixPath
from typing import Final

from idhazh import completed_writes, ledger
from idhazh.contracts.base import canonical_json, derive_text_digest
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.placement import AssembleConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_grouping_row import StoryGroupingRow, TitleVectorStatus
from idhazh.embed import (
    EMBEDDER_ID,
    ENCODER_DIRECTORY,
    MODEL_RELDIR,
    ONNX_RELPATH,
    TOKENIZER_RELPATH,
)
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.ledger.persist import rows_for_model

_LEDGER: Final = LedgerName.STORY_GROUPING
# Changes when the grouping algorithm changes, not when a row schema or knob changes.
_ALGORITHM_VERSION: Final = "2026-12-03"


def _setup_digest(grouping: AssembleConfig, encoder: AssistConfig) -> str:
    assets = [
        PurePosixPath(path).relative_to(MODEL_RELDIR).as_posix()
        for path in (ONNX_RELPATH, TOKENIZER_RELPATH)
    ]
    return derive_text_digest(canonical_json({
        **grouping.model_dump(
            mode="json",
            include={"same_story", "group_identical_titles", "same_story_window_hours"},
        ),
        "encoder": {
            "id": EMBEDDER_ID,
            "directory": ENCODER_DIRECTORY,
            "assets": {asset: encoder.model_digests.get(asset) for asset in assets},
            "max_tokens": encoder.max_tokens,
            "min_readable_letter_share": encoder.min_readable_letter_share,
        },
    }))


def record(
    state: Path,
    day: DigestDay,
    digest_json: str,
    *,
    grouping: AssembleConfig,
    encoder: AssistConfig,
    title_vector_status: TitleVectorStatus,
    identity: WriterIdentity,
    reuse_draft: bool = False,
) -> Path | None:
    """Keep one day's accepted sequence; raw observations may arrive after packing."""
    status = LedgerReadStatus()
    packed = ledger.load_stored_days(
        state, _LEDGER, [day.date], model=StoryGroupingRow, read_status=status, packed_only=True
    )
    if not status.complete:
        raise ValueError(f"{_LEDGER.value} {day.date}: previous compact evidence is incomplete")
    raw = [
        (held, ledger.load_registered_stored([held.path], ledger=_LEDGER, model=StoryGroupingRow))
        for held in ledger.read_registered_day_files(state, _LEDGER, day.date)
    ]
    current = rows_for_model(
        ledger.settle_rows([packed, *(rows for _, rows in raw)], ledger.door_key(_LEDGER)),
        model=StoryGroupingRow,
    )
    previous = current[0] if current else None
    folds = Counter(item.same_story_as for item in day.items if item.same_story_as is not None)
    row = StoryGroupingRow(
        version=StoryGroupingRow.schema_version(),
        date=day.date,
        observation_revision=1 if previous is None else previous.observation_revision + 1,
        digest_revision=day.runs[-1].n,
        digest_sha256=derive_text_digest(digest_json),
        assembly_git_sha=identity.git_sha,
        algorithm="guarded-centroid",
        algorithm_version=_ALGORITHM_VERSION,
        grouping_config_sha256=_setup_digest(grouping, encoder),
        title_vector_status=title_vector_status,
        items_published=len(day.items),
        items_grouping_eligible=sum(item.also_covered_by is not None for item in day.items),
        items_folded=sum(folds.values()),
        groups_with_folds=len(folds),
        largest_group_size=max(folds.values()) + 1 if folds else 0,
    )
    comparable = {"observation_revision", "assembly_git_sha", "version"}
    if previous is not None and row.model_dump(exclude=comparable) == previous.model_dump(
        exclude=comparable
    ):
        # A local rerun may still hold its own draft. Re-attach that receipt, not a rival's.
        if reuse_draft:
            for held, rows in reversed(raw):
                if held.envelope.identity == identity and any(
                    entry.row == previous for entry in rows
                ):
                    completed_writes.record(held.path, held.path.read_bytes())
                    return held.path
        return None
    paths = ledger.persist(state, [row], ledger=_LEDGER, covers=day.date, identity=identity)
    return paths[0] if paths else None
