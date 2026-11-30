"""Which uncompacted daily Parquet snapshots and manifest belong on the live telemetry branch?

A pure, read-only builder over `state/compact/` and bounded tail folders of
`state/raw/`. It runs no Git commands and never modifies or deletes anything
under `state/`.

For every ledger marked `publish_to_data_explorer: true` with grain
`raw-and-compact` in `config/ledgers.json`, this module:

1. Reads the three compact indexes (`daily.json`, `monthly.json`, `yearly.json`)
   to compute `compact_through` (the newest covered UTC day, or `None` when
   never compacted).
2. Computes the exact bounded candidate UTC days strictly after `compact_through`
   up to `today`, capped to the newest `ledger.live_max_tail_days` days
   (Guardrail #12: only those exact `state/raw/<prefix>/<YYYY>/<MM>/<DD>/`
   folders are inspected; `state/raw/` is never walked).
3. Settles each non-empty candidate day into a daily Parquet file written under
   `<output_dir>/state/live/<prefix>/<YYYY>/<MM>/<DD>.parquet`, delegating
   TypeScript planner ledgers to `planner_maintenance.maintain_period` in an
   isolated temporary directory so source files are never touched.
4. Emits `<output_dir>/state/live/index.json` validated through `LiveIndex`,
   listing only ledgers with at least one settled live day.

Every date is a UTC calendar day (`YYYY-MM-DD`) and every instant is UTC
(CLAUDE.md section 2).
"""

from __future__ import annotations

import hashlib
import logging
import re
import stat
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Final

from idhazh import atomic_write, config, month_partition
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.base import ServerJob, StalePayloadError
from idhazh.contracts.file_envelope import Format, Period, WriterIdentity
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain, LedgerEntry, LedgersConfig
from idhazh.contracts.live_index import LiveDayEntry, LiveIndex, LiveLedgerRecord
from idhazh.ledger import keys, paths, raw_files
from idhazh.ledger.host_storage import HostStorageError
from idhazh.ledger.persist import LedgerStoredRow, load_registered_stored, render_period
from idhazh.ledger.planner_maintenance import (
    PlannerMaintenanceRefusalError,
    PlannerPeriodResult,
    maintain_period,
)

#: Tier folder under `state/` holding the live index and daily Parquet files.
LIVE_DIRNAME: Final = "live"
#: Path segments from `<output_dir>` and the live branch root to the live tier (`state/live`).
LIVE_ROOT_PARTS: Final = (paths.STATE_DIRNAME, LIVE_DIRNAME)
#: Filename of the validated live manifest at `<output_dir>/state/live/index.json`.
LIVE_INDEX_FILENAME: Final = "index.json"
#: POSIX relative path of the live manifest inside `<output_dir>` and on the live branch.
LIVE_INDEX_RELPATH: Final = "/".join((*LIVE_ROOT_PARTS, LIVE_INDEX_FILENAME))
#: Producer tag recorded in the Parquet footer envelope of live Python snapshots.
LIVE_PRODUCER: Final = "ledger.live_snapshot"
#: Self-telemetry ledger excluded from snapshot change diffs and packed totals to avoid loops.
SELF_TELEMETRY_LEDGER: Final = LedgerName.LIVE_TELEMETRY_RUNS
#: Filename grammar for native TypeScript planner raw files (`<uuidv8>.parquet`).
_PLANNER_RAW_FILENAME: Final = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.parquet$"
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class LiveSnapshotFile:
    """One settled daily Parquet file written inside `<output_dir>/state/live/`."""

    relpath: str
    ledger: LedgerName
    covers: str
    rows: int
    bytes: int
    file_sha256: str
    content_sha256: str
    set_aside: int


@dataclass(frozen=True, slots=True)
class LiveSnapshotResult:
    """Validated `LiveIndex` manifest and every daily Parquet file built beside it."""

    index: LiveIndex
    index_path: Path
    files: tuple[LiveSnapshotFile, ...]
    consented_ledger_count: int = 0
    failed_ledger_count: int = 0
    set_aside_count: int = 0


