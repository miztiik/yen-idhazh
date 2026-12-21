"""The one door a contract payload takes to disk under `state/raw/` or `state/compact/`, and back.

A producer hands the door its rows, the ledger, the period and its writer
identity. The door mints the two identifiers, builds the path, assembles the
envelope, renders the file and writes it whole. A producer never builds a path,
never invents a filename and never assembles an envelope, which is what makes
the next ledger's migration a change of call site rather than a change of
design. `identity.producer` is the one field a call site must get right: it is
what keeps two producers of one ledger apart inside `unit_id`.

**One write a tier.** `persist` files new rows under `state/raw/` and stamps
each with the writer's identity. `persist_period` files one compact period
under `state/compact/` from rows that already carry the identity their raw file
gave them, and keeps it: a compact file says which writer first filed each row,
never that the compaction did, so a re-run's second attempt can still replace
its first after the day was compacted. `render_period` builds that same file and
writes nothing, for a pass that only reports. `render_grouped_period` builds one
from groups of rows held one group at a time, each group its own row group, for
a period too big to hold whole - a year, built one month at a time.
`render_renamed` builds a file that already exists again under another ledger's
name and changes nothing else, for a ledger whose name moves.

Two formats behind one door: parquet, and JSON lines a person can read in a
pull request. `ledger/parquet.py` is the only module that imports the engine, and
it is imported inside the functions that need it, so importing the ledger never
loads pyarrow. The write is `atomic_write.write_atomic_bytes` and nothing else,
so a half-written file is never visible under its own name.

`load` is the inverse of `persist` and nothing else, and `load_stored` is the
same read with each row's identity cells kept beside it. Neither removes
duplicates: a union over several attempts at one work unit keeps the highest
`attempt` per `unit_id`, and that settlement is a reader's job, not the door's.

Every instant here is UTC (CLAUDE.md section 2).
"""

from __future__ import annotations

import hashlib
import threading
import uuid
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from typing import Any, Final, Literal, cast, overload

from pydantic import ValidationError

from idhazh import atomic_write, completed_writes, config
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.base import Contract, LedgerContract, PeriodStamp
from idhazh.contracts.file_envelope import (
    Compression,
    FileEnvelope,
    Format,
    Period,
    RowIdentity,
    Tier,
    WriterIdentity,
    covers_fits,
    envelope_from_metadata,
)
from idhazh.contracts.host_fingerprint import (
    HOST_FINGERPRINT_READ_VERSIONS,
    HostFingerprintRow,
    HostHardwareRow,
)
from idhazh.contracts.knobs.ledger import LedgerConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards, RunShardsProvenance
from idhazh.contracts.story_clusters_row import STORY_CLUSTERS_READ_VERSIONS, StoryClustersRow
from idhazh.contracts.task_performance import (
    LEGACY_SERVING_COLUMNS,
    MACHINE_RAM_TASK_PERFORMANCE_VERSION,
    NATIVE_SERVING_TASK_PERFORMANCE_VERSION,
    TASK_PERFORMANCE_VERSION,
    TASK_PROCESS_COLUMNS,
    TaskPerformanceRow,
)
from idhazh.ledger import arrow_schema, filenames, host_storage, json_lines, lifecycle, paths
from idhazh.ledger.arrow_schema import Column
from idhazh.ledger.judge_contract import (
    JudgeLedgerDeclaration,
    describe_ledger,
)
from idhazh.ledger.keys import DATE_CELL, DoorContract
from idhazh.ledger.paths import compact_path, raw_path

#: The committed config file the `ledger` block is read from.
_APP_CONFIG_FILENAME: Final = "idhazh.json"

#: What every parquet file opens with. How the door tells the two containers
#: apart without trusting a suffix: a format literal, fixed by the parquet spec.
_PARQUET_MAGIC: Final = b"PAR1"

#: The envelope keys that are also a column on every row, declared once by
#: `RowIdentity`: a union keeps the highest `attempt` per `unit_id`, and a bad
#: run is traced by filtering on `run_id`. A contract field of the same name is
#: the column instead, so a row's own value is never overwritten; the envelope
#: still carries the writer's.
_IDENTITY_COLUMNS: Final[tuple[Column, ...]] = arrow_schema.columns_of(RowIdentity)
_COUNT_PROVENANCE_COLUMNS: Final[tuple[Column, ...]] = arrow_schema.columns_of(RunShardsProvenance)

#: The identity cells a row's own contract may not contradict, because the
#: union ranks and groups on them: a row carrying another try than the writer's
#: would be kept or dropped for a try that never wrote it.
_RANKED_CELLS: Final = ("attempt", "unit_id", "pipeline_name", "task_name")

_CLOCK_LOCK: Final = threading.Lock()
_last_clock_ms: int = -1
_last_issued_ms: int = -1


def _next_written_at_ms() -> int:
    """Return a UTC millisecond instant that strictly advances across rapid in-process writes."""
    global _last_clock_ms, _last_issued_ms
    now_ms = int(datetime.now(UTC).timestamp() * 1000)
    with _CLOCK_LOCK:
        if now_ms < _last_clock_ms:
            _last_clock_ms = now_ms
            _last_issued_ms = now_ms
            return now_ms
        _last_clock_ms = now_ms
        _last_issued_ms = now_ms if now_ms > _last_issued_ms else _last_issued_ms + 1
        return _last_issued_ms


@dataclass(frozen=True, slots=True)
class StoredRow[C: Contract | dict[str, Any]]:
    """One row as a ledger file holds it: the identity cells beside the contract's own."""

    identity: RowIdentity
    row: C
    provenance: RunShardsProvenance | None = None
    original_host_cells: Mapping[str, Any] | None = field(default=None, compare=False, repr=False)

    @property
    def day(self) -> str:
        return self.identity.covers


