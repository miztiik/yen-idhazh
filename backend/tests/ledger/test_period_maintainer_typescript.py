"""Does the TypeScript period maintainer pack one period as Python's single-period pack does, and does Python read the file?

The Python Gardener packs a day (`_take`), a month (`_close`), a reopened month (`reopen`) and a year (`_pack`) from the
files its listing names. The TypeScript `maintainLedgerPeriod` is given those same files by name and returns the compact
file it staged and the exact list of files that may go. This test runs both over one tree the real Python door wrote,
and holds them to the same deletion set, written path, `content_sha256`, rows, columns, envelope keys (all but the wall
clock and the engine) and row groups. It then reads the TypeScript file back through Python.

It outlives the Python Gardener: Python readers read the TypeScript-packed files forever, and the two settlements must
keep agreeing.
"""

from __future__ import annotations

import io
import json
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

import pyarrow.parquet as pq
import pytest
from support.ledger import COMPACTION, writer_identity
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.feed_health import FeedHealthRow, FetchOutcome
from idhazh.contracts.file_envelope import (
    HOST_FINGERPRINT_PRODUCER,
    Compression,
    FileEnvelope,
    Period,
    RowIdentity,
    Tier,
    WriterIdentity,
)
from idhazh.contracts.host_fingerprint import (
    HOST_HARDWARE_VERSION,
    HostFingerprintRow,
    HostHardwareRow,
    LegacyHostFingerprintRow,
)
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.ledger_index import CompactEntry
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.seen import SeenRow
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.gardener.file_listing import FileListing
from idhazh.gardener.tasks import _daily_period, _monthly_period, _reopened_month, _yearly_period
from idhazh.gardener.tasks._compact_tree import CompactTree, Stop
from idhazh.ledger import json_lines, parquet
from idhazh.ledger.persist import file_columns

pytestmark = [pytest.mark.contract, pytest.mark.slow]

PACKAGE: Final = REPO_ROOT / "packages" / "ledger-file-writer"
PINNED_MS: Final = 1_766_275_200_000
SHA: Final = "2" * 40
DAY: Final = "2026-12-01"
NEXT_DAY: Final = "2026-12-02"
MONTH: Final = "2026-12"
STAGING: Final = ".maintenance-staging"
#: What a file says that depends on the clock or the engine and so cannot be the same in two implementations.
VOLATILE: Final = frozenset({"written_at_ms", "file_id", "writer", "writer_version"})

PRUNES: Final = LedgerName.VISUAL_PRUNES
FEEDS: Final = LedgerName.FEED_HEALTH
SHARDS: Final = LedgerName.RUN_SHARDS
SEEN: Final = LedgerName.SEEN
HOST: Final = LedgerName.HOST_FINGERPRINT


def policy_of(which: LedgerName, **changed: Any) -> CompactionPolicy:
    held = CompactionPolicy.model_validate_json(read_text(CONFIG_DIR / "gardener" / f"compact-{which.value}.json"))
    return held.model_copy(update=changed)


def registry_entry(which: LedgerName) -> dict[str, Any]:
    registry = LedgersConfig.from_json((CONFIG_DIR / "ledgers.json").read_text(encoding="utf-8"))
    for family in registry.families:
        for entry in family.ledgers:
            if entry.name == which.value:
                return {
                    "name": entry.name, "grain": entry.grain, "prefix": entry.prefix,
                    "family": family.name, "lifecycle_status": family.lifecycle_status,
                }
    raise LookupError(which)


@dataclass
class Case:
    """One period, its tree as the real Python door left it, and the Python pack that decides it."""

    which: LedgerName
    period: Period
    covers: str
    root: Path
    tree: CompactTree
    pack: Callable[[], object]
    raw: list[Path]
    compact: list[Path] = field(default_factory=list)
    most: int = 2000
    carried: bool = False

    @property
    def state(self) -> Path:
        return self.root / ledger.STATE_DIRNAME

    def relative(self, path: Path) -> str:
        return path.relative_to(self.root).as_posix()


def tree_of(
    root: Path, which: LedgerName, held: list[Path], *,
    daily: dict[str, CompactEntry] | None = None, monthly: dict[str, CompactEntry] | None = None,
) -> CompactTree:
    return CompactTree(
        state_dir=root / ledger.STATE_DIRNAME, ledger=which,
        listing=FileListing.from_disk(root, ["state"], paths=held),
        daily=daily or {}, monthly=monthly or {}, yearly={}, raw_days=[],
    )