@dataclass(frozen=True, slots=True)
class _DaySettlement:
    """Outcome of settling one candidate raw day, preserving partial-fault counters."""

    data: bytes | None
    rows: int
    content_sha256: str
    set_aside: int
    failed: bool = False


def parquet_content_sha256(data: bytes) -> str | None:
    """Read `content_sha256` from a Parquet file's footer metadata without reading rows."""
    from idhazh.ledger import parquet

    with parquet.open_bytes(data) as opened:
        metadata = parquet.envelope_metadata(opened.metadata.metadata)
    digest = metadata.get(b"content_sha256")
    if digest is None:
        return None
    return digest.decode("ascii")


def live_day_relpath(prefix: Sequence[str], day: str) -> str:
    """POSIX relative path under `<output_dir>` for one ledger's live daily Parquet file."""
    return "/".join((*LIVE_ROOT_PARTS, *prefix, day[:4], day[5:7], f"{day[8:10]}.parquet"))


def _parse_today(today: date | str | None) -> date:
    """Resolve `today` as a canonical UTC calendar date."""
    if today is None:
        return datetime.now(UTC).date()
    if isinstance(today, datetime):
        return today.astimezone(UTC).date()
    if isinstance(today, date):
        return today
    parsed = date.fromisoformat(today)
    if parsed.isoformat() != today:
        raise ValueError(f"today {today!r} is not a canonical YYYY-MM-DD UTC date")
    return parsed


def _format_utc_timestamp(instant: datetime | None) -> str:
    """Format a UTC instant to whole-second ISO-8601 with trailing `Z`."""
    resolved = datetime.now(UTC) if instant is None else instant.astimezone(UTC)
    return resolved.strftime("%Y-%m-%dT%H:%M:%SZ")


def compact_through_for_ledger(
    state_dir: Path,
    ledger_name: LedgerName,
    *,
    registry: paths.DoorRegistry | None = None,
) -> str | None:
    """Newest compacted UTC calendar day (`YYYY-MM-DD`) across daily/monthly/yearly indexes.

    Reads only the three named index files under `state/compact/<prefix>/index/`.
    Returns `None` when no compact index records any covered period or expiry.
    """
    covers_by_period: dict[Period, list[str]] = {period: [] for period in Period}
    expired_through: str | None = None
    for period in Period:
        index_path = paths.compact_index_path(state_dir, ledger_name, period, registry=registry)
        if not index_path.is_file():
            continue
        try:
            index = CompactIndex.read(index_path)
        except (ValueError, StalePayloadError) as refusal:
            logger.warning(
                "live snapshot ignored unreadable compact index ledger=%s period=%s reason=%s",
                ledger_name.value,
                period.value,
                refusal,
            )
            continue
        if (index.ledger, index.period) != (ledger_name, period):
            logger.warning(
                "live snapshot ignored mismatched compact index ledger=%s period=%s",
                ledger_name.value,
                period.value,
            )
            continue
        covers_by_period[period] = [entry.covers for entry in index.period_entries]
        if period is Period.YEARLY:
            expired_through = index.expired_through

    yearly = max(
        [*covers_by_period[Period.YEARLY], *([] if expired_through is None else [expired_through])],
        default=None,
    )
    monthly = max(
        [*covers_by_period[Period.MONTHLY], *([] if yearly is None else [f"{yearly}-12"])],
        default=None,
    )
    return max(
        [
            *covers_by_period[Period.DAILY],
            *([] if monthly is None else [month_partition.day_bounds(monthly, monthly)[1]]),
        ],
        default=None,
    )


def candidate_live_days(
    *,
    today: date,
    compact_through: str | None,
    max_tail_days: int,
) -> list[str]:
    """Bounded UTC candidate days strictly after `compact_through` up to `today`, ascending.

    Capped to at most the newest `max_tail_days` UTC calendar days ending on `today`.
    """
    if max_tail_days < 1:
        raise ValueError("max_tail_days must be at least 1")
    window_start = today - timedelta(days=max_tail_days - 1)
    if compact_through is not None:
        after_compact = date.fromisoformat(compact_through) + timedelta(days=1)
        start = max(window_start, after_compact)
    else:
        start = window_start
    if start > today:
        return []
    span = (today - start).days + 1
    return [(start + timedelta(days=offset)).isoformat() for offset in range(span)]