LedgerStoredRow = StoredRow[Contract | dict[str, Any]]


@dataclass(frozen=True, slots=True)
class PeriodFile:
    """One ledger file, built: where it goes, every byte of it, and its rows."""

    path: Path
    data: bytes
    #: How many rows the file holds.
    rows: int


@dataclass(frozen=True, slots=True)
class FileFooter:
    """What one ledger file says of itself with no row read: its envelope and its row count."""

    envelope: FileEnvelope
    #: How many rows the file holds.
    rows: int


@cache
def _knobs() -> LedgerConfig:
    """The committed `ledger` block: the default format and the two compressions."""
    text = (config.DEFAULT_CONFIG_DIR / _APP_CONFIG_FILENAME).read_text(encoding="utf-8")
    return AppConfig.from_json(text).ledger


def _refuse_a_period_the_tier_cannot_take(
    covers: str, *, tier: Tier, period: Period | None
) -> None:
    """`covers` is a day for a raw or daily file, else the month or year its period covers."""
    if not covers_fits(covers, tier=tier, period=period):
        raise ValueError(
            f"covers {covers!r} is not the shape a {tier.value} "
            f"{period.value + ' ' if period else ''}file covers: a raw or daily file "
            "covers YYYY-MM-DD, a monthly file covers YYYY-MM and a yearly file covers YYYY"
        )


def _one_contract(rows: Sequence[LedgerContract]) -> type[LedgerContract]:
    """The contract every row is, or a refusal: one file holds rows of one shape."""
    model = type(rows[0])
    strays = sorted({type(row).__name__ for row in rows if type(row) is not model})
    if strays:
        raise TypeError(f"one file holds rows of one contract, and {model.__name__} met {strays}")
    return model


def _by_day(
    rows: Sequence[LedgerContract], *, model: type[LedgerContract], covers: str
) -> dict[str, list[LedgerContract]]:
    """Each row under the day it belongs to.

    A row is filed under the day its own `date` cell names, so rows a run left
    behind three days ago land under that day rather than under today, and a
    call holding three days writes three files. A contract with no date cell
    files under `covers`.
    """
    dated = DATE_CELL in model.model_fields
    grouped: dict[str, list[LedgerContract]] = {}
    for row in rows:
        grouped.setdefault(getattr(row, DATE_CELL) if dated else covers, []).append(row)
    return grouped


def _compression(fmt: Format, tier: Tier, knobs: LedgerConfig) -> Compression:
    """What the rows are compressed with: JSON lines are plain text, parquet follows its tier."""
    if fmt is Format.JSON:
        return Compression.NONE
    return knobs.compression_raw if tier is Tier.RAW else knobs.compression_compact


def file_columns(
    model: DoorContract, *, envelope_version: str | None = None
) -> tuple[Column, ...]:
    """The row's columns plus writer cells declared by this envelope version."""
    if isinstance(model, JudgeLedgerDeclaration):
        return model.columns + tuple(
            column for column in model.file_columns[len(model.columns):]
            if envelope_version is None
            or RowIdentity.__column_versions__.get(column.name, "") <= envelope_version
        )
    own = arrow_schema.columns_of(model)
    return own + tuple(
        column
        for column in _IDENTITY_COLUMNS
        if column.name not in model.model_fields
        and (
            envelope_version is None
            or RowIdentity.__column_versions__.get(column.name, "") <= envelope_version
        )
    ) + (_COUNT_PROVENANCE_COLUMNS if model is RunShards else ())


@cache
def _task_layout_columns(stamp: str, envelope_version: str) -> tuple[tuple[Column, ...], ...]:
    columns = file_columns(TaskPerformanceRow, envelope_version=envelope_version)
    before_cgroup = tuple(col for col in columns if col.name != "task_cgroup")
    before_processes = tuple(col for col in before_cgroup if col.name not in TASK_PROCESS_COLUMNS)
    before_work = tuple(
        col for col in before_processes if col.name not in {"work_window", "completed_count"}
    )
    if stamp == NATIVE_SERVING_TASK_PERFORMANCE_VERSION:
        return (tuple(col for col in before_work if col.name != "machine_memory_total_kib"),)
    layouts: list[tuple[Column, ...]] = []
    if stamp == TASK_PERFORMANCE_VERSION:
        layouts.extend((columns, before_cgroup, before_processes))
        old_names = {native: old for old, native in LEGACY_SERVING_COLUMNS.items()}
        layouts.extend(
            tuple(Column(old_names.get(col.name, col.name), col.type, col.nullable) for col in held)
            for held in (before_cgroup, before_processes)
        )
    if stamp == MACHINE_RAM_TASK_PERFORMANCE_VERSION:
        layouts.append(before_work)
    return tuple(layouts)


def task_performance_file_columns(
    envelope: FileEnvelope, names: Sequence[str],
) -> tuple[Column, ...]:
    """Choose one exact published layout before projecting or defaulting cells."""
    for columns in _task_layout_columns(envelope.row_schema_version, envelope.version):
        if len(columns) == len(names) and {col.name for col in columns} == set(names):
            return columns
    return file_columns(TaskPerformanceRow, envelope_version=envelope.version)


def verify_task_performance_layout(envelope: FileEnvelope, schema: Any) -> None:
    layouts = _task_layout_columns(envelope.row_schema_version, envelope.version)
    if not layouts:
        return
    from idhazh.ledger import parquet

    for columns in layouts:
        if len(columns) != len(schema) or {col.name for col in columns} != set(schema.names):
            continue
        if all(schema.field(field.name).equals(field) for field in parquet.schema_of(columns)):
            return
    raise ValueError("task performance has an undeclared raw layout")


