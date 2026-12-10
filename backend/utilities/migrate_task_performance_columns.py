"""Replace one named Task Performance day with verified native serving columns."""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

from idhazh import atomic_write, ledger
from idhazh.contracts.file_envelope import Format, Period, Tier
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.task_performance import TASK_PERFORMANCE_VERSION, TaskPerformanceRow
from idhazh.ledger import json_lines, paths, raw_files
from idhazh.ledger.persist import StoredRow, _opened, load_stored
from idhazh.ledger.stored_output import check_compact_period

_TASK = LedgerName.TASK_PERFORMANCE


def _verified_rows(path: Path) -> list[StoredRow[TaskPerformanceRow]]:
    envelope, cells, _ = _opened(path)
    if hashlib.sha256(json_lines.rows_bytes(cells)).hexdigest() != envelope.content_sha256:
        raise ValueError(f"{path.name}: task measurements differ from their recorded digest")
    return load_stored([path], model=TaskPerformanceRow)


def migrate_raw_day(state: Path, day: str, *, scratch: Path) -> int:
    """Do not change bytes under an existing raw file identifier."""
    originals = raw_files.read_registered_day_files(state, _TASK, day)
    seen: set[tuple[UUID, int]] = set()
    for held in originals:
        unit = held.envelope.unit_id, held.envelope.identity.attempt
        if unit in seen:
            raise ValueError(f"{day}: multiple raw receipts name the same task attempt")
        seen.add(unit)

    replacements: list[tuple[Path, Path, bytes]] = []
    for held in originals:
        footer = held.envelope
        if footer.row_schema_version == TASK_PERFORMANCE_VERSION:
            continue
        original = _verified_rows(held.path)
        if (
            len(original) != 1 or original[0].day != day
            or original[0].identity.unit_id != str(footer.unit_id)
            or original[0].identity.attempt != footer.identity.attempt
        ):
            raise ValueError(f"{held.path.name}: raw task receipt differs from its envelope")
        row = TaskPerformanceRow.model_validate(
            original[0].row.model_dump(mode="json") | {"version": TASK_PERFORMANCE_VERSION}
        )
        fmt = Format(held.path.suffix[1:])
        replacement, = ledger.persist(
            scratch, [row], ledger=_TASK, covers=day, identity=footer.identity, fmt=fmt,
        )
        target = state / replacement.relative_to(scratch)
        if target.exists() or _verified_rows(replacement) != [StoredRow(original[0].identity, row)]:
            raise ValueError(f"{held.path.name}: replacement differs from original task evidence")
        replacements.append((held.path, target, replacement.read_bytes()))

    for _, target, data in replacements:
        atomic_write.write_atomic_bytes(target, data)
    for old, _, _ in replacements:
        old.unlink()
    return len(replacements)


def migrate_compact_day(state: Path, day: str, *, scratch: Path) -> int:
    """Keep the indexed period, its row order and coverage; replace only its physical shape."""
    index_path = paths.compact_index_path(state, _TASK, Period.DAILY)
    if not check_compact_period(state, _TASK, Period.DAILY, day):
        return 0
    index = CompactIndex.read(index_path)
    entry = next((entry for entry in index.entries if entry.covers == day), None)
    if entry is None:
        return 0
    original = ledger.compact_file(state, _TASK, Period.DAILY, day)
    if original is None:
        raise ValueError(f"{day}: Task Performance index names a missing file")
    footer = ledger.read_registered_envelope(original, ledger=_TASK)
    if footer.row_schema_version == TASK_PERFORMANCE_VERSION:
        return 0
    if (
        entry.file_sha256 is not None
        and hashlib.sha256(original.read_bytes()).hexdigest() != entry.file_sha256
    ):
        raise ValueError(f"{day}: original Task Performance file differs from its index digest")
    rows = _verified_rows(original)
    if footer.tier is not Tier.COMPACT or footer.period is not Period.DAILY:
        raise ValueError(f"{day}: Task Performance file is not a daily pack")
    built = ledger.render_period(
        state, rows, model=TaskPerformanceRow, ledger=_TASK, period=Period.DAILY, covers=day,
        identity=footer.identity, built_from=1, fmt=Format(original.suffix[1:]),
    )
    checked = scratch / original.name
    atomic_write.write_atomic_bytes(checked, built.data)
    if built.path != original or _verified_rows(checked) != rows:
        raise ValueError(f"{day}: repack did not preserve the Task Performance rows")
    replacement = entry.model_copy(update={
        "bytes": len(built.data), "file_sha256": hashlib.sha256(built.data).hexdigest(),
    })
    updated = index.model_copy(update={
        "entries": [replacement if row.covers == day else row for row in index.entries],
    })
    atomic_write.write_atomic_bytes(original, built.data)
    atomic_write.write_atomic_bytes(index_path, updated.to_json().encode("utf-8"))
    check_compact_period(state, _TASK, Period.DAILY, day)
    return 1


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, default=Path("state"))
    parser.add_argument("tier", choices=("raw", "compact"))
    parser.add_argument("day")
    args = parser.parse_args()
    operation = migrate_raw_day if args.tier == "raw" else migrate_compact_day
    with TemporaryDirectory(prefix="task-performance-columns-") as scratch:
        changed = operation(args.state, args.day, scratch=Path(scratch))
    print(f"{args.tier} {args.day}: migrated {changed} Task Performance files")


if __name__ == "__main__":
    main()
