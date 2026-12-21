"""Which raw files hold one ledger's current rows, and what those rows are.

A raw ledger is many small files under `state/raw/<ledger>/<YYYY>/<MM>/<DD>/`,
one per writer per day, each written once by the door in `ledger/persist.py`.
For most ledgers, two attempts at one work unit leave two files carrying one
`unit_id`, and only the higher attempt is current: GitHub re-runs a failed job
into the same run id, so the re-run replaces its first try rather than adding
to it. Planning records and document observations preserve every run/attempt,
because a partial attempt cannot replace previously recorded facts. The door
writes both files and removes neither, and it says that choosing between them
is a reader's job. This module is that job, done once, so no reader invents its
own version of it: `settle_rows` keeps rows per unit and key according to the
ledger's rule, and both the ledger's reader and compaction call it.

**Oldest first, and the order is written down rather than inherited.** Files
sort by the day they cover, then by the instant they were written, then by
their `file_id`, all read from each file's own envelope. A directory listing
happens to agree today, because a `file_id` starts with its clock; a reader that
leaned on that would change its answer the day the name grammar did.

**A reader names the days it wants, or reads every day a ledger has a folder
for (Guardrail #12).** `ledger/ledger_files.py` reads the days no compact index
names and nothing else, and the compaction reads one day at a time. What an
unbounded read costs grows with the files: one per writer per day that has not
been compacted yet, and a parquet file's envelope is read from its footer
without its rows. `docs/concepts/growing-reads.md` lists the reads.

**A reader skips a file this build cannot read, with one warning that names it;
the compaction moves it aside instead.** A file under a newer row shape, a row
today's model refuses, a file that is not a ledger file at all, or one filed in
the wrong folder is a `ValueError`. A reader that stopped on it would cost the
run its day to protect one row. The compaction must never delete a file it
could not read, so `read_day_folder` names each such file beside the rest of the
day, for the compaction to move aside, and `read_day_files` raises on the first,
for a reader that deletes what it read. Only `ValueError` is caught. A missing
parquet engine raises `ImportError`, and that must stop the run: skipping every
file for it would read as a ledger with no history.
"""

from __future__ import annotations

import logging
from collections.abc import Collection, Sequence
from pathlib import Path
from typing import Any, NamedTuple, cast

from idhazh import day_partition
from idhazh.contracts.base import Contract
from idhazh.contracts.file_envelope import FileEnvelope, Tier
from idhazh.contracts.host_fingerprint import (
    HOST_HARDWARE_VERSION,
    HOST_MODEL_FIELDS,
    LEGACY_CPU_FIELDS,
    HostFingerprintRow,
    HostHardwareRow,
)
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import paths
from idhazh.ledger.host_storage import HostStorageError
from idhazh.ledger.keys import host_record_key, preference_for
from idhazh.ledger.persist import (
    LedgerStoredRow,
    StoredRow,
    load_stored,
    read_envelope,
)

logger = logging.getLogger(__name__)


class RawFile(NamedTuple):
    """One raw file, and the envelope that says what it holds."""

    path: Path
    envelope: FileEnvelope


class DayFolder(NamedTuple):
    """One raw day folder as a reader finds it: the files it can read, and those it cannot."""

    #: Every file whose envelope this build reads, oldest first.
    files: list[RawFile]
    #: Every other entry of the folder, in name order, beside why it cannot be read.
    unreadable: list[tuple[Path, str]]


def _skip(state_dir: Path, path: Path, reason: object) -> None:
    """Say which file a read left out, and why, in the one line a person will look for."""
    logger.warning("skipped a raw file path=%s reason=%s", paths.shown(state_dir, path), reason)


def _day_folders(state_dir: Path, root: Path) -> list[tuple[str, Path]]:
    """Every `<YYYY>/<MM>/<DD>` folder under one ledger's raw root, with the day it names.

    Anything that is not a day folder is named in a warning and left alone.
    """
    if not root.is_dir():
        return []
    found: list[tuple[str, Path]] = []
    for year in sorted(root.iterdir()):
        if not (year.is_dir() and day_partition.is_segment(year.name, day_partition.YEAR_WIDTH)):
            _skip(state_dir, year, "not a YYYY folder")
            continue
        for month in sorted(year.iterdir()):
            if not (
                month.is_dir() and day_partition.is_segment(month.name, day_partition.SEGMENT_WIDTH)
            ):
                _skip(state_dir, month, "not an MM folder")
                continue
            for day in sorted(month.iterdir()):
                if not (
                    day.is_dir() and day_partition.is_segment(day.name, day_partition.SEGMENT_WIDTH)
                ):
                    _skip(state_dir, day, "not a DD folder")
                    continue
                found.append((f"{year.name}-{month.name}-{day.name}", day))
    return found