def _unit(ledger: LedgerName, covers: str, identity: WriterIdentity) -> uuid.UUID:
    """The work unit one writer's file for one period records."""
    return filenames.unit_id(
        ledger=ledger,
        covers=covers,
        run_id=identity.run_id,
        shard=identity.shard,
        producer=identity.producer,
        job=str(identity.job) if identity.job is not None else None,
        pipeline_name=identity.pipeline_name,
        task_name=identity.task_name,
    )


def _envelope(
    *,
    row_schema_version: str,
    ledger: LedgerName,
    covers: str,
    identity: WriterIdentity,
    tier: Tier,
    period: Period | None,
    built_from: int | None,
    fmt: Format,
    compression: Compression,
    written_at_ms: int,
    content_sha256: str,
) -> tuple[uuid.UUID, dict[bytes, bytes]]:
    """One file's envelope as the bytes it is kept as, beside the `file_id` minted for it.

    The `file_id` comes back because a raw file is named by it and a compact one
    by its period.
    """
    unit = _unit(ledger, covers, identity)
    name = filenames.file_id(unit=unit, attempt=identity.attempt, written_at_ms=written_at_ms)
    writer: Literal["idhazh.ledger.parquet", "idhazh.ledger.json_lines"]
    if fmt is Format.PARQUET:
        from idhazh.ledger import parquet

        writer, engine = "idhazh.ledger.parquet", parquet.engine_version()
    else:
        writer, engine = "idhazh.ledger.json_lines", json_lines.engine_version()
    envelope = FileEnvelope(
        version=FileEnvelope.schema_version(),
        row_schema_version=row_schema_version,
        tier=tier,
        ledger=ledger,
        covers=covers,
        period=period,
        written_at_ms=written_at_ms,
        identity=identity,
        unit_id=unit,
        file_id=name,
        content_sha256=content_sha256,
        writer=writer,
        writer_version=engine,
        compression=compression,
        built_from=built_from,
    ).as_metadata()
    return name, envelope


def _rendered(
    stored: Sequence[Mapping[str, Any]],
    *,
    model: DoorContract,
    ledger: LedgerName,
    covers: str,
    identity: WriterIdentity,
    tier: Tier,
    period: Period | None,
    built_from: int | None,
    fmt: Format,
    compression: Compression,
    written_at_ms: int,
    host_layout: host_storage.HostLayout | None = None,
) -> tuple[uuid.UUID, bytes]:
    """One file's bytes: identifiers minted, envelope assembled, rows rendered.

    Returns the minted `file_id` beside the bytes, because a raw file is named
    by it and a compact one is named by its period.
    """
    digest = hashlib.sha256(json_lines.rows_bytes(stored)).hexdigest()
    name, envelope = _envelope(
        row_schema_version=(
            model.schema_version if isinstance(model, JudgeLedgerDeclaration)
            else model.schema_version()
        ) if host_layout is None else host_layout.stamp,
        ledger=ledger,
        covers=covers,
        identity=identity,
        tier=tier,
        period=period,
        built_from=built_from,
        fmt=fmt,
        compression=compression,
        written_at_ms=written_at_ms,
        content_sha256=digest,
    )
    if fmt is Format.PARQUET:
        from idhazh.ledger import parquet

        columns = (
            file_columns(model) if host_layout is None else host_storage.columns_for(host_layout)
        )
        data = parquet.render(
            columns, stored, envelope=envelope, compression=compression
        )
    else:
        data = json_lines.render(stored, envelope=envelope)
    if host_layout is not None:
        host_storage.verify_packed(data, fmt, host_layout, count=len(stored), content_sha256=digest)
    return name, data


def _refuse_a_row_that_names_another_try(
    stamped: Mapping[str, Any], own: Sequence[Mapping[str, Any]], *, where: str
) -> None:
    """A row's own `attempt` or `unit_id` is its writer's, or none at all.

    A union keeps the highest attempt per unit, so a row naming another try
    would be kept or dropped for a try that never wrote it.
    """
    for cells in own:
        for cell in _RANKED_CELLS:
            if cell in cells and cells[cell] != stamped[cell]:
                raise ValueError(
                    f"{where}: a row names {cell} {cells[cell]!r} and its writer is "
                    f"{stamped[cell]!r}. A row may not name another try than the one "
                    "that files it"
                )


def _refuse_an_identity_no_reader_could_read(
    stored: Sequence[Mapping[str, Any]], *, where: str
) -> None:
    """Every row's identity cells read back as a `RowIdentity`, checked before the write.

    A contract field that shares a name with an identity cell is the column, so
    a row can carry a value there the reader refuses - an empty `job`, say. A
    file written with such a row would be refused whole by `load_stored`, and
    once its source is gone that is lost data, so it is refused here instead.
    """
    for cells in stored:
        try:
            RowIdentity.model_validate(
                {column.name: cells.get(column.name) for column in _IDENTITY_COLUMNS}
            )
        except ValidationError as refusal:
            raise ValueError(
                f"{where}: a row's identity cells would not read back, so nothing is "
                f"written: {refusal}"
            ) from refusal