def entry_of(day_or_month: str, path: Path, rows: int) -> CompactEntry:
    return CompactEntry(covers=day_or_month, rows=rows, bytes=path.stat().st_size)


def land(tree: CompactTree, period: Period, covers: str) -> Path:
    """What a pass does with the file its pack decided: it goes to its place and the sources go."""
    tree.finish()
    tree.apply()
    path = ledger.compact_path(tree.state_dir, tree.ledger, period, covers)
    assert path.is_file()
    return path


def pack_day(case_root: Path, which: LedgerName, raw: list[Path], day: str, *, most: int = 2000,
             existing: list[Path] | None = None) -> Path:
    """A day file as the Python packer makes it: the fixture every later period is built from."""
    held = [*raw, *(existing or [])]
    daily = {day: entry_of(day, existing[0], 1)} if existing else {}
    tree = tree_of(case_root, which, held, daily=daily)
    tree.name_days([day])
    assert _daily_period._take(
        tree, policy_of(which, max_raw_files_per_period=most), day, model=ledger.door_contract(which),
        key=ledger.door_key(which), identity=COMPACTION,
    ) is None
    return land(tree, Period.DAILY, day)


def prune(day: str, run: str, *, oldest_kept: str | None = None, size: int = 10) -> VisualPruneRow:
    return VisualPruneRow(
        version=VisualPruneRow.schema_version(), date=day, run_id=f"{day}-{run}", policy_months=-1,
        max_deletes_per_run=200, dry_run=True, candidates_found=0, deleted=0, skipped_by_fuse=0,
        fuse_tripped=False, bytes_reclaimed=0, oldest_kept=oldest_kept, payload_bytes_before=size,
        payload_bytes_after=size,
    )


def file_prunes(root: Path, rows: list[VisualPruneRow], run: str, *, attempt: int = 1, shard: int = 0) -> Path:
    day = rows[0].date
    identity = writer_identity(f"{day}-{run}", attempt=attempt, shard=shard, job=ServerJob.PLAN)
    (path,) = ledger.persist(root / ledger.STATE_DIRNAME, rows, ledger=PRUNES, covers=day, identity=identity)
    return path


def raw_prunes_day(root: Path, day: str) -> list[Path]:
    """Four raw files: a first attempt, its re-run, another unit, and a duplicate key with a cell the kept row lacks."""
    return [
        file_prunes(root, [prune(day, "1", size=10)], "1"),
        file_prunes(root, [prune(day, "1", size=20)], "1", attempt=2),
        file_prunes(root, [prune(day, "2", size=30)], "2"),
        file_prunes(root, [prune(day, "2", size=30, oldest_kept="2026-11-01")], "2", shard=1),
    ]


def case_day_first_wins(tmp: Path) -> Case:
    raw = raw_prunes_day(tmp, DAY)
    tree = tree_of(tmp, PRUNES, raw)
    tree.name_days([DAY])
    return Case(PRUNES, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(PRUNES), DAY, model=ledger.door_contract(PRUNES), key=ledger.door_key(PRUNES),
        identity=COMPACTION), raw)


def case_day_cap(tmp: Path) -> Case:
    raw = raw_prunes_day(tmp, DAY)
    tree = tree_of(tmp, PRUNES, raw)
    tree.name_days([DAY])
    return Case(PRUNES, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(PRUNES, max_raw_files_per_period=2), DAY, model=ledger.door_contract(PRUNES),
        key=ledger.door_key(PRUNES), identity=COMPACTION), raw, most=2, carried=True)


def case_day_with_existing_file(tmp: Path) -> Case:
    existing = pack_day(tmp, PRUNES, [file_prunes(tmp, [prune(DAY, "1", size=10)], "1")], DAY)
    late = [
        file_prunes(tmp, [prune(DAY, "1", size=20)], "1", attempt=2),
        file_prunes(tmp, [prune(DAY, "3", size=40)], "3"),
    ]
    tree = tree_of(tmp, PRUNES, [existing, *late], daily={DAY: entry_of(DAY, existing, 1)})
    tree.name_days([DAY])
    return Case(PRUNES, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(PRUNES), DAY, model=ledger.door_contract(PRUNES), key=ledger.door_key(PRUNES),
        identity=COMPACTION), late, [existing])