def _settle_python_day(
    state_dir: Path,
    ledger_name: LedgerName,
    day: str,
    *,
    registry: paths.DoorRegistry,
) -> _DaySettlement | None:
    """Settle one candidate raw day for a Python-owned ledger into Parquet bytes.

    Returns `_DaySettlement` with bytes or partial-fault counts, or `None` when
    the day folder has no files and no unreadable entries.
    """
    folder = raw_files.read_registered_day_folder(state_dir, ledger_name, day, registry=registry)
    if not folder.files and not folder.unreadable:
        return None
    set_aside = len(folder.unreadable)
    for bad_path, reason in folder.unreadable:
        logger.warning(
            "live snapshot skipped unreadable raw entry ledger=%s day=%s name=%s reason=%s",
            ledger_name.value,
            day,
            bad_path.name,
            reason,
        )
    if not folder.files:
        return _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)

    model = keys.door_contract(ledger_name)
    key = keys.door_key(ledger_name)
    taken: list[tuple[raw_files.RawFile, list[LedgerStoredRow]]] = []
    for held in folder.files:
        try:
            rows = load_registered_stored([held.path], ledger=ledger_name, model=model)
        except ValueError as refusal:
            logger.warning(
                "live snapshot skipped unreadable raw file ledger=%s day=%s name=%s reason=%s",
                ledger_name.value,
                day,
                held.path.name,
                refusal,
            )
            set_aside += 1
            continue
        taken.append((held, rows))

    if not taken:
        return (
            _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)
            if set_aside > 0
            else None
        )

    try:
        settled = raw_files.settle_registered_rows(
            [rows for _held, rows in taken],
            key,
            ledger=ledger_name,
            preserve_host_history=True,
        )
    except (ValueError, HostStorageError) as refusal:
        logger.warning(
            "live snapshot skipped day that failed settlement ledger=%s day=%s reason=%s",
            ledger_name.value,
            day,
            refusal,
        )
        return _DaySettlement(
            data=None, rows=0, content_sha256="", set_aside=set_aside, failed=True
        )
    if not settled:
        return (
            _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)
            if set_aside > 0
            else None
        )

    latest_written_at_ms = max(held.envelope.written_at_ms for held, _rows in taken)
    latest_git_sha = taken[-1][0].envelope.identity.git_sha
    identity = WriterIdentity(
        run_id=f"{day}-0",
        attempt=1,
        job=ServerJob.RUN_TASKS,
        shard=0,
        producer=LIVE_PRODUCER,
        git_sha=latest_git_sha,
    )
    try:
        built = render_period(
            state_dir,
            settled,
            model=model,
            ledger=ledger_name,
            period=Period.DAILY,
            covers=day,
            identity=identity,
            built_from=len(taken),
            fmt=Format.PARQUET,
            registry=registry,
            written_at_ms=latest_written_at_ms,
        )
    except (ValueError, HostStorageError) as refusal:
        logger.warning(
            "live snapshot skipped day that failed rendering ledger=%s day=%s reason=%s",
            ledger_name.value,
            day,
            refusal,
        )
        return _DaySettlement(
            data=None, rows=0, content_sha256="", set_aside=set_aside, failed=True
        )
    content_digest = parquet_content_sha256(built.data)
    if content_digest is None:
        raise ValueError(
            f"rendered live parquet for {ledger_name.value} {day} lacks content_sha256"
        )
    return _DaySettlement(
        data=built.data, rows=built.rows, content_sha256=content_digest, set_aside=set_aside
    )