def persist(
    state_dir: Path,
    rows: Sequence[LedgerContract],
    *,
    ledger: LedgerName,
    covers: PeriodStamp,
    identity: WriterIdentity | None = None,
    fmt: Format | None = None,
    registry: paths.DoorRegistry | None = None,
) -> list[Path]:
    """File these new rows under `state/raw/` and return where they went, one path per day.

    `state_dir` is the state root the caller writes under - `common.STATE_ROOT`
    for a stage, which a trial run and the test suite both redirect. `covers` is
    the day a row with no date cell of its own is filed under; a row that has one
    is filed under the day it names. `fmt` of `None` means `config/idhazh.json`'s
    `ledger.format`, and nothing else.

    A production write into a paused or retired family writes nothing and returns an empty
    list, with one warning. An explicitly selected paused council trial can write
    raw rows only under its authorized isolated root, run and attempt. Retired
    families remain closed. Every other raw write is gated, whatever job it
    carries: a row nothing recorded before is a new row even when the job that
    writes it maintains other rows. The compact tier is the exemption, and
    `persist_period` is where it is stated - repacking a day that is already
    recorded records nothing new.

    Every file is built before the first is written, so a row refused on its
    third day leaves no file for the first two. The paths come back ascending by
    the day each file covers, never by path string.
    """
    _refuse_a_period_the_tier_cannot_take(covers, tier=Tier.RAW, period=None)
    if not rows:
        return []
    if paths.is_planner_ledger(ledger):
        raise ValueError("planner rows are written by the TypeScript ledger owner")
    if paths.is_judge_ledger(ledger):
        raise ValueError("judge rows are written by the TypeScript ledger owner")
    model = _one_contract(rows)
    if ledger is LedgerName.HOST_FINGERPRINT and not (
        model is HostHardwareRow or (
            model is HostFingerprintRow
            and all(row.version in HOST_FINGERPRINT_READ_VERSIONS for row in rows)
        )
    ):
        raise ValueError("raw host writes require a declared hardware or compatibility row")
    if not lifecycle.accepts_new_rows(ledger, len(rows), state_dir=state_dir, identity=identity):
        return []
    knobs = _knobs()
    chosen = knobs.format if fmt is None else fmt
    compression = _compression(chosen, Tier.RAW, knobs)
    written_at_ms = _next_written_at_ms()
    built: list[tuple[Path, bytes]] = []
    for day, batch in sorted(_by_day(rows, model=model, covers=covers).items()):
        if identity is None:
            raise ValueError("raw ledger writes require their writer identity")
        unit = _unit(ledger, day, identity)
        day_ms = written_at_ms
        if ledger is not LedgerName.STORY_CLUSTERS:
            while raw_path(
                state_dir,
                ledger,
                day,
                filenames.file_id(unit=unit, attempt=identity.attempt, written_at_ms=day_ms),
                fmt=chosen,
                registry=registry,
            ).exists():
                day_ms += 1
        stamped = {
            "ledger": ledger.value,
            "covers": day,
            "run_id": identity.run_id,
            "attempt": identity.attempt,
            "job": str(identity.job) if identity.job is not None else None,
            "pipeline_name": identity.pipeline_name,
            "task_name": identity.task_name,
            "shard": identity.shard,
            "unit_id": str(unit),
        }
        own = [row.model_dump(mode="json") for row in batch]
        if model is HostHardwareRow:
            for cells in own:
                HostHardwareRow.model_validate(cells)
                if any(cells[name] != stamped[name] for name in ("run_id", "job", "shard")):
                    raise ValueError("hardware capture must match its original writer identity")
        elif ledger is LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY:
            # Feedback names exact inputs, but the row's own model has no attempt cell.
            for cells in own:
                try:
                    model.model_validate(cells, context=identity)
                except ValidationError as refusal:
                    facts = _refusal_facts(refusal, declared=model.model_fields)
                    raise ValueError(f"{ledger.value} {day}: refused row: {facts}") from None
        _refuse_a_row_that_names_another_try(stamped, own, where=f"{ledger.value} {day}")
        if model is RunShards:
            stamped |= RunShardsProvenance(
                written_at_ms=day_ms,
                file_id=str(filenames.file_id(
                    unit=unit, attempt=identity.attempt,
                    written_at_ms=day_ms,
                )),
            ).model_dump(mode="json")
        stored = [stamped | cells for cells in own]
        _refuse_an_identity_no_reader_could_read(stored, where=f"{ledger.value} {day}")
        name, data = _rendered(
            stored,
            model=model,
            ledger=ledger,
            covers=day,
            identity=identity,
            tier=Tier.RAW,
            period=None,
            built_from=None,
            fmt=chosen,
            compression=compression,
            written_at_ms=day_ms,
        )
        built.append((raw_path(state_dir, ledger, day, name, fmt=chosen, registry=registry), data))
    for target, data in built:
        if ledger is LedgerName.STORY_CLUSTERS and target.exists():
            if target.read_bytes() != data:
                raise ValueError(f"{target.name}: cannot replace a cluster observation receipt")
            completed_writes.record(target, data)
            continue
        atomic_write.write_atomic_bytes(target, data)
    return [target for target, _ in built]


def _inside(day: str, covers: str) -> bool:
    """Whether a raw day falls inside a compact day, month or year."""
    return day == covers or day.startswith(f"{covers}-")


def _refuse_rows_outside_the_period(
    rows: Sequence[object], *, model: DoorContract, ledger: LedgerName, covers: str
) -> None:
    """Every row is one `model` row, filed into this ledger inside this period, or none is kept.

    A compact file replaces its whole period, so a row filed anywhere else is
    refused rather than allowed to overwrite a finished period with a stranger's.
    """
    stored_rows: list[LedgerStoredRow] = []
    for held in rows:
        if not isinstance(held, StoredRow):
            raise ValueError("compact rows require original writer identity")
        stored_rows.append(held)
    native = isinstance(model, JudgeLedgerDeclaration)
    if native != paths.is_judge_ledger(ledger) or (native and model != describe_ledger(ledger)):
        raise ValueError("compact row declaration differs from its registered ledger")
    strays = sorted({
        type(held.row).__name__ for held in stored_rows
        if type(held.row) is not (dict if native else model)
    })
    if strays:
        raise TypeError("compact rows differ from their declared contract")
    outside = sorted(
        {
            f"{held.identity.ledger.value} {held.identity.covers}"
            for held in stored_rows
            if held.identity.ledger is not ledger or not _inside(held.identity.covers, covers)
        }
    )
    if outside:
        raise ValueError(
            f"a compact {ledger.value} file covering {covers} was handed rows filed under "
            f"{outside}. A compact write replaces the whole period, so every row must have "
            "been filed inside it"
        )