def case_day_preference(tmp: Path) -> Case:
    def feed(outcome: FetchOutcome, at: str, shard: int) -> Path:
        row = FeedHealthRow(run_id=f"{DAY}-1", date=DAY, feed_id="feed-a", checked_at=at, outcome=outcome, items=3)
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN, producer="stages.plan")
        (path,) = ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=FEEDS, covers=DAY, identity=identity)
        return path

    raw = [
        feed(FetchOutcome.TRANSIENT, f"{DAY}T01:00:00Z", 0), feed(FetchOutcome.OK, f"{DAY}T02:00:00Z", 1),
        feed(FetchOutcome.OK, f"{DAY}T03:00:00Z", 2),
    ]
    tree = tree_of(tmp, FEEDS, raw)
    tree.name_days([DAY])
    return Case(FEEDS, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(FEEDS), DAY, model=ledger.door_contract(FEEDS), key=ledger.door_key(FEEDS),
        identity=COMPACTION), raw)


def case_day_run_shards(tmp: Path) -> Case:
    def counted(shards: int | None, shard: int) -> Path:
        row = RunShards(version=RunShards.schema_version(), date=DAY, run_id=f"{DAY}-1", shards=shards)
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN)
        (path,) = ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=SHARDS, covers=DAY, identity=identity)
        return path

    raw = [counted(None, 0), counted(3, 1), counted(2, 2)]
    tree = tree_of(tmp, SHARDS, raw)
    tree.name_days([DAY])
    return Case(SHARDS, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(SHARDS), DAY, model=ledger.door_contract(SHARDS), key=ledger.door_key(SHARDS),
        identity=COMPACTION), raw)


def case_day_dateless(tmp: Path) -> Case:
    def seen(key: str, at: str, shard: int) -> Path:
        row = SeenRow(version=SeenRow.schema_version(), url_key=key * 64, first_seen_at=at, first_seen_run=f"{DAY}-1")
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN, producer="stages.plan")
        (path,) = ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=SEEN, covers=DAY, identity=identity)
        return path

    raw = [seen("a", f"{DAY}T01:00:00Z", 0), seen("b", f"{DAY}T01:00:00Z", 0), seen("a", f"{DAY}T02:00:00Z", 1)]
    tree = tree_of(tmp, SEEN, raw)
    tree.name_days([DAY])
    return Case(SEEN, Period.DAILY, DAY, tmp, tree, lambda: _daily_period._take(
        tree, policy_of(SEEN), DAY, model=ledger.door_contract(SEEN), key=ledger.door_key(SEEN),
        identity=COMPACTION), raw)


def two_day_files(tmp: Path) -> tuple[Path, Path]:
    return (
        pack_day(tmp, PRUNES, raw_prunes_day(tmp, DAY), DAY),
        pack_day(tmp, PRUNES, [file_prunes(tmp, [prune(NEXT_DAY, "1")], "1")], NEXT_DAY),
    )


def case_month(tmp: Path) -> Case:
    one, two = two_day_files(tmp)
    daily = {DAY: entry_of(DAY, one, 3), NEXT_DAY: entry_of(NEXT_DAY, two, 1)}
    tree = tree_of(tmp, PRUNES, [one, two], daily=daily)
    tree.name_months([MONTH])
    return Case(PRUNES, Period.MONTHLY, MONTH, tmp, tree, lambda: _monthly_period._close(
        tree, MONTH, model=ledger.door_contract(PRUNES), identity=COMPACTION), [], [one, two])


def case_reopened_month(tmp: Path) -> Case:
    one, two = two_day_files(tmp)
    daily = {DAY: entry_of(DAY, one, 3), NEXT_DAY: entry_of(NEXT_DAY, two, 1)}
    closing = tree_of(tmp, PRUNES, [one, two], daily=daily)
    closing.name_months([MONTH])
    assert _monthly_period._close(closing, MONTH, model=ledger.door_contract(PRUNES), identity=COMPACTION) == ()
    month = land(closing, Period.MONTHLY, MONTH)
    late = [
        file_prunes(tmp, [prune(NEXT_DAY, "1", size=50)], "1", attempt=2),
        file_prunes(tmp, [prune(NEXT_DAY, "7", size=60)], "7"),
    ]
    tree = tree_of(tmp, PRUNES, [month, *late], monthly={MONTH: entry_of(MONTH, month, 4)})
    return Case(PRUNES, Period.MONTHLY, MONTH, tmp, tree, lambda: _reopened_month.reopen(
        tree, MONTH, most=2000, model=ledger.door_contract(PRUNES), key=ledger.door_key(PRUNES),
        identity=COMPACTION), late, [month])