def _order(held: RawFile) -> tuple[str, int, str]:
    """Oldest first: the day covered, then the write instant, then the file's own id."""
    return (
        held.envelope.covers,
        held.envelope.written_at_ms,
        str(held.envelope.file_id),
    )


def raw_days(
    state_dir: Path, ledger: LedgerName, *, registry: paths.DoorRegistry | None = None
) -> list[str]:
    """Every UTC day this ledger has a raw folder with something in it for, oldest first.

    Folder names only: one entry is read from each day folder to see that it
    is not empty, and no file is opened. A day the compaction has emptied keeps
    no folder on a runner, because git keeps no empty folder, and the
    compaction removes the one it emptied on a developer's machine.
    """
    return [
        day
        for day, folder in _day_folders(
            state_dir, paths.raw_root(state_dir, ledger, registry=registry)
        )
        if next(folder.iterdir(), None) is not None
    ]


def _held(ledger: LedgerName, covers: str, path: Path) -> RawFile:
    """One raw file and its envelope, or a `ValueError` saying why it is not one of this day's."""
    if not path.is_file():
        raise ValueError("not a file")
    envelope = read_envelope(path)
    if (envelope.ledger, envelope.tier, envelope.covers) != (ledger, Tier.RAW, covers):
        raise ValueError(
            f"its envelope says {envelope.tier.value} {envelope.ledger.value} "
            f"{envelope.covers}, and it sits in the raw {ledger.value} folder for {covers}"
        )
    return RawFile(path, envelope)


def list_raw_files(
    state_dir: Path,
    ledger: LedgerName,
    *,
    days: Collection[str] | None = None,
    registry: paths.DoorRegistry | None = None,
) -> list[RawFile]:
    """Every raw file of this ledger whose envelope this build can read, oldest first.

    `days` bounds the read to the days named; `None` reads every day folder.
    Every file in a day folder is read, whatever its suffix, because
    `ledger.format` may be JSON lines as well as parquet. A file whose envelope
    names another ledger, another tier or another day than the folder it sits in
    was filed by something other than the door, and is skipped as unreadable.
    """
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} raw files require the TypeScript ledger reader")
    found: list[RawFile] = []
    root = paths.raw_root(state_dir, ledger, registry=registry)
    folders = (
        [(day, root.joinpath(*paths._day_segments(day))) for day in sorted(set(days))]
        if days is not None
        else _day_folders(state_dir, root)
    )
    for covers, folder in folders:
        if not folder.is_dir():
            continue
        for path in sorted(folder.iterdir()):
            try:
                found.append(_held(ledger, covers, path))
            except ValueError as refusal:
                _skip(state_dir, path, refusal)
    return sorted(found, key=_order)


def read_day_folder(
    state_dir: Path, ledger: LedgerName, day: str, *, registry: paths.DoorRegistry | None = None
) -> DayFolder:
    """One day's raw files oldest first, and each entry of its folder this build cannot read.

    For the compaction, which moves a file it cannot read aside rather than
    delete it unread, and packs the rest of the day. A day with no folder holds
    nothing.
    """
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} raw files require the TypeScript ledger reader")
    return _read_day_folder(state_dir, ledger, day, registry=registry)


def _read_day_folder(
    state_dir: Path, ledger: LedgerName, day: str, *,
    registry: paths.DoorRegistry | None,
) -> DayFolder:
    """Read one bounded native day and name any entries this build cannot read."""
    folder = paths.raw_root(state_dir, ledger, registry=registry).joinpath(
        day[:4], day[5:7], day[8:10]
    )
    if not folder.is_dir():
        return DayFolder(files=[], unreadable=[])
    found: list[RawFile] = []
    unreadable: list[tuple[Path, str]] = []
    for path in sorted(folder.iterdir()):
        try:
            found.append(_held(ledger, day, path))
        except ValueError as refusal:
            unreadable.append((path, str(refusal)))
    return DayFolder(files=sorted(found, key=_order), unreadable=unreadable)


