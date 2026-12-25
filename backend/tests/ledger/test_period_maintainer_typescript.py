"""Does Python read what the TypeScript period maintainer packs, and settle its rows as Python does?

The TypeScript `maintainLedgerPeriod` is given one period's source files by name and returns the compact file it staged
and the exact list of files that may go. Python writes those sources through its own door, settles and renders the same
period, and holds the two files to the same written path, deletion set, `content_sha256`, rows, columns, envelope keys
(all but the wall clock and the engine) and row groups. It then reads the TypeScript file back through Python. Python
readers read the TypeScript-packed files forever, so the two settlements must keep agreeing.
"""

from __future__ import annotations

import io
import json
import shutil
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

import pyarrow.parquet as pq
import pytest
from support.ledger import COMPACTION, writer_identity
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import ledger
from idhazh.contracts.base import ServerJob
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
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.seen import SeenRow
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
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

LEADS: Final = LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
FEEDS: Final = LedgerName.FEED_HEALTH
SHARDS: Final = LedgerName.RUN_SHARDS
SEEN: Final = LedgerName.SEEN
HOST: Final = LedgerName.HOST_FINGERPRINT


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


def stored(which: LedgerName, path: Path) -> list[ledger.LedgerStoredRow]:
    return ledger.load_registered_stored([path], ledger=which, model=ledger.door_contract(which))


def settled_rows(which: LedgerName, compact: Sequence[Path], raw: Sequence[Path]) -> list[ledger.LedgerStoredRow]:
    """The rows Python keeps: each day's raw files settle over that day's packed rows, and the days run in order."""
    days: dict[str, list[ledger.LedgerStoredRow]] = {}
    for path in compact:
        for row in stored(which, path):
            days.setdefault(row.day, []).append(row)
    late: dict[str, list[list[ledger.LedgerStoredRow]]] = {}
    for path in raw:
        rows = stored(which, path)
        late.setdefault(rows[0].day, []).append(rows)
    for day, files in late.items():
        days[day] = ledger.settle_registered_rows(
            [days.get(day, []), *files], ledger.door_key(which), ledger=which, preserve_host_history=True,
        )
    return [row for day in sorted(days) for row in days[day]]


def raw_files(root: Path, which: LedgerName, day: str) -> list[Path]:
    """One day's raw files in the order the door reads them, oldest first."""
    return [held.path for held in ledger.read_day_files(root / ledger.STATE_DIRNAME, which, day)]


def file_packed(
    root: Path, which: LedgerName, period: Period, covers: str, *,
    compact: Sequence[Path] = (), raw: Sequence[Path] = (),
) -> Path:
    """A compact file the Python door packed from these sources, which go: what a later period is built from."""
    path = ledger.persist_period(
        root / ledger.STATE_DIRNAME, settled_rows(which, compact, raw), model=ledger.door_contract(which),
        ledger=which, period=period, covers=covers, identity=COMPACTION, built_from=len(compact) + len(raw),
    )
    for source in (*compact, *raw):
        if source != path:
            source.unlink()
    return path


@dataclass(frozen=True)
class Case:
    """One period and the source files both sides pack it from, the raw files oldest first."""

    which: LedgerName
    period: Period
    covers: str
    root: Path
    raw: list[Path] = field(default_factory=list)
    compact: list[Path] = field(default_factory=list)
    most: int = 2000

    @property
    def state(self) -> Path:
        return self.root / ledger.STATE_DIRNAME

    @property
    def taken(self) -> list[Path]:
        return self.raw[: self.most]

    def relative(self, path: Path) -> str:
        return path.relative_to(self.root).as_posix()

    def python_file(self) -> bytes:
        """The period as Python renders it: a year one row group per month file, every other period settled whole."""
        model = ledger.door_contract(self.which)
        built_from = len(self.compact) + len(self.taken)
        if self.period is Period.YEARLY:
            return ledger.render_grouped_period(
                self.state, [stored(self.which, path) for path in self.compact], model=model, ledger=self.which,
                period=self.period, covers=self.covers, identity=COMPACTION, built_from=built_from,
            ).data
        return ledger.render_period(
            self.state, settled_rows(self.which, self.compact, self.taken), model=model, ledger=self.which,
            period=self.period, covers=self.covers, identity=COMPACTION, built_from=built_from,
        ).data


def lead(day: str, run: str, *, age_hours: float | None = None, revision: int = 10) -> SelectedTopStoryRow:
    return SelectedTopStoryRow(
        version=SelectedTopStoryRow.schema_version(), date=day, run_id=f"{day}-{run}", digest_revision=revision,
        digest_sha256="a" * 64, assembly_git_sha="b" * 40, algorithm="centroid-cluster-and-watchlist",
        algorithm_version="2026-12-05", selection_config_sha256="c" * 64, position=1, leads_selected=1,
        item_id="world-01", source_id="example-wire", cluster_anchor_item_id="world-01", score=1.5,
        shared_subject_term=0.0, multi_outlet_term=0.0, faithful_outlets_today=1, freshness=1.0,
        reason_kind="watchlist", from_yesterday=False, from_desk_fallback=False, age_hours=age_hours,
    )