def _stored(rows: Sequence[LedgerStoredRow]) -> list[dict[str, Any]]:
    """Each row as the cells a file holds: its identity cells, then its contract's own."""
    return [
        dict(held.original_host_cells) if held.original_host_cells is not None else
        held.identity.model_dump(mode="json")
        | (held.provenance.model_dump(mode="json") if held.provenance is not None else {})
        | (held.row if isinstance(held.row, dict) else held.row.model_dump(mode="json"))
        for held in rows
    ]


def preserves_host_cells(
    source: Sequence[LedgerStoredRow], packed: Sequence[LedgerStoredRow]
) -> bool:
    """Compare supported original cells, allowing declared null padding."""
    def facts(rows: Sequence[LedgerStoredRow]) -> bytes:
        return json_lines.rows_bytes(
            {key: value for key, value in cells.items() if value is not None}
            for cells in _stored(rows)
        )

    return facts(source) == facts(packed)


def render_period(
    state_dir: Path,
    rows: Sequence[LedgerStoredRow],
    *,
    model: DoorContract,
    ledger: LedgerName,
    period: Period,
    covers: PeriodStamp,
    identity: WriterIdentity | None,
    built_from: int,
    fmt: Format | None = None,
    registry: paths.DoorRegistry | None = None,
    written_at_ms: int | None = None,
) -> PeriodFile:
    """One compact period's file, built in memory and written nowhere.

    `rows` keep the identity their raw file gave them, and the file keeps it
    too; `identity` is the compaction's own, and it goes in the envelope, which
    says who wrote this file. `model` is passed rather than read off a row, so a
    period that held nothing still becomes a file with every column. A compact
    file replaces its whole period, so every row must have been filed inside
    it, into this ledger - one that was not is refused rather than allowed to
    overwrite a finished period with a stranger's row.
    """
    _refuse_a_period_the_tier_cannot_take(covers, tier=Tier.COMPACT, period=period)
    if paths.is_planner_ledger(ledger):
        raise ValueError("planner rows are compacted by the TypeScript ledger owner")
    if identity is None:
        raise ValueError("compact ledger writes require their writer identity")
    _refuse_rows_outside_the_period(rows, model=model, ledger=ledger, covers=covers)
    knobs = _knobs()
    chosen = knobs.format if fmt is None else fmt
    compression = _compression(chosen, Tier.COMPACT, knobs)
    stored = _stored(rows)
    host_layout = None
    if ledger is LedgerName.HOST_FINGERPRINT:
        host_layout = host_storage.layout_for_rows(stored)
        stored = [host_layout.project(cells) for cells in stored]
    _, data = _rendered(
        stored,
        model=model,
        ledger=ledger,
        covers=covers,
        identity=identity,
        tier=Tier.COMPACT,
        period=period,
        built_from=built_from,
        fmt=chosen,
        compression=compression,
        written_at_ms=(
            int(datetime.now(UTC).timestamp() * 1000)
            if written_at_ms is None
            else written_at_ms
        ),
        host_layout=host_layout,
    )
    path = compact_path(state_dir, ledger, period, covers, fmt=chosen, registry=registry)
    return PeriodFile(path, data, len(rows))


def render_grouped_period(
    state_dir: Path,
    groups: Iterable[Sequence[LedgerStoredRow]],
    *,
    model: DoorContract,
    ledger: LedgerName,
    period: Period,
    covers: PeriodStamp,
    identity: WriterIdentity | None,
    built_from: int,
    fmt: Format | None = None,
    registry: paths.DoorRegistry | None = None,
    host_sources: Sequence[Path] | None = None,
) -> PeriodFile:
    """One compact period's file built one group of rows at a time, and written nowhere.

    The rows, envelope and digest `render_period` would give for every group's
    rows in order, refused the same way. In parquet each group that holds a row
    is one row group, so its statistics bound that group alone and a reader
    filtering on a date can skip the rest; and only one group is held at a time,
    so a year is built one month at a time. JSON lines has no row groups and is
    built whole. The host gardener supplies its named month files to choose a
    physical layout from their footers before it streams any of their rows.
    """
    _refuse_a_period_the_tier_cannot_take(covers, tier=Tier.COMPACT, period=period)
    if paths.is_planner_ledger(ledger):
        raise ValueError("planner rows are compacted by the TypeScript ledger owner")
    if identity is None:
        raise ValueError("compact ledger writes require their writer identity")
    knobs = _knobs()
    chosen = knobs.format if fmt is None else fmt
    compression = _compression(chosen, Tier.COMPACT, knobs)
    written_at_ms = int(datetime.now(UTC).timestamp() * 1000)
    host_layout = None
    if ledger is LedgerName.HOST_FINGERPRINT:
        if host_sources is None:
            groups = tuple(groups)
            host_layout = host_storage.layout_for_rows(
                cells for group in groups for cells in _stored(group)
            )
        else:
            host_layout = host_storage.HostLayout()
            for path in host_sources:
                host_layout |= host_storage.packed_source_layout(path)
    digest = hashlib.sha256()
    counted = 0

    def checked() -> Iterator[list[dict[str, Any]]]:
        nonlocal counted
        for group in groups:
            _refuse_rows_outside_the_period(group, model=model, ledger=ledger, covers=covers)
            stored = _stored(group)
            if host_layout is not None:
                stored = [host_layout.project(cells) for cells in stored]
            digest.update(json_lines.rows_bytes(stored))
            counted += len(stored)
            yield stored

    def envelope() -> dict[bytes, bytes]:
        return _envelope(
            row_schema_version=(
                model.schema_version if isinstance(model, JudgeLedgerDeclaration)
                else model.schema_version()
            ) if host_layout is None else host_layout.stamp,
            ledger=ledger,
            covers=covers,
            identity=identity,
            tier=Tier.COMPACT,
            period=period,
            built_from=built_from,
            fmt=chosen,
            compression=compression,
            written_at_ms=written_at_ms,
            content_sha256=digest.hexdigest(),
        )[1]

    if chosen is Format.PARQUET:
        from idhazh.ledger import parquet

        columns = (
            file_columns(model) if host_layout is None else host_storage.columns_for(host_layout)
        )
        data = parquet.render_groups(columns, checked(), envelope=envelope, compression=compression)
    else:
        whole = [cells for stored in checked() for cells in stored]
        data = json_lines.render(whole, envelope=envelope())
    if host_layout is not None:
        host_storage.verify_packed(data, chosen, host_layout, count=counted,
                                   content_sha256=digest.hexdigest())
    path = compact_path(state_dir, ledger, period, covers, fmt=chosen, registry=registry)
    return PeriodFile(path, data, counted)