def read_day_files(
    state_dir: Path, ledger: LedgerName, day: str, *, registry: paths.DoorRegistry | None = None
) -> list[RawFile]:
    """One day's raw files, oldest first, or a refusal naming the first one that cannot be read.

    For a reader that deletes what it read and so may not skip a file: a file it
    cannot read would be deleted unread. A day with no folder holds nothing,
    which is an empty list.
    """
    found = read_day_folder(state_dir, ledger, day, registry=registry)
    if found.unreadable:
        path, why = found.unreadable[0]
        raise ValueError(f"{paths.shown(state_dir, path)} cannot be read: {why}")
    return found.files


def list_registered_raw_files(
    state_dir: Path, ledger: LedgerName, *, days: Collection[str] | None = None,
    registry: paths.DoorRegistry | None = None,
) -> list[RawFile]:
    """Enumerate one native ledger; planner files are owned by TypeScript."""
    return list(list_raw_files(state_dir, ledger, days=days, registry=registry))


def read_registered_day_folder(
    state_dir: Path, ledger: LedgerName, day: str, *, registry: paths.DoorRegistry | None = None
) -> DayFolder:
    """Read one native day; planner files are owned by TypeScript."""
    return read_day_folder(state_dir, ledger, day, registry=registry)


def read_registered_day_files(
    state_dir: Path, ledger: LedgerName, day: str, *, registry: paths.DoorRegistry | None = None
) -> list[RawFile]:
    """Read one native day, refusing any file that could otherwise be deleted unread."""
    return list(read_day_files(state_dir, ledger, day, registry=registry))


def _cells(row: Contract | dict[str, Any]) -> dict[str, str]:
    """A row's cells as a CSV line spells them, which is what a preference rule reads."""
    spelled = getattr(row, "csv_row", None)
    if callable(spelled):
        return cast("dict[str, str]", spelled())
    return {
        name: "" if value is None else str(value)
        for name, value in (row if isinstance(row, dict) else row.model_dump(mode="json")).items()
    }


def _say_what_was_dropped(
    record: tuple[str, ...], kept: Contract | dict[str, Any], dropped: Contract | dict[str, Any]
) -> None:
    """Name each cell the dropped row filled and the kept row left empty.

    A settlement keeps whole rows, so a cell only the dropped row carried goes
    with it. That is the rule, and saying so is what lets a person see it.
    """
    held, gone = _cells(kept), _cells(dropped)
    for name, value in gone.items():
        if value and not held.get(name):
            logger.warning(
                "a settled row dropped a cell the kept row lacks key=%s cell=%s",
                ",".join(record),
                name,
            )