def _run_planner_maintenance_isolated(
    ledger_name: LedgerName,
    prefix: Sequence[str],
    day: str,
    candidate_files: Sequence[Path],
) -> PlannerPeriodResult:
    """Copy exact raw files into an isolated temp root with no compact tier and settle them."""
    with tempfile.TemporaryDirectory(prefix="idhazh-live-planner-") as temp_name:
        temp_repo = Path(temp_name)
        staged_day = temp_repo.joinpath(
            paths.STATE_DIRNAME,
            paths.RAW_DIRNAME,
            *prefix,
            day[:4],
            day[5:7],
            day[8:10],
        )
        staged_day.mkdir(parents=True, exist_ok=True)
        for src in candidate_files:
            (staged_day / src.name).write_bytes(src.read_bytes())
        return maintain_period(
            temp_repo,
            ledger_name,
            "daily",
            day,
            max_raw_files_per_period=len(candidate_files),
        )


def _settle_planner_day(
    state_dir: Path,
    entry: LedgerEntry,
    day: str,
    *,
    registry: paths.DoorRegistry,
) -> _DaySettlement | None:
    """Settle one candidate raw day for a TypeScript planner ledger into Parquet bytes.

    Copies only that day's candidate raw files into an isolated temporary
    directory without any `state/compact/` files (`existing_compact=None`), so
    source raw files are never modified or deleted. Unreadable files increment
    `set_aside` while readable files still settle.
    """
    day_folder = paths.raw_root(state_dir, entry.name, registry=registry).joinpath(
        day[:4], day[5:7], day[8:10]
    )
    if not day_folder.is_dir():
        return None

    candidates: list[Path] = []
    set_aside = 0
    for member in sorted(day_folder.iterdir()):
        if member.name == "index.json":
            continue
        info = member.lstat()
        if (
            stat.S_ISLNK(info.st_mode)
            or not stat.S_ISREG(info.st_mode)
            or _PLANNER_RAW_FILENAME.fullmatch(member.name) is None
        ):
            logger.warning(
                "live snapshot skipped non-raw planner entry ledger=%s day=%s name=%s",
                entry.name.value,
                day,
                member.name,
            )
            set_aside += 1
            continue
        candidates.append(member)

    if not candidates:
        return (
            _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)
            if set_aside > 0
            else None
        )

    result: PlannerPeriodResult | None = None
    try:
        result = _run_planner_maintenance_isolated(entry.name, entry.prefix, day, candidates)
    except PlannerMaintenanceRefusalError as refusal:
        if len(candidates) == 1:
            logger.warning(
                "live snapshot skipped unreadable planner raw file ledger=%s day=%s name=%s "
                "reason=%s",
                entry.name.value,
                day,
                candidates[0].name,
                refusal.reason,
            )
            return _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside + 1)
        valid: list[Path] = []
        single_result: PlannerPeriodResult | None = None
        for candidate in candidates:
            try:
                probed = _run_planner_maintenance_isolated(
                    entry.name, entry.prefix, day, [candidate]
                )
            except PlannerMaintenanceRefusalError as item_refusal:
                logger.warning(
                    "live snapshot skipped unreadable planner raw file ledger=%s day=%s "
                    "name=%s reason=%s",
                    entry.name.value,
                    day,
                    candidate.name,
                    item_refusal.reason,
                )
                set_aside += 1
                continue
            valid.append(candidate)
            single_result = probed
        if not valid:
            return _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)
        result = (
            single_result
            if len(valid) == 1
            else _run_planner_maintenance_isolated(entry.name, entry.prefix, day, valid)
        )

    if (
        result is None
        or result.status != "written"
        or result.data is None
        or result.row_count < 1
    ):
        return (
            _DaySettlement(data=None, rows=0, content_sha256="", set_aside=set_aside)
            if set_aside > 0
            else None
        )
    content_digest = result.content_sha256 or parquet_content_sha256(result.data)
    if content_digest is None:
        raise ValueError(
            f"rendered planner live parquet for {entry.name.value} {day} lacks content_sha256"
        )
    return _DaySettlement(
        data=result.data, rows=result.row_count, content_sha256=content_digest, set_aside=set_aside
    )


