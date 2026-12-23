"""Which trees do the host-fingerprint parity cases plant?

Temporary: both implementations of the compaction wake these trees, so this file is deleted with
the Python task. Rows are written by the Python ledger door, and a damaged file is a written file
whose cells are changed as a hand edit would leave them.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from datetime import date
from pathlib import Path
from typing import Any, Final

from idhazh import ledger
from idhazh.contracts.file_envelope import Compression, Period
from idhazh.contracts.host_fingerprint import (
    RETIRED_HOST_CLOCK,
    HostFingerprintRow,
    HostHardwareRow,
)
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import json_lines, parquet
from idhazh.ledger.arrow_schema import Column, ColumnType
from idhazh.ledger.persist import file_columns

from ._closed_by_hand import close_by_hand
from .test_compaction_day_typescript_parity import Wake
from .test_host_compaction import DAY, NEXT_MONTH, PACKER, _archived, _new, _retained_model

LATER_DAY: Final = "2026-11-27"
#: The planting wakes that pack November 2026, then close it, December and January 2027.
MONTH_WAKES: Final = (date(2026, 11, 28), date(2026, 12, 15), date(2027, 1, 20))
YEAR_WAKES: Final = (*MONTH_WAKES, date(2027, 2, 20), date(2027, 3, 20))


def _state(root: Path) -> Path:
    return root / ledger.STATE_DIRNAME


def _render(
    path: Path, columns: Sequence[Column], rows: list[dict[str, Any]], metadata: dict[bytes, bytes]
) -> None:
    """Write the rows back under the metadata given, with a digest of these rows."""
    digest = hashlib.sha256(json_lines.rows_bytes(rows)).hexdigest().encode("ascii")
    path.write_bytes(parquet.render(
        columns, rows, envelope={**metadata, b"content_sha256": digest}, compression=Compression.NONE,
    ))


def _add_unknown_column(path: Path) -> None:
    metadata, rows = parquet.read(path.read_bytes())
    columns = (*file_columns(HostHardwareRow), Column("unknown_cell", ColumnType.STRING, True))
    _render(path, columns, [{**row, "unknown_cell": None} for row in rows], dict(metadata))


def _retired_clock_reading(state: Path) -> Path:
    """A retained reading as the 2026-10-26 layout stored it, with the clock cell since retired."""
    path = _retained_model(state)
    metadata, (cells,) = parquet.read(path.read_bytes())
    columns = (*file_columns(HostFingerprintRow), Column(RETIRED_HOST_CLOCK, ColumnType.INT64, True))
    stamped = {**metadata, b"schema_version": b"2026-10-26"}
    _render(path, columns, [{**cells, RETIRED_HOST_CLOCK: 33}], stamped)
    return path


def a_raw_file_nobody_can_read(root: Path, wake: Wake) -> list[Path]:
    broken = _new(_state(root), DAY)
    broken.write_bytes(b"not a ledger file\n")
    return [broken, _new(_state(root), LATER_DAY)]


def _days_for_a_year(state: Path) -> list[Path]:
    return [
        _new(state, DAY),
        _new(state, DAY, pipeline="alternate", job=None),
        _new(state, DAY, task="inspect", job="work"),
        _new(state, NEXT_MONTH),
    ]


def hardware_days_for_a_year(root: Path, wake: Wake) -> list[Path]:
    files = _days_for_a_year(_state(root))
    for woken in YEAR_WAKES:
        wake(on=woken)
    return files


def mixed_days_for_a_year(root: Path, wake: Wake) -> list[Path]:
    state = _state(root)
    files = [*_days_for_a_year(state), _retained_model(state), _archived(state)]
    for woken in YEAR_WAKES:
        wake(on=woken)
    return files


def an_unknown_column_in_a_raw_file(root: Path, wake: Wake) -> list[Path]:
    path = _new(_state(root), DAY)
    _add_unknown_column(path)
    return [path]


def an_unknown_column_in_a_day_file(root: Path, wake: Wake) -> list[Path]:
    """November waits to close over a day file that gained a column after it was packed."""
    state = _state(root)
    _new(state, DAY)
    for woken in MONTH_WAKES[:2]:
        wake(on=woken)
    path = ledger.compact_path(state, LedgerName.HOST_FINGERPRINT, Period.DAILY, DAY)
    _add_unknown_column(path)
    return [path]


def an_unknown_column_in_a_month_file(root: Path, wake: Wake) -> list[Path]:
    """2026 waits to close over a month file that gained a column after it was packed."""
    state = _state(root)
    _new(state, DAY)
    for woken in YEAR_WAKES:
        wake(on=woken)
    month = DAY[:7]
    path = ledger.compact_path(state, LedgerName.HOST_FINGERPRINT, Period.MONTHLY, month)
    _add_unknown_column(path)
    return [path]


def _late_reading_in_a_closed_month(root: Path, wake: Wake, *, task: str) -> list[Path]:
    """November closed by hand over one kept model reading, then a capture of its day."""
    old = _retained_model(_state(root / "scratch"), generic=True)
    packed = close_by_hand(
        root, LedgerName.HOST_FINGERPRINT, DAY[:7], [old], identity=PACKER,
        quiet=("2026-12-01", "2026-12-18"),
    )
    return [_new(_state(root), DAY, task=task, attempt=2), packed]


def a_late_capture_over_a_kept_reading(root: Path, wake: Wake) -> list[Path]:
    """The same task ran again, so its late capture would supersede the model reading in the month."""
    return _late_reading_in_a_closed_month(root, wake, task="work")


def a_late_capture_beside_a_kept_reading(root: Path, wake: Wake) -> list[Path]:
    return _late_reading_in_a_closed_month(root, wake, task="inspect")


def a_retired_clock_cell(root: Path, wake: Wake) -> list[Path]:
    return [_retired_clock_reading(_state(root))]


def a_retired_clock_cell_changed_after_writing(root: Path, wake: Wake) -> list[Path]:
    path = _retired_clock_reading(_state(root))
    metadata, (cells,) = parquet.read(path.read_bytes())
    columns = (*file_columns(HostFingerprintRow), Column(RETIRED_HOST_CLOCK, ColumnType.INT64, True))
    path.write_bytes(parquet.render(
        columns, [{**cells, RETIRED_HOST_CLOCK: 34}], envelope=metadata, compression=Compression.NONE,
    ))
    return [path]


def a_capture_filed_under_another_day(root: Path, wake: Wake) -> list[Path]:
    path = _new(_state(root), DAY)
    metadata, rows = parquet.read(path.read_bytes())
    moved = [{**row, "date": "2026-11-25"} for row in rows]
    _render(path, file_columns(HostHardwareRow), moved, dict(metadata))
    return [path]