def settle_rows[C: Contract | dict[str, Any]](
    files: Sequence[Sequence[StoredRow[C]]], key: tuple[str, ...], *,
    preserve_host_history: bool = False,
) -> list[StoredRow[C]]:
    """The current rows of a union of files, in the order given: one file per unit, then key.

    `files` holds each file's rows, oldest file first. For each work unit the
    rows of one file are kept - the last file holding that unit's highest
    attempt - and every other row of the unit goes. A re-run replaces its first
    try rather than adding to it, even when it filed fewer rows; and one attempt
    that wrote a unit twice is its later write, so a union has one answer on
    every read. A compact file is passed before the raw files of its day: its
    rows were written before any raw file that arrived after it.

    Of the rows left, one whole row of each `key` is kept. Two writers that are
    not attempts at one unit - two runs reading the same evidence from two stale
    checkouts, or a work shard and assemble filing one item - can each file a
    row for one key. The first one filed wins, which is the rule `ledger/keys.py`
    gives a key that declares no preference of its own; a key that declares one
    keeps the later row wherever its preference says so. Either way a row is
    kept or dropped whole, and a cell only the dropped row filled is named in a
    warning.

    """
    # Count corrections must not inherit the first-wins rule of the other ledgers
    # whose business key is also (date, run_id).
    ledgers = {held.identity.ledger for rows in files for held in rows}
    if LedgerName.HARVEST_CORPUS_RUNS in ledgers:
        if ledgers != {LedgerName.HARVEST_CORPUS_RUNS}:
            raise ValueError("harvest settlement requires only harvest-corpus-runs rows")
        return _settle_harvest_attempts(files, key)
    if LedgerName.RUN_SHARDS in ledgers:
        if ledgers != {LedgerName.RUN_SHARDS}:
            raise ValueError("count settlement requires only run-shards rows")
        return list(_settle_run_shards(files, key))
    if LedgerName.STORY_CLUSTERS in ledgers:
        if ledgers != {LedgerName.STORY_CLUSTERS}:
            raise ValueError("cluster settlement requires only story-clusters rows")
        return _settle_cluster_observations(files)
    if LedgerName.HOST_FINGERPRINT in ledgers:
        if ledgers != {LedgerName.HOST_FINGERPRINT}:
            raise ValueError("host settlement requires only host-fingerprint rows")
        return _settle_host_rows(files, preserve_history=preserve_host_history)
    prefers = preference_for(key)
    current: dict[str, tuple[int, int]] = {}
    for position, rows in enumerate(files):
        for held in rows:
            rank = (held.identity.attempt, position)
            current[held.identity.unit_id] = max(current.get(held.identity.unit_id, rank), rank)
    kept: dict[tuple[str, ...], StoredRow[C]] = {}
    for position, rows in enumerate(files):
        for held in rows:
            if current[held.identity.unit_id] != (held.identity.attempt, position):
                continue
            record = tuple(
                str(held.row[name] if isinstance(held.row, dict) else getattr(held.row, name))
                for name in key
            )
            incumbent = kept.get(record)
            if incumbent is None:
                kept[record] = held
                continue
            later_wins = prefers is not None and prefers(_cells(held.row), _cells(incumbent.row))
            winner, loser = (held, incumbent) if later_wins else (incumbent, held)
            kept[record] = winner
            _say_what_was_dropped(record, winner.row, loser.row)
    return list(kept.values())


def _settle_cluster_observations[C: Contract | dict[str, Any]](
    files: Sequence[Sequence[StoredRow[C]]],
) -> list[StoredRow[C]]:
    """Preserve every accepted (date, observation_revision) in ascending order."""
    kept: dict[tuple[str, int], StoredRow[C]] = {}
    for rows in files:
        for held in rows:
            row = held.row
            if not isinstance(row, StoryClustersRow):
                raise ValueError("cluster settlement requires a validated observation")
            record = (row.date, row.observation_revision)
            incumbent = kept.get(record)
            if incumbent is not None:
                if incumbent.row != row:
                    raise ValueError(
                        f"story-clusters {row.date} has conflicting observations at revision "
                        f"{row.observation_revision}"
                    )
                continue
            kept[record] = held
    return [kept[record] for record in sorted(kept)]


def _settle_harvest_attempts[C: Contract | dict[str, Any]](
    files: Sequence[Sequence[StoredRow[C]]], key: tuple[str, ...],
) -> list[StoredRow[C]]:
    """Preserve each attempt before work-unit ranking can discard an earlier outcome."""
    kept: dict[tuple[str, ...], StoredRow[C]] = {}
    for rows in files:
        for held in rows:
            record = tuple(str(getattr(held.row, name)) for name in key)
            incumbent = kept.get(record)
            if incumbent is not None and incumbent.row != held.row:
                raise ValueError(
                    f"conflicting harvest receipt for date/run/attempt {','.join(record)}"
                )
            kept.setdefault(record, held)
    return list(kept.values())