def persist_period(
    state_dir: Path,
    rows: Sequence[LedgerStoredRow],
    *,
    model: DoorContract,
    ledger: LedgerName,
    period: Period,
    covers: PeriodStamp,
    identity: WriterIdentity | None,
    built_from: int,
    fmt: Format | None = None,
    registry: paths.DoorRegistry | None = None,
) -> Path:
    """Write one compact period's file whole, and return where it went.

    `render_period`, then one atomic write. Never skipped for a paused family:
    it files rows again that were already recorded, and skipping it after its
    sources were deleted would lose them while the run reported success.
    """
    built = render_period(
        state_dir,
        rows,
        model=model,
        ledger=ledger,
        period=period,
        covers=covers,
        identity=identity,
        built_from=built_from,
        fmt=fmt,
        registry=registry,
    )
    atomic_write.write_atomic_bytes(built.path, built.data)
    return built.path


def render_renamed[C: Contract](
    state_dir: Path,
    metadata: Mapping[bytes, bytes],
    stored: Sequence[Mapping[str, Any]],
    *,
    model: type[C],
    ledger: LedgerName,
    registry: paths.DoorRegistry | None = None,
) -> PeriodFile:
    """One ledger file built again under another ledger's name, and written nowhere.

    `metadata` and `stored` are the file's envelope and rows as its container
    holds them, taken before any check, because a build refuses a name it no
    longer declares. Only the name changes, in the envelope and in every row.
    Every other envelope key keeps its bytes - `unit_id`, `file_id`,
    `written_at_ms`, the writer's identity, both version stamps, the
    compression - and every row keeps its identity cells and its columns,
    because a reader settles by those cells and a compact row carries no
    producer to mint them from again. `content_sha256` is taken over the renamed
    rows, and `writer_version` names the engine that rendered them.

    Everything is checked before a byte is built - the envelope, every row's
    identity cells, every row as `model` - so a file this build could not read
    back is refused rather than rewritten. So is a column `model` does not
    declare, because the container would drop it in silence.
    """
    envelope = FileEnvelope.from_metadata(metadata)
    renamed = {**metadata, b"ledger": ledger.value.encode("utf-8")}
    where = f"{ledger.value} {envelope.covers}"
    if envelope.row_schema_version > model.schema_version():
        raise ValueError(
            f"{where}: rows written under {model.__name__} {envelope.row_schema_version}, and "
            f"this build reads {model.schema_version()}. Rename it with a build at least as new"
        )
    known = {column.name: column for column in file_columns(model)}
    cells = [{**row, "ledger": ledger.value} for row in stored]
    held = list(cells[0]) if cells else list(known)
    strangers = sorted(set(held) - set(known))
    if strangers or any(set(row) != set(held) for row in cells):
        raise ValueError(
            f"{where}: the rows hold columns {model.__name__} does not declare ({strangers}), "
            "or two rows hold different columns, so a rewrite would not keep every cell"
        )
    _refuse_an_identity_no_reader_could_read(cells, where=where)
    added = set(known) - set(model.model_fields)
    for row in cells:
        try:
            model.model_validate({key: value for key, value in row.items() if key not in added})
        except ValidationError as refusal:
            raise ValueError(f"{where}: a row this build refuses: {refusal}") from refusal
    digest = hashlib.sha256(json_lines.rows_bytes(cells)).hexdigest()

    def restamp(engine: str, writer: str, fmt: Format) -> dict[bytes, bytes]:
        update = {
            b"content_sha256": digest.encode("ascii"),
            b"writer": writer.encode(),
            b"writer_version": engine.encode(),
        }
        FileEnvelope.from_metadata(renamed | update).validate_container(fmt)
        return renamed | update

    if envelope.writer.endswith(".json_lines"):
        fmt = Format.JSON
        data = json_lines.render(
            cells,
            envelope=restamp(json_lines.engine_version(), json_lines.__name__, fmt),
        )
    else:
        from idhazh.ledger import parquet

        fmt = Format.PARQUET
        data = parquet.render(
            [known[name] for name in held],
            cells,
            envelope=restamp(parquet.engine_version(), parquet.__name__, fmt),
            compression=envelope.compression,
        )
    if envelope.period is None:
        path = raw_path(
            state_dir, ledger, envelope.covers, envelope.file_id, fmt=fmt, registry=registry
        )
    else:
        path = compact_path(
            state_dir, ledger, envelope.period, envelope.covers, fmt=fmt, registry=registry
        )
    return PeriodFile(path, data, len(cells))