def case_year(tmp: Path) -> Case:
    months: dict[str, Path] = {}
    entries: dict[str, CompactEntry] = {}
    for number, day in ((1, "2026-01-05"), (2, "2026-02-11"), (3, "2026-03-30")):
        month = day[:7]
        daily = pack_day(tmp, PRUNES, [file_prunes(tmp, [prune(day, str(number))], str(number)),
                                       file_prunes(tmp, [prune(day, str(number + 10))], str(number + 10))], day)
        tree = tree_of(tmp, PRUNES, [daily], daily={day: entry_of(day, daily, 2)})
        tree.name_months([month])
        assert _monthly_period._close(tree, month, model=ledger.door_contract(PRUNES), identity=COMPACTION) == ()
        months[month] = land(tree, Period.MONTHLY, month)
        entries[month] = entry_of(month, months[month], 2)
    tree = tree_of(tmp, PRUNES, list(months.values()), monthly=entries)
    tree.name_years(["2026"])
    return Case(PRUNES, Period.YEARLY, "2026", tmp, tree, lambda: _yearly_period._pack(
        tree, "2026", identity=COMPACTION), [], list(months.values()))


# --- host fingerprints: every generation in one union layout ---

def host_writer(day: str, *, job: str | None, pipeline: str | None = None, task: str | None = None,
                attempt: int = 1) -> WriterIdentity:
    return WriterIdentity(
        run_id=f"{day}-1", attempt=attempt, job=job, shard=0, pipeline_name=pipeline, task_name=task,
        producer=HOST_FINGERPRINT_PRODUCER, git_sha=SHA,
    )


def host_hardware(state: Path, day: str, *, pipeline: str = "digest", task: str = "work",
                  job: str | None = "work") -> Path:
    identity = host_writer(day, job=job, pipeline=pipeline, task=task)
    row = HostHardwareRow(
        version=HOST_HARDWARE_VERSION, date=day, run_id=identity.run_id, job=job, pipeline_name=pipeline,
        task_name=task, shard=0, measured_at=f"{day}T00:03:00Z", cpu_logical_processors=4,
        machine_memory_total_mib=16383.75,
    )
    (path,) = ledger.persist(state, [row], ledger=HOST, covers=day, identity=identity)
    return path


def host_model(state: Path, day: str) -> Path:
    identity = host_writer(day, job="work")
    row = HostFingerprintRow(
        version="2026-10-26", date=day, run_id=identity.run_id, job=identity.job, shard=0,
        measured_at=f"{day}T00:01:00Z", model_load_ms=123.5, server_prompt_tokens=321,
        server_prompt_seconds=1.25,
    )
    (path,) = ledger.persist(state, [row], ledger=HOST, covers=day, identity=identity)
    return path