def _settle_host_rows[C: Contract | dict[str, Any]](
    files: Sequence[Sequence[StoredRow[C]]], *, preserve_history: bool
) -> list[StoredRow[C]]:
    # A keyed row from another task cannot supersede this one, even if an old
    # file used a writer label that no longer suffices as a task key.
    ranked: list[tuple[tuple[str, ...], tuple[int, int], StoredRow[C]]] = []
    current: dict[tuple[str, ...], tuple[int, int]] = {}
    for position, rows in enumerate(files):
        for held in rows:
            if not isinstance(held.row, (HostFingerprintRow, HostHardwareRow)):
                raise ValueError("host settlement requires a declared host row")
            record = host_record_key(held.row)
            unit = (*record, held.identity.unit_id)
            rank = (held.identity.attempt, position)
            current[unit] = max(current.get(unit, rank), rank)
            ranked.append((record, rank, held))
    kept: dict[tuple[str, ...], StoredRow[C]] = {}
    for record, rank, held in ranked:
        if current[(*record, held.identity.unit_id)] == rank:
            kept.setdefault(record, held)
    for record, _rank, dropped in ranked:
        winner = kept[record]
        if winner is dropped:
            continue
        if preserve_history:
            if not isinstance(dropped.row, (HostFingerprintRow, HostHardwareRow)) or not isinstance(
                winner.row, (HostFingerprintRow, HostHardwareRow)
            ):
                raise ValueError("host settlement requires a declared host row")
            old = dropped.original_host_cells or dropped.row.model_dump(mode="json")
            new = winner.original_host_cells or winner.row.model_dump(mode="json")
            if old["version"] != HOST_HARDWARE_VERSION and any(
                value is not None and (
                    new.get(name) is None
                    or (
                        name in HOST_MODEL_FIELDS | LEGACY_CPU_FIELDS
                        and old["version"] != new["version"] and new[name] != value
                    )
                )
                for name, value in old.items()
            ):
                raise HostStorageError("host settlement would discard a historical reading")
        _say_what_was_dropped(record, winner.row, dropped.row)
    return list(kept.values())


def _settle_run_shards[C: Contract | dict[str, Any]](
    files: Sequence[Sequence[StoredRow[C]]], key: tuple[str, ...]
) -> list[StoredRow[C]]:
    """Last filed numeric count, using original envelope order through every packing.

    A later unknown never erases a measurement. Retaining the original filing
    order makes settlement associative: a packing schedule cannot choose a
    different correction, nor can a compact file's own new clock promote it.
    """
    kept: dict[tuple[str, ...], StoredRow[C]] = {}

    def rank(held: StoredRow[C]) -> tuple[bool, int, str]:
        if held.provenance is None:
            raise ValueError("run-shards requires its original filing provenance")
        return (
            cast(RunShards, held.row).shards is not None,
            held.provenance.written_at_ms,
            held.provenance.file_id,
        )

    for rows in files:
        for held in rows:
            record = tuple(str(getattr(held.row, name)) for name in key)
            incumbent = kept.get(record)
            if incumbent is None or rank(held) > rank(incumbent):
                kept[record] = held
    return list(kept.values())


def settle_registered_rows(
    files: Sequence[Sequence[LedgerStoredRow]], key: tuple[str, ...], *, ledger: LedgerName,
    preserve_host_history: bool = False,
) -> list[LedgerStoredRow]:
    """Settle original-protocol rows, including dictionaries admitted by native judge contracts."""
    if paths.is_planner_ledger(ledger):
        raise ValueError(f"{ledger.value} rows require the TypeScript ledger owner")
    legacy_files: list[list[LedgerStoredRow]] = []
    for rows in files:
        original: list[LedgerStoredRow] = []
        for held in rows:
            if not isinstance(held, StoredRow):
                raise ValueError("original settlement requires its original stored identities")
            original.append(held)
        legacy_files.append(original)
    return list(settle_rows(legacy_files, key, preserve_host_history=preserve_host_history))


def load_current_rows[C: Contract](
    state_dir: Path,
    ledger: LedgerName,
    *,
    model: type[C],
    key: tuple[str, ...],
    days: Collection[str] | None = None,
) -> list[C]:
    """This ledger's current raw rows, oldest first, settled by `settle_rows`.

    `days` bounds the read to the days named, as `list_raw_files` does. Each
    file is read on its own, so one file this build cannot read costs the rows
    in it and never the rows in the files beside it.
    """
    stored: list[list[StoredRow[C]]] = []
    for held in list_raw_files(state_dir, ledger, days=days):
        try:
            stored.append(load_stored([held.path], model=model))
        except ValueError as refusal:
            _skip(state_dir, held.path, refusal)
    return [held.row for held in settle_rows(stored, key)]
