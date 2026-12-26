"""How Python operator tools read evaluation measurements.

The TypeScript publisher files admitted rows through the native ledger writer.
A work shard and the assemble job may file one measurement for the same day; a
read of named days keeps one row per `OBSERVATION_KEY` each day, and a
whole-ledger read keeps one across every day. `records` is that whole-ledger
read, for operator passes.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from pathlib import Path

from idhazh import native_ledger
from idhazh.contracts.eval_row import OBSERVATION_KEY, EvalRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.csv_file import read_header as _read_header


def records(state_dir: Path) -> Iterator[dict[str, str]]:
    """Every row the eval ledger holds now, oldest day first, as a CSV line spells it.

    The whole ledger, read through the native door and settled once.
    Unbounded on purpose and declared: every caller
    is an operator's pass that has to see every measurement
    (`docs/concepts/growing-reads.md`).
    """
    for row in native_ledger.load_ledger_rows(
        state_dir, LedgerName.SUMMARY_QUALITY_EVALS, model=EvalRow
    ):
        yield row.csv_row()


def columns() -> tuple[str, ...]:
    """One definition, so a writer and a reader cannot disagree about the shape."""
    return EvalRow.csv_columns()


def read_header(path: Path) -> tuple[str, ...]:
    return _read_header(path)


def observation(payload: Mapping[str, object]) -> tuple[str, ...]:
    """The identity of one measurement, read from a row or from a CSV record."""
    return tuple(str(payload[name]) for name in OBSERVATION_KEY)