def file_leads(root: Path, rows: list[SelectedTopStoryRow], run: str, *, attempt: int = 1, shard: int = 0) -> None:
    day = rows[0].date
    identity = writer_identity(f"{day}-{run}", attempt=attempt, shard=shard, job=ServerJob.PLAN)
    ledger.persist(root / ledger.STATE_DIRNAME, rows, ledger=LEADS, covers=day, identity=identity)


def raw_leads_day(root: Path, day: str) -> list[Path]:
    """Four raw files: a first attempt, its re-run, another unit, and a duplicate key with a cell the kept row lacks."""
    file_leads(root, [lead(day, "1", revision=10)], "1")
    file_leads(root, [lead(day, "1", revision=20)], "1", attempt=2)
    file_leads(root, [lead(day, "2", revision=30)], "2")
    file_leads(root, [lead(day, "2", revision=30, age_hours=2.0)], "2", shard=1)
    return raw_files(root, LEADS, day)


def case_day_first_wins(tmp: Path) -> Case:
    return Case(LEADS, Period.DAILY, DAY, tmp, raw_leads_day(tmp, DAY))


def case_day_cap(tmp: Path) -> Case:
    return Case(LEADS, Period.DAILY, DAY, tmp, raw_leads_day(tmp, DAY), most=2)


def case_day_with_existing_file(tmp: Path) -> Case:
    file_leads(tmp, [lead(DAY, "1", revision=10)], "1")
    existing = file_packed(tmp, LEADS, Period.DAILY, DAY, raw=raw_files(tmp, LEADS, DAY))
    file_leads(tmp, [lead(DAY, "1", revision=20)], "1", attempt=2)
    file_leads(tmp, [lead(DAY, "3", revision=40)], "3")
    return Case(LEADS, Period.DAILY, DAY, tmp, raw_files(tmp, LEADS, DAY), [existing])


def case_day_preference(tmp: Path) -> Case:
    def feed(outcome: FetchOutcome, at: str, shard: int) -> None:
        row = FeedHealthRow(run_id=f"{DAY}-1", date=DAY, feed_id="feed-a", checked_at=at, outcome=outcome, items=3)
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN, producer="stages.plan")
        ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=FEEDS, covers=DAY, identity=identity)

    feed(FetchOutcome.TRANSIENT, f"{DAY}T01:00:00Z", 0)
    feed(FetchOutcome.OK, f"{DAY}T02:00:00Z", 1)
    feed(FetchOutcome.OK, f"{DAY}T03:00:00Z", 2)
    return Case(FEEDS, Period.DAILY, DAY, tmp, raw_files(tmp, FEEDS, DAY))


def case_day_run_shards(tmp: Path) -> Case:
    def counted(shards: int | None, shard: int) -> None:
        row = RunShards(version=RunShards.schema_version(), date=DAY, run_id=f"{DAY}-1", shards=shards)
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN)
        ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=SHARDS, covers=DAY, identity=identity)

    counted(None, 0)
    counted(3, 1)
    counted(2, 2)
    return Case(SHARDS, Period.DAILY, DAY, tmp, raw_files(tmp, SHARDS, DAY))


def case_day_dateless(tmp: Path) -> Case:
    def seen(key: str, at: str, shard: int) -> None:
        row = SeenRow(version=SeenRow.schema_version(), url_key=key * 64, first_seen_at=at, first_seen_run=f"{DAY}-1")
        identity = writer_identity(f"{DAY}-1", shard=shard, job=ServerJob.PLAN, producer="stages.plan")
        ledger.persist(tmp / ledger.STATE_DIRNAME, [row], ledger=SEEN, covers=DAY, identity=identity)

    seen("a", f"{DAY}T01:00:00Z", 0)
    seen("b", f"{DAY}T01:00:00Z", 0)
    seen("a", f"{DAY}T02:00:00Z", 1)
    return Case(SEEN, Period.DAILY, DAY, tmp, raw_files(tmp, SEEN, DAY))


def two_day_files(tmp: Path) -> list[Path]:
    days = [file_packed(tmp, LEADS, Period.DAILY, DAY, raw=raw_leads_day(tmp, DAY))]
    file_leads(tmp, [lead(NEXT_DAY, "1")], "1")
    days.append(file_packed(tmp, LEADS, Period.DAILY, NEXT_DAY, raw=raw_files(tmp, LEADS, NEXT_DAY)))
    return days


def case_month(tmp: Path) -> Case:
    return Case(LEADS, Period.MONTHLY, MONTH, tmp, compact=two_day_files(tmp))