def _refuse_planner_file(metadata: Mapping[bytes, bytes], path: Path) -> None:
    """Keep planner file reads behind the TypeScript-owned current contract."""
    value = metadata.get(b"ledger")
    if value is None:
        return
    try:
        ledger = LedgerName(value.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{path.name}: planner file requires its TypeScript reader")


def _opened(path: Path) -> tuple[FileEnvelope, list[dict[str, Any]], Any | None]:
    """One file's envelope and its stored rows, read by the container its own bytes name.

    The container is told from the file's first bytes and never from its suffix,
    and the envelope then has to name the module that reads it - a file whose
    envelope disagrees with its own bytes is refused rather than half-trusted.
    """
    data = path.read_bytes()
    metadata: Mapping[bytes, bytes]
    schema = None
    if data.startswith(_PARQUET_MAGIC):
        from idhazh.ledger import parquet

        metadata, stored, schema = parquet.read_with_schema(data)
        container = Format.PARQUET
    elif data.startswith(json_lines.MAGIC):
        metadata, stored = json_lines.read(data)
        container = Format.JSON
    else:
        raise ValueError(f"{path.name} is neither a parquet nor a JSON-lines ledger file")
    _refuse_planner_file(metadata, path)
    envelope = envelope_from_metadata(metadata).validate_container(container)
    if envelope.ledger is LedgerName.TASK_PERFORMANCE:
        if envelope.tier is Tier.RAW and schema is not None:
            verify_task_performance_layout(envelope, schema)
        if hashlib.sha256(json_lines.rows_bytes(stored)).hexdigest() != envelope.content_sha256:
            raise ValueError(f"{path.name}: task performance does not match its content digest")
    if envelope.ledger is LedgerName.STORY_CLUSTERS:
        if hashlib.sha256(json_lines.rows_bytes(stored)).hexdigest() != envelope.content_sha256:
            raise ValueError(f"{path.name}: cluster observation does not match its content digest")
        if envelope.tier is Tier.RAW:
            unit = _unit(envelope.ledger, envelope.covers, envelope.identity)
            file = filenames.file_id(
                unit=unit, attempt=envelope.identity.attempt, written_at_ms=envelope.written_at_ms,
            )
            if (envelope.unit_id, envelope.file_id, path.name) != (
                unit, file, f"{file}.{container.value}"
            ):
                raise ValueError(f"{path.name}: cluster observation has a different raw identity")
    return envelope, stored, schema


def read_envelope(path: Path) -> FileEnvelope:
    """One file's envelope. A parquet file's comes from its footer, without touching a row."""
    return read_footer(path).envelope


def read_footer(path: Path) -> FileFooter:
    """Read a validated original-protocol footer."""
    envelope, rows = _read_footer(path)
    return FileFooter(envelope=envelope, rows=rows)


def read_registered_footer(path: Path, *, ledger: LedgerName) -> FileFooter:
    """Read one original-protocol footer; planner files belong to TypeScript."""
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{path.name}: planner file requires its TypeScript reader")
    return read_footer(path)


def read_registered_envelope(path: Path, *, ledger: LedgerName) -> FileEnvelope:
    """Read one original-protocol envelope; planner files belong to TypeScript."""
    return read_registered_footer(path, ledger=ledger).envelope


def _read_footer(path: Path) -> tuple[FileEnvelope, int]:
    """One file's envelope and how many rows it holds.

    A parquet file answers both from its footer, without touching a row. A
    JSON-lines file has no footer, so it is read whole. The container is told
    from the file's first bytes, as `_opened` tells it.
    """
    with path.open("rb") as handle:
        head = handle.read(len(_PARQUET_MAGIC))
    if head == _PARQUET_MAGIC:
        from idhazh.ledger import parquet

        metadata, rows = parquet.read_footer(path)
        _refuse_planner_file(metadata, path)
        return envelope_from_metadata(metadata).validate_container(Format.PARQUET), rows
    envelope, stored, _schema = _opened(path)
    return envelope, len(stored)


#: How many of a `ValidationError`'s failing fields a refusal names, oldest first.
_REFUSAL_FIELDS_SHOWN: Final = 5


def _refusal_facts(refusal: ValidationError, *, declared: Collection[str]) -> str:
    """The failing fields and each one's pydantic error kind, never the row's own values.

    Never the exception's text: `str(ValidationError)` quotes the cell beside
    each error, and a cell can hold text fetched from the open web (Guardrail
    #11). `loc` is shown only where it is a list index or a name `declared`
    names; anything else - an extra key read off a tampered file's header - is
    not a closed fact either, and is shown as `?`. Capped at the first
    `_REFUSAL_FIELDS_SHOWN` entries, with the total count when there are more.
    """
    errors = refusal.errors()
    shown = []
    for error in errors[:_REFUSAL_FIELDS_SHOWN]:
        where = ".".join(
            str(part) if isinstance(part, int) or part in declared else "?"
            for part in error["loc"]
        )
        shown.append(f"{where}: {error['type']}")
    facts = "; ".join(shown)
    if len(errors) > _REFUSAL_FIELDS_SHOWN:
        facts += f" ({len(errors)} total)"
    return facts


def load_stored[C: Contract](
    paths: Sequence[Path], *, model: type[C]
) -> list[StoredRow[C]]:
    """Read these files back as rows of one contract, each beside its identity cells.

    In the order the paths give, and each file's rows in file order. A file
    written under a newer shape of `model` than this build declares is refused,
    naming the file, the stamp it holds and the stamp this build reads: only a
    build at least that new knows what those rows mean. A row whose cells either
    shape refuses is refused naming its file.

    **Every `ValueError` this raises names closed facts only: a path, a field
    name declared by `RowIdentity` or `model`, and a pydantic error kind - never
    a row's own value** (Guardrail #11: a cell can hold text fetched from the
    open web). A caller may log it whole, and its traceback carries no chained
    cause: the refusal it was raised from is suppressed, so an uncaught crash
    never prints the row's value either.
    """
    wanted = model.schema_version()
    added = {column.name for column in _IDENTITY_COLUMNS} - set(model.model_fields)
    if model is RunShards:
        added |= {column.name for column in _COUNT_PROVENANCE_COLUMNS}
    declared = {column.name for column in _IDENTITY_COLUMNS} | set(model.model_fields)
    if model.model_config.get("serialize_by_alias"):
        declared.update(column.name for column in arrow_schema.columns_of(model))
    declared |= added
    held: list[StoredRow[C]] = []
    for path in paths:
        envelope, stored, schema = _opened(path)
        host = model in (HostFingerprintRow, HostHardwareRow)
        if model is StoryClustersRow and (
            envelope.ledger is not LedgerName.STORY_CLUSTERS
            or envelope.row_schema_version not in STORY_CLUSTERS_READ_VERSIONS
            or not stored
            or (envelope.tier is Tier.RAW and len(stored) != 1)
        ):
            raise ValueError(f"{path.name}: invalid cluster observation file")
        if envelope.row_schema_version > wanted and not host:
            raise ValueError(
                f"{path.name} ({envelope.ledger.value}, {envelope.covers}) holds "
                f"{model.__name__} rows written under {envelope.row_schema_version}, and this "
                f"build reads {model.__name__} {wanted}. Read it with a build at least as new"
            )
        try:
            if host:
                held.extend(
                    StoredRow(identity=identity, row=cast(C, row), original_host_cells=original)
                    for identity, row, original in host_storage.read_rows(
                        envelope, stored, schema, name=path.name,
                        hardware_only=model is HostHardwareRow,
                    )
                )
                continue
            for cells in stored:
                identity = RowIdentity.model_validate(
                    {column.name: cells.get(column.name) for column in _IDENTITY_COLUMNS}
                )
                row = model.model_validate(
                    {key: value for key, value in cells.items() if key not in added},
                    context=envelope if envelope.tier is Tier.RAW else identity,
                )
                if isinstance(row, StoryClustersRow):
                    _check_story_clusters_identity(path, envelope, identity, row)
                held.append(StoredRow(
                    identity=identity,
                    row=row,
                    provenance=RunShardsProvenance.model_validate(
                        {
                            column.name: cells.get(column.name)
                            for column in _COUNT_PROVENANCE_COLUMNS
                        }
                    ) if model is RunShards else None,
                ))
        except ValidationError as refusal:
            facts = _refusal_facts(
                refusal, declared=host_storage.KNOWN_CELLS if host else declared
            )
            raise ValueError(f"{path.name} holds a row this build refuses: {facts}") from None
    return held


def _check_story_clusters_identity(
    path: Path, envelope: FileEnvelope, identity: RowIdentity, row: StoryClustersRow,
) -> None:
    """Refuse an observation filed under another date, ledger or raw writer."""
    if (
        identity.ledger is not envelope.ledger
        or row.date != identity.covers
        or not _inside(row.date, envelope.covers)
    ):
        raise ValueError(f"{path.name}: cluster observation is outside its envelope")
    if envelope.tier is Tier.RAW:
        writer = envelope.identity
        if identity != RowIdentity(
            ledger=envelope.ledger, covers=envelope.covers, unit_id=str(envelope.unit_id),
            run_id=writer.run_id, attempt=writer.attempt, job=writer.job, shard=writer.shard,
            pipeline_name=writer.pipeline_name, task_name=writer.task_name,
        ) or row.assembly_git_sha != writer.git_sha:
            raise ValueError(f"{path.name}: cluster observation differs from its raw writer")


def load_registered_stored(
    file_paths: Sequence[Path], *, ledger: LedgerName, model: DoorContract
) -> list[LedgerStoredRow]:
    """Read one original-protocol ledger; planner files are owned by TypeScript."""
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} rows require the TypeScript ledger reader")
    if paths.is_judge_ledger(ledger):
        from idhazh.ledger.judge_storage import load_judge_stored

        if model != describe_ledger(ledger):
            raise ValueError("judge rows require their native declaration")
        return list(load_judge_stored(file_paths, ledger=ledger))
    if isinstance(model, JudgeLedgerDeclaration):
        raise ValueError("native judge declaration cannot read another ledger")
    return list(load_stored(file_paths, model=model))


@overload
def rows_for_model[C: LedgerContract](
    rows: Iterable[LedgerStoredRow], *, model: type[C]
) -> list[C]: ...


@overload
def rows_for_model(
    rows: Iterable[LedgerStoredRow], *, model: JudgeLedgerDeclaration,
) -> list[dict[str, Any]]: ...


def rows_for_model[C: LedgerContract](
    rows: Iterable[LedgerStoredRow], *, model: type[C] | JudgeLedgerDeclaration,
) -> list[C] | list[dict[str, Any]]:
    """Recover model instances or admitted native dictionaries after registered dispatch."""
    if isinstance(model, JudgeLedgerDeclaration):
        native: list[dict[str, Any]] = []
        for held in rows:
            if not isinstance(held.row, dict):
                raise ValueError("stored row differs from the native declaration")
            native.append(held.row)
        return native
    values: list[C] = []
    for held in rows:
        row = held.row
        if not isinstance(row, model):
            raise ValueError("stored row differs from the reader's declared model")
        values.append(row)
    return values


def load[C: LedgerContract](paths: Sequence[Path], *, model: type[C]) -> list[C]:
    """Read these original-protocol files back as rows of one contract."""
    return rows_for_model(load_stored(paths, model=model), model=model)
