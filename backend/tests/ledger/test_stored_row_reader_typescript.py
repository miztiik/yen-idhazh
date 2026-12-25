"""Does the TypeScript stored-row reader return the rows Python's door reads from the same files?"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.council_run_record import CouncilRunRecord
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
from idhazh.contracts.task_performance import TASK_PERFORMANCE_VERSION, TaskPerformanceRow
from idhazh.ledger import json_lines, parquet
from idhazh.ledger.persist import LedgerStoredRow, file_columns

pytestmark = [pytest.mark.contract, pytest.mark.slow]

DAY: Final = "2026-11-26"
SHA: Final = "2" * 40
PACKER = WriterIdentity(
    run_id="2027-04-07-1", attempt=1, job=ServerJob.RUN_TASKS, shard=0,
    producer="gardener.compaction", git_sha=SHA,
)
# The identity cells a host row never declares for itself: the door stamps them from the writer.
HOST_WRITER_CELLS: Final = {"ledger", "covers", "attempt", "unit_id"}


def _typescript_reads(state: Path, name: LedgerName, files: list[Path]) -> dict[str, Any]:
    registry = LedgersConfig.from_json((CONFIG_DIR / "ledgers.json").read_text(encoding="utf-8"))
    family, held = next(
        (family, held) for family in registry.families for held in family.ledgers
        if held.name == name.value
    )
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the stored-row reader"
    completed = subprocess.run(
        [bun, "run", "test/print-stored-ledger-rows.ts"],
        cwd=REPO_ROOT / "packages" / "ledger-file-writer",
        input=json.dumps({
            "state": str(state),
            "registration": {
                "name": held.name, "grain": held.grain, "prefix": held.prefix,
                "family": family.name, "lifecycle_status": family.lifecycle_status,
            },
            "paths": [path.relative_to(state).as_posix() for path in files],
        }),
        capture_output=True, text=True, timeout=300, check=False,
    )
    assert completed.returncode == 0, completed.stderr
    reply: dict[str, Any] = json.loads(completed.stdout)
    return reply


def _same(left: object, right: object) -> bool:
    """Equal values of equal kinds: a Boolean is never a number, and 1 and 1.0 are one number."""
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    if isinstance(left, int | float) and isinstance(right, int | float):
        return left == right
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(_same(left[key], right[key]) for key in left)
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(_same(a, b) for a, b in zip(left, right, strict=True))
    return type(left) is type(right) and left == right


def _stored_cells(held: LedgerStoredRow, *, host: bool) -> dict[str, Any]:
    if host:
        assert held.original_host_cells is not None
        return {k: v for k, v in held.original_host_cells.items() if k not in HOST_WRITER_CELLS}
    assert not isinstance(held.row, dict)
    return held.row.model_dump(mode="json")


def _assert_both_read_the_same(
    state: Path, name: LedgerName, files: list[Path], model: Any, *, host: bool = False,
) -> dict[str, Any]:
    reply = _typescript_reads(state, name, files)
    assert len(reply["files"]) == len(files)
    for entry, path in zip(reply["files"], files, strict=True):
        assert entry["ok"], f"{path.name} was refused: {entry.get('reason')}"
        python = ledger.load_registered_stored([path], ledger=name, model=model)
        assert len(entry["rows"]) == len(python), path.name
        for typescript, held in zip(entry["rows"], python, strict=True):
            assert _same(typescript["identity"], held.identity.model_dump(mode="json")), path.name
            assert _same(typescript["row"], _stored_cells(held, host=host)), path.name
    return reply


def _task_row(task: str, version: str) -> TaskPerformanceRow:
    return TaskPerformanceRow.model_validate({
        "version": version, "date": DAY, "run_id": f"{DAY}-8", "pipeline_name": "council",
        "task_name": task, "shard": 2, "task_kind": "model-serving", "outcome": "success",
        "subject_id": "judge", "llamacpp:prompt_tokens_total": 3,
        "llamacpp:prompt_seconds_total": 0.5, "llamacpp:n_tokens_max": 1927,
    })


def test_a_hybrid_task_performance_row_reads_as_python_reads_it(tmp_path: Path) -> None:
    """A repack stamps the file with the current schema while the row keeps the version it was written under."""
    state = tmp_path / ledger.STATE_DIRNAME
    task = LedgerName.TASK_PERFORMANCE
    rows = [_task_row("serve-judge", "2026-11-30"), _task_row("serve-other", TASK_PERFORMANCE_VERSION)]
    raws = [
        path for row in rows for path in ledger.persist(
            state, [row], ledger=task, covers=DAY,
            identity=WriterIdentity(
                run_id=row.run_id, attempt=1, job=None, shard=2, pipeline_name=row.pipeline_name,
                task_name=row.task_name, producer="tests.stored-reader", git_sha=SHA,
            ),
        )
    ]
    compact = ledger.persist_period(
        state, ledger.load_stored(raws, model=TaskPerformanceRow), model=TaskPerformanceRow,
        ledger=task, period=Period.DAILY, covers=DAY, identity=PACKER, built_from=len(raws),
    )
    held = ledger.load_stored([compact], model=TaskPerformanceRow)
    assert ledger.read_envelope(compact).row_schema_version == TASK_PERFORMANCE_VERSION
    assert [stored.row.version for stored in held] == ["2026-11-30", TASK_PERFORMANCE_VERSION]
    _assert_both_read_the_same(state, task, [*raws, compact], TaskPerformanceRow)


def _host_writer(job: str | None, pipeline: str | None, task: str | None) -> WriterIdentity:
    return WriterIdentity(
        run_id=f"{DAY}-1", attempt=1, job=job, shard=0, pipeline_name=pipeline, task_name=task,
        producer=HOST_FINGERPRINT_PRODUCER, git_sha=SHA,
    )


def _archived_legacy_host_file(state: Path) -> Path:
    identity = _host_writer("assemble", None, None)
    row = LegacyHostFingerprintRow(
        version="2026-09-20", date=DAY, run_id=identity.run_id, job=ServerJob.ASSEMBLE, shard=0,
        measured_at=f"{DAY}T00:02:00Z", cores=2, threads=4, mhz_at_probe=2750.0, mhz_max=3100.0,
    )
    host = LedgerName.HOST_FINGERPRINT
    unit = ledger.unit_id(
        ledger=host, covers=DAY, run_id=identity.run_id, job=identity.job, shard=0,
        producer=identity.producer,
    )
    written_at_ms = 1795651320000
    file_id = ledger.file_id(unit=unit, attempt=1, written_at_ms=written_at_ms)
    cells = RowIdentity(
        ledger=host, covers=DAY, run_id=identity.run_id, attempt=1, job="assemble", shard=0,
        unit_id=str(unit),
    ).model_dump(mode="json") | row.model_dump(mode="json")
    envelope = FileEnvelope(
        version=FileEnvelope.schema_version(), row_schema_version=row.version, tier=Tier.RAW,
        ledger=host, covers=DAY, written_at_ms=written_at_ms, identity=identity, unit_id=unit,
        file_id=file_id, content_sha256=hashlib.sha256(json_lines.rows_bytes([cells])).hexdigest(),
        writer="idhazh.ledger.parquet", writer_version=parquet.engine_version(),
        compression=Compression.NONE,
    )
    path = ledger.raw_path(state, host, DAY, file_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(parquet.render(
        file_columns(LegacyHostFingerprintRow), [cells], envelope=envelope.as_metadata(),
        compression=envelope.compression,
    ))
    return path


def test_host_generations_and_their_union_layout_read_as_python_reads_them(tmp_path: Path) -> None:
    state = tmp_path / ledger.STATE_DIRNAME
    host = LedgerName.HOST_FINGERPRINT
    hardware_identity = _host_writer(None, "digest", "work")
    (hardware,) = ledger.persist(
        state,
        [HostHardwareRow(
            version=HOST_HARDWARE_VERSION, date=DAY, run_id=hardware_identity.run_id, job=None,
            pipeline_name="digest", task_name="work", shard=0, measured_at=f"{DAY}T00:03:00Z",
            cpu_logical_processors=4, machine_memory_total_mib=16383.75,
        )],
        ledger=host, covers=DAY, identity=hardware_identity,
    )
    retained_identity = _host_writer("work", None, None)
    (retained,) = ledger.persist(
        state,
        [HostFingerprintRow(
            version="2026-10-26", date=DAY, run_id=retained_identity.run_id, job="work", shard=0,
            measured_at=f"{DAY}T00:01:00Z", model_load_ms=123.5, server_prompt_tokens=321,
            server_prompt_seconds=1.25,
        )],
        ledger=host, covers=DAY, identity=retained_identity,
    )
    raws = [hardware, retained, _archived_legacy_host_file(state)]
    union = ledger.persist_period(
        state, ledger.load_stored(raws, model=HostFingerprintRow), model=HostFingerprintRow,
        ledger=host, period=Period.DAILY, covers=DAY, identity=PACKER, built_from=len(raws),
    )
    reply = _assert_both_read_the_same(state, host, [*raws, union], HostFingerprintRow, host=True)
    # Only the hardware capture is in the current layout; every other generation is older.
    assert [entry["migrated"] for entry in reply["files"]] == [False, True, True, True]


def test_an_old_layout_python_wrote_reads_by_column_name(tmp_path: Path) -> None:
    """Dropping a column is what a layout older than the current contract looks like on disk."""
    state = tmp_path / ledger.STATE_DIRNAME
    council = LedgerName.COUNCIL_RUN_RECORDS
    identity = WriterIdentity(
        run_id=f"{DAY}-5", attempt=1, job=ServerJob.SAVE_COUNCIL_RESULTS, shard=0,
        producer="council.session", git_sha=SHA,
    )
    row = CouncilRunRecord.model_validate({
        "version": "2026-10-11", "date": DAY, "run_id": identity.run_id, "judge_id": "tenant-a",
        "evaluation_step": "select_judge_work", "work_part_count": 0, "outcome": "completed",
        "started_at": f"{DAY}T01:00:00Z", "seconds_spent": 1.5,
    })
    (raw,) = ledger.persist(state, [row], ledger=council, covers=DAY, identity=identity)
    metadata, cells = parquet.read(raw.read_bytes())
    older = [{k: v for k, v in held.items() if k != "refused_ledger"} for held in cells]
    raw.write_bytes(parquet.render(
        tuple(column for column in file_columns(CouncilRunRecord) if column.name != "refused_ledger"),
        older,
        envelope={
            **metadata,
            b"content_sha256": hashlib.sha256(json_lines.rows_bytes(older)).hexdigest().encode("ascii"),
        },
        compression=Compression.SNAPPY,
    ))
    assert ledger.load([raw], model=CouncilRunRecord) == [row]
    reply = _assert_both_read_the_same(state, council, [raw], CouncilRunRecord)
    assert reply["files"][0]["migrated"] is True
    versions = {entry.version for entry in CouncilRunRecord.__changelog__}
    assert set(reply["council_versions"]) == versions