def case_reopened_month(tmp: Path) -> Case:
    month = file_packed(tmp, LEADS, Period.MONTHLY, MONTH, compact=two_day_files(tmp))
    file_leads(tmp, [lead(NEXT_DAY, "1", revision=50)], "1", attempt=2)
    file_leads(tmp, [lead(NEXT_DAY, "7", revision=60)], "7")
    return Case(LEADS, Period.MONTHLY, MONTH, tmp, raw_files(tmp, LEADS, NEXT_DAY), [month])


def case_year(tmp: Path) -> Case:
    months: list[Path] = []
    for number, day in ((1, "2026-01-05"), (2, "2026-02-11"), (3, "2026-03-30")):
        file_leads(tmp, [lead(day, str(number))], str(number))
        file_leads(tmp, [lead(day, str(number + 10))], str(number + 10))
        daily = file_packed(tmp, LEADS, Period.DAILY, day, raw=raw_files(tmp, LEADS, day))
        months.append(file_packed(tmp, LEADS, Period.MONTHLY, day[:7], compact=[daily]))
    return Case(LEADS, Period.YEARLY, "2026", tmp, compact=months)


# --- host fingerprints: every generation in one union layout ---

def host_writer(day: str, *, job: str | None, pipeline: str | None = None, task: str | None = None,
                attempt: int = 1) -> WriterIdentity:
    return WriterIdentity(
        run_id=f"{day}-1", attempt=attempt, job=job, shard=0, pipeline_name=pipeline, task_name=task,
        producer=HOST_FINGERPRINT_PRODUCER, git_sha=SHA,
    )


def host_hardware(state: Path, day: str, *, pipeline: str = "digest", task: str = "work",
                  job: str | None = "work") -> None:
    identity = host_writer(day, job=job, pipeline=pipeline, task=task)
    row = HostHardwareRow(
        version=HOST_HARDWARE_VERSION, date=day, run_id=identity.run_id, job=job, pipeline_name=pipeline,
        task_name=task, shard=0, measured_at=f"{day}T00:03:00Z", cpu_logical_processors=4,
        machine_memory_total_mib=16383.75,
    )
    ledger.persist(state, [row], ledger=HOST, covers=day, identity=identity)


def host_model(state: Path, day: str) -> None:
    identity = host_writer(day, job="work")
    row = HostFingerprintRow(
        version="2026-10-26", date=day, run_id=identity.run_id, job=identity.job, shard=0,
        measured_at=f"{day}T00:01:00Z", model_load_ms=123.5, server_prompt_tokens=321,
        server_prompt_seconds=1.25,
    )
    ledger.persist(state, [row], ledger=HOST, covers=day, identity=identity)


def host_archived(state: Path, day: str) -> None:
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


def host_raw(tmp: Path, day: str, *, mixed: bool) -> list[Path]:
    state = tmp / ledger.STATE_DIRNAME
    host_hardware(state, day)
    host_hardware(state, day, pipeline="alternate", job=None)
    host_hardware(state, day, task="inspect")
    if mixed:
        host_model(state, day)
        host_archived(state, day)
    return raw_files(tmp, HOST, day)


def case_host_day(tmp: Path, *, mixed: bool) -> Case:
    return Case(HOST, Period.DAILY, "2026-11-26", tmp, host_raw(tmp, "2026-11-26", mixed=mixed))


def case_host_month(tmp: Path, *, mixed: bool) -> Case:
    daily = file_packed(tmp, HOST, Period.DAILY, "2026-11-26", raw=host_raw(tmp, "2026-11-26", mixed=mixed))
    return Case(HOST, Period.MONTHLY, "2026-11", tmp, compact=[daily])


def case_host_year(tmp: Path, *, mixed: bool) -> Case:
    months: list[Path] = []
    for day in ("2026-11-26", "2026-12-01"):
        raw = host_raw(tmp, day, mixed=mixed and day == "2026-11-26")
        daily = file_packed(tmp, HOST, Period.DAILY, day, raw=raw)
        months.append(file_packed(tmp, HOST, Period.MONTHLY, day[:7], compact=[daily]))
    return Case(HOST, Period.YEARLY, "2026", tmp, compact=months)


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
def test_python_reads_what_typescript_packs_and_settles_it_alike(
    tmp_path: Path, make: Callable[[Path], Case]
) -> None:
    case = make(tmp_path)
    python_bytes = case.python_file()

    answer = run_typescript(case)

    assert answer["status"] == "written", answer
    target = answer["target_path"]
    assert target == case.relative(ledger.compact_path(case.state, case.which, case.period, case.covers))
    assert set(answer["delete_paths"]) == {case.relative(path) for path in [*case.compact, *case.taken]} - {target}
    assert answer["carried_over"] is (len(case.raw) > case.most)
    python_file = describe(python_bytes)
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
    python_place.write_bytes(python_bytes)
    theirs = ledger.load_registered_stored([python_place], ledger=case.which, model=model)
    assert [(held.identity, held.row) for held in ours] == [(held.identity, held.row) for held in theirs]
