"""How does a parity case close one month by hand, so a later wake can re-open it?

Temporary: deleted with the Python compaction. A month closes only after no scheduled wake can see
a file landing in it, so no planting wake leaves one the next wake re-opens: the month file and its
indexes are written here as the Python compaction writes them.
"""

from __future__ import annotations

from pathlib import Path

from idhazh import ledger
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName

from .test_compaction import quiet_days


def close_by_hand(
    root: Path,
    which: LedgerName,
    month: str,
    packed_from: list[Path],
    *,
    identity: WriterIdentity,
    quiet: tuple[str, str],
) -> Path:
    """The month file packed from these raw files, its indexes, and the days quiet since."""
    state = root / ledger.STATE_DIRNAME
    model = ledger.door_contract(which)
    rows = ledger.load_registered_stored(packed_from, ledger=which, model=model)
    path = ledger.persist_period(
        state, rows, model=model, ledger=which, period=Period.MONTHLY, covers=month,
        identity=identity, built_from=len(packed_from),
    )
    indexes = {
        Period.MONTHLY: [CompactEntry(covers=month, rows=len(rows), bytes=path.stat().st_size)],
        Period.DAILY: quiet_days(*quiet),
        Period.YEARLY: [],
    }
    for period, entries in indexes.items():
        index = ledger.compact_index_path(state, which, period)
        index.parent.mkdir(parents=True, exist_ok=True)
        held = CompactIndex.from_period_entries(ledger=which, period=period, entries=entries)
        index.write_bytes(held.to_json().encode("ascii"))
    return path