def host_archived(state: Path, day: str) -> Path:
    import hashlib

    identity = host_writer(day, job="assemble")
    row = LegacyHostFingerprintRow(
        version="2026-09-20", date=day, run_id=identity.run_id, job=ServerJob.ASSEMBLE, shard=0,
        measured_at=f"{day}T00:02:00Z", cores=2, threads=4, mhz_at_probe=2750.0, mhz_max=3100.0,
    )
    unit = ledger.unit_id(
        ledger=HOST, covers=day, run_id=identity.run_id, job=identity.job, shard=0, producer=identity.producer,
    )
    written_at_ms = 1795651320000
    file_id = ledger.file_id(unit=unit, attempt=1, written_at_ms=written_at_ms)
    stamped = RowIdentity(
        ledger=HOST, covers=day, run_id=identity.run_id, attempt=1, job="assemble", shard=0, unit_id=str(unit),
    )
    cells = stamped.model_dump(mode="json") | row.model_dump(mode="json")
    envelope = FileEnvelope(
        version=FileEnvelope.schema_version(), row_schema_version=row.version, tier=Tier.RAW, ledger=HOST,
        covers=day, written_at_ms=written_at_ms, identity=identity, unit_id=unit, file_id=file_id,
        content_sha256=hashlib.sha256(json_lines.rows_bytes([cells])).hexdigest(), writer="idhazh.ledger.parquet",
        writer_version=parquet.engine_version(), compression=Compression.NONE,
    )
    path = ledger.raw_path(state, HOST, day, file_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(parquet.render(
        file_columns(LegacyHostFingerprintRow), [cells], envelope=envelope.as_metadata(),
        compression=envelope.compression,
    ))
    return path


def host_raw(tmp: Path, day: str, *, mixed: bool) -> list[Path]:
    state = tmp / ledger.STATE_DIRNAME
    raw = [
        host_hardware(state, day), host_hardware(state, day, pipeline="alternate", job=None),
        host_hardware(state, day, task="inspect"),
    ]
    if mixed:
        raw.extend([host_model(state, day), host_archived(state, day)])
    return raw


def case_host_day(tmp: Path, *, mixed: bool) -> Case:
    raw = host_raw(tmp, "2026-11-26", mixed=mixed)
    tree = tree_of(tmp, HOST, raw)
    tree.name_days(["2026-11-26"])
    return Case(HOST, Period.DAILY, "2026-11-26", tmp, tree, lambda: _daily_period._take(
        tree, policy_of(HOST), "2026-11-26", model=ledger.door_contract(HOST), key=ledger.door_key(HOST),
        identity=COMPACTION), raw)


def host_months(tmp: Path, *, mixed: bool) -> dict[str, Path]:
    months: dict[str, Path] = {}
    for day in ("2026-11-26", "2026-12-01"):
        daily = pack_day(tmp, HOST, host_raw(tmp, day, mixed=mixed and day == "2026-11-26"), day)
        tree = tree_of(tmp, HOST, [daily], daily={day: entry_of(day, daily, 3)})
        tree.name_months([day[:7]])
        assert _monthly_period._close(tree, day[:7], model=ledger.door_contract(HOST), identity=COMPACTION) == ()
        months[day[:7]] = land(tree, Period.MONTHLY, day[:7])
    return months


def case_host_month(tmp: Path, *, mixed: bool) -> Case:
    day = "2026-11-26"
    daily = pack_day(tmp, HOST, host_raw(tmp, day, mixed=mixed), day)
    tree = tree_of(tmp, HOST, [daily], daily={day: entry_of(day, daily, 3)})
    tree.name_months([day[:7]])
    return Case(HOST, Period.MONTHLY, day[:7], tmp, tree, lambda: _monthly_period._close(
        tree, day[:7], model=ledger.door_contract(HOST), identity=COMPACTION), [], [daily])


def case_host_year(tmp: Path, *, mixed: bool) -> Case:
    months = host_months(tmp, mixed=mixed)
    entries = {month: entry_of(month, path, 3) for month, path in months.items()}
    tree = tree_of(tmp, HOST, list(months.values()), monthly=entries)
    tree.name_years(["2026"])
    return Case(HOST, Period.YEARLY, "2026", tmp, tree, lambda: _yearly_period._pack(
        tree, "2026", identity=COMPACTION), [], list(months.values()))


CASES: Final[dict[str, Callable[[Path], Case]]] = {
    "day first wins, a re-run and a dropped cell": case_day_first_wins,
    "day capped at two raw files": case_day_cap,
    "day with its own file and late raw files": case_day_with_existing_file,
    "day by a preference": case_day_preference,
    "day by the last numeric run-shards count": case_day_run_shards,
    "day of rows with no date cell": case_day_dateless,
    "month of day files": case_month,
    "reopened month": case_reopened_month,
    "year of month files": case_year,
    "host day, hardware only": lambda tmp: case_host_day(tmp, mixed=False),
    "host day, every generation": lambda tmp: case_host_day(tmp, mixed=True),
    "host month, every generation": lambda tmp: case_host_month(tmp, mixed=True),
    "host year, hardware only": lambda tmp: case_host_year(tmp, mixed=False),
    "host year, every generation": lambda tmp: case_host_year(tmp, mixed=True),
}


def run_typescript(case: Case) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to exercise the TypeScript period maintainer"
    (case.root / STAGING).mkdir(exist_ok=True)
    request = {
        "ledger": case.which.value, "root": str(case.root), "registry": registry_entry(case.which),
        "settings": {"format": "parquet", "compression_raw": "snappy", "compression_compact": "zstd"},
        "period": case.period.value, "covers": case.covers,
        "sources": {"raw": [case.relative(path) for path in case.raw],
                    "compact": [case.relative(path) for path in case.compact]},
        "maxRawFiles": case.most, "writer": COMPACTION.model_dump(mode="json"), "stagingRoot": STAGING,
        "nowMs": PINNED_MS,
    }
    completed = subprocess.run(
        [bun, "run", "test/run-period-maintainer.ts"], cwd=PACKAGE, input=json.dumps(request),
        capture_output=True, text=True, timeout=300, check=False,
    )
    assert completed.returncode == 0, completed.stderr
    answer: dict[str, Any] = json.loads(completed.stdout)
    return answer


@dataclass(frozen=True)
class Described:
    """One compact file, as any reader of Parquet sees it."""

    rows: list[dict[str, Any]]
    #: Each column's Arrow type. Two types are the same when `equals` says so, as the published-columns gate asks it: a
    #: list's element name and item nullability are not part of that answer.
    columns: dict[str, Any]
    envelope: dict[str, str]
    group_rows: list[int]
    content_sha256: str


def describe(data: bytes) -> Described:
    metadata, rows = parquet.read(data)
    file = pq.ParquetFile(io.BytesIO(data))
    envelope = FileEnvelope.from_metadata(metadata).as_metadata()
    return Described(
        rows=rows,
        columns={field.name: field.type for field in file.schema_arrow},
        envelope={key.decode(): value.decode() for key, value in envelope.items() if key.decode() not in VOLATILE},
        group_rows=[file.metadata.row_group(index).num_rows for index in range(file.metadata.num_row_groups)],
        content_sha256=FileEnvelope.from_metadata(metadata).content_sha256,
    )


def same_columns(left: Described, right: Described) -> bool:
    return left.columns.keys() == right.columns.keys() and all(
        left.columns[name].equals(right.columns[name]) for name in left.columns
    )


@pytest.mark.parametrize("make", list(CASES.values()), ids=list(CASES))
def test_typescript_packs_a_period_as_python_does_and_python_reads_it(tmp_path: Path, make: Callable[[Path], Case]) -> None:
    case = make(tmp_path)
    stop = case.pack()
    writes = {case.relative(change.path): change.data for change in case.tree.changes if change.data is not None}
    deletes = {case.relative(change.path) for change in case.tree.changes if change.data is None}
    carried = isinstance(stop, Stop) and stop.because is StopReason.CEILING

    answer = run_typescript(case)

    assert answer["status"] == "written", answer
    target = answer["target_path"]
    assert set(writes) == {target}
    assert set(answer["delete_paths"]) == deletes
    assert answer["carried_over"] is carried
    python_file = describe(writes[target] or b"")
    typescript_bytes = (case.root / answer["output_path"]).read_bytes()
    typescript_file = describe(typescript_bytes)
    assert typescript_file.content_sha256 == python_file.content_sha256 == answer["content_sha256"]
    assert typescript_file.rows == python_file.rows
    assert same_columns(typescript_file, python_file)
    assert typescript_file.envelope == python_file.envelope
    assert answer["row_count"] == len(python_file.rows)
    if case.period is Period.YEARLY:
        assert typescript_file.group_rows == python_file.group_rows
    assert sum(typescript_file.group_rows) == sum(python_file.group_rows) == len(python_file.rows)

    # Python reads what the TypeScript maintainer wrote, from the place it belongs, as it reads its own.
    readback = tmp_path / "readback"
    place = readback / target
    place.parent.mkdir(parents=True)
    place.write_bytes(typescript_bytes)
    model = ledger.door_contract(case.which)
    ours = ledger.load_registered_stored([place], ledger=case.which, model=model)
    (python_place := readback / "python" / target).parent.mkdir(parents=True)
    python_place.write_bytes(writes[target] or b"")
    theirs = ledger.load_registered_stored([python_place], ledger=case.which, model=model)
    assert [(held.identity, held.row) for held in ours] == [(held.identity, held.row) for held in theirs]