def build_live_snapshot(
    *,
    state_dir: Path,
    output_dir: Path,
    config_dir: Path = config.DEFAULT_CONFIG_DIR,
    today: date | str | None = None,
    generated_at: datetime | None = None,
    max_tail_days: int | None = None,
) -> LiveSnapshotResult:
    """Build uncompacted daily Parquet snapshots and `state/live/index.json` under `output_dir`.

    Never modifies or deletes any file under `state_dir`. Only inspects the
    three compact indexes and at most `max_tail_days` exact raw day folders per
    consented `raw-and-compact` ledger (Guardrail #12).
    """
    ledgers_config = LedgersConfig.from_json(
        (config_dir / paths.REGISTRY_FILENAME).read_text(encoding="utf-8")
    )
    app_config = AppConfig.from_json((config_dir / "idhazh.json").read_text(encoding="utf-8"))
    resolved_tail_days = (
        app_config.ledger.live_max_tail_days if max_tail_days is None else max_tail_days
    )
    if resolved_tail_days < 1:
        raise ValueError("max_tail_days must be at least 1")
    resolved_today = _parse_today(today)
    generated_at_utc = _format_utc_timestamp(generated_at)

    registry = paths.registry_entries(ledgers_config)
    consented = sorted(
        (
            held
            for family in ledgers_config.families
            for held in family.ledgers
            if held.publish_to_data_explorer and held.grain is Grain.RAW_AND_COMPACT
        ),
        key=lambda held: held.name.value,
    )

    records: dict[LedgerName, LiveLedgerRecord] = {}
    built_files: list[LiveSnapshotFile] = []
    consented_ledger_count = sum(
        1 for entry in consented if entry.name is not SELF_TELEMETRY_LEDGER
    )
    failed_ledgers: set[LedgerName] = set()
    total_set_aside = 0

    with paths.use_registry(registry):
        for entry in consented:
            watermark = compact_through_for_ledger(state_dir, entry.name, registry=registry)
            days = candidate_live_days(
                today=resolved_today,
                compact_through=watermark,
                max_tail_days=resolved_tail_days,
            )
            day_entries: list[LiveDayEntry] = []
            for day in days:
                settled = (
                    _settle_planner_day(state_dir, entry, day, registry=registry)
                    if paths.is_planner_ledger(entry.name)
                    else _settle_python_day(state_dir, entry.name, day, registry=registry)
                )
                if settled is None:
                    continue
                if entry.name is not SELF_TELEMETRY_LEDGER:
                    total_set_aside += settled.set_aside
                    if settled.failed:
                        failed_ledgers.add(entry.name)
                if settled.data is None:
                    continue
                data = settled.data
                row_count = settled.rows
                content_digest = settled.content_sha256
                set_aside = settled.set_aside
                relpath = live_day_relpath(entry.prefix, day)
                target = output_dir.joinpath(*relpath.split("/"))
                atomic_write.write_atomic_bytes(target, data)
                file_digest = hashlib.sha256(data).hexdigest()
                day_entries.append(
                    LiveDayEntry(
                        covers=day,
                        rows=row_count,
                        bytes=len(data),
                        file_sha256=file_digest,
                        set_aside=set_aside,
                    )
                )
                built_files.append(
                    LiveSnapshotFile(
                        relpath=relpath,
                        ledger=entry.name,
                        covers=day,
                        rows=row_count,
                        bytes=len(data),
                        file_sha256=file_digest,
                        content_sha256=content_digest,
                        set_aside=set_aside,
                    )
                )
            if day_entries:
                records[entry.name] = LiveLedgerRecord(
                    compact_through=watermark,
                    days=day_entries,
                )

    index = LiveIndex(
        version=LiveIndex.schema_version(),
        generated_at_utc=generated_at_utc,
        max_tail_days=resolved_tail_days,
        ledgers=records,
    )
    index_path = output_dir.joinpath(*LIVE_ROOT_PARTS, LIVE_INDEX_FILENAME)
    atomic_write.write_atomic_bytes(index_path, index.to_json().encode("utf-8"))
    return LiveSnapshotResult(
        index=index,
        index_path=index_path,
        files=tuple(built_files),
        consented_ledger_count=consented_ledger_count,
        failed_ledger_count=len(failed_ledgers),
        set_aside_count=total_set_aside,
    )
