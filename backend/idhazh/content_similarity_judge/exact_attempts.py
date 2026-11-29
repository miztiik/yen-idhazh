"""Which typed ledger rows still belong to these named Council attempts?"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from pathlib import Path

from idhazh import ledger
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.similarity.thresholds_in_force import council_run_order

type AttemptKey = tuple[str, str, int]


@dataclass(frozen=True, slots=True)
class AttemptRows[C: StorySimilarityPairVerdict | StorySimilarityThresholdHistoryRow]:
    rows: tuple[C, ...]
    written_at_ms: int | None = None


def stored_attempt(held: ledger.LedgerStoredRow) -> AttemptKey:
    return held.day, held.identity.run_id, held.identity.attempt


def invocation_order(key: AttemptKey) -> tuple[tuple[str, int], int]:
    return council_run_order(key[1]), key[2]


def read_attempts[C: StorySimilarityPairVerdict | StorySimilarityThresholdHistoryRow](
    state_dir: Path, which: LedgerName, attempts: Collection[AttemptKey], *, model: type[C],
) -> dict[AttemptKey, AttemptRows[C]]:
    """Prefer exact raw writes; fall back only to the same identity in compact storage.

    The caller bounds the dates. A same-attempt rewrite replaces the earlier batch
    rather than adding to it. Missing attempts are not inferred from other rows.
    """
    wanted = set(attempts)
    loaded: dict[AttemptKey, AttemptRows[C]] = {}
    for day in sorted({key[0] for key in wanted}):
        raw: dict[AttemptKey, list[ledger.RawFile]] = {}
        for held in ledger.read_day_files(state_dir, which, day):
            identity = held.envelope.identity
            key = (day, identity.run_id, identity.attempt)
            if key in wanted:
                raw.setdefault(key, []).append(held)
        for key, files in raw.items():
            batches = [ledger.load_stored([held.path], model=model) for held in files]
            for batch in batches:
                if any(
                    stored_attempt(entry) != key or entry.identity.ledger != which
                    for entry in batch
                ):
                    raise ValueError(f"{which.value} row identity differs from attempt: {key}")
            settled = ledger.settle_rows(batches, ledger.door_key(which))
            loaded[key] = AttemptRows(
                tuple(entry.row for entry in settled), files[-1].envelope.written_at_ms,
            )
    remaining = wanted - loaded.keys()
    if not remaining:
        return loaded
    status = LedgerReadStatus()
    packed: dict[AttemptKey, list[C]] = {}
    for entry in ledger.load_stored_days(
        state_dir, which, {key[0] for key in remaining}, model=model, packed_only=True,
        read_status=status,
    ):
        key = stored_attempt(entry)
        if key in remaining and isinstance(entry.row, model):
            packed.setdefault(key, []).append(entry.row)
    if not status.complete:
        raise ValueError(f"{which.value} has unreadable or lost required partitions")
    loaded.update({key: AttemptRows(tuple(rows)) for key, rows in packed.items()})
    return loaded
