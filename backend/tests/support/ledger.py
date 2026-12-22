"""Seed publication and ledger fixtures through production writers."""

from __future__ import annotations

import itertools
import json
import subprocess
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any, Final

from idhazh import ledger
from idhazh.contracts.base import Contract, ServerJob
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.file_envelope import (
    HOST_FINGERPRINT_PRODUCER,
    Format,
    Period,
    RowIdentity,
    WriterIdentity,
)
from idhazh.contracts.host_fingerprint import HostFingerprintRow
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.evals import writer as eval_writer
from idhazh.ledger import paths
from support.paths import REPO_ROOT

SEED_COMMIT: Final = "0" * 40
_SEED_CALLS: Final = itertools.count(1)


def seed_native_judge_raw(
    state: Path, which: LedgerName, rows: Sequence[dict[str, Any]], *,
    identity: WriterIdentity, registry: paths.DoorRegistry | None = None,
) -> list[Path]:
    """Write bounded judge fixture rows through their real native schema and Parquet writer."""
    writer = (REPO_ROOT / "packages/ledger-file-writer/src/index.ts").as_uri()
    common = REPO_ROOT / "packages/common-contracts/src/similarity-judge"
    script = (
        f"import {{ persistLedger }} from {json.dumps(writer)};\n"
        f"import {{ SimilarityPairRowSchema, PAIR_ROW_VERSION }} from {json.dumps((common / 'pair-row.ts').as_uri())};\n"
        f"import {{ SimilarityThresholdStoredRowSchema, THRESHOLD_ROW_VERSION }} from {json.dumps((common / 'threshold-row.ts').as_uri())};\n"
        "const input = JSON.parse(await Bun.stdin.text());\n"
        "input.rowContract = input.ledger === 'pair-verdicts'\n"
        " ? { schema: SimilarityPairRowSchema, schemaVersion: PAIR_ROW_VERSION }\n"
        " : { schema: SimilarityThresholdStoredRowSchema, schemaVersion: THRESHOLD_ROW_VERSION };\n"
        "const result = await persistLedger(input);\n"
        "if (result.status !== 'written') throw new Error('No judge fixture written');\n"
        "console.log(JSON.stringify(result.files.map(file => file.path)));"
    )
    request = {
        "ledger": which.value, "rows": list(rows), "outputRoot": str(state),
        "writerContext": identity.model_dump(mode="json"),
        "registryEntry": {
            "name": which.value, "family": "content-similarity-judge",
            "grain": "raw-and-compact", "lifecycle_status": "active",
            "prefix": list(paths.door_folders(which, registry=registry)),
        },
        "ledgerSettings": {
            "format": Format.PARQUET.value, "compression_raw": "snappy", "compression_compact": "zstd",
        },
        "period": {"tier": "raw", "covers": rows[0]["date"]},
    }
    completed = subprocess.run(
        ["bun", "-e", script], cwd=REPO_ROOT, input=json.dumps(request),
        capture_output=True, text=True, encoding="utf-8", check=False,
    )
    if completed.returncode:
        raise ValueError(f"native judge fixture write refused: {completed.stderr}")
    return [state / value for value in json.loads(completed.stdout)]

#: The producer name saved first-sight and feed-health rows carry from the retired Python plan stage.
PLAN_PRODUCER: Final = "stages.plan"

#: The writer a compact file names: a compaction, not the rows' own writers.
COMPACTION: Final = WriterIdentity(
    run_id="2026-09-28-1",
    attempt=1,
    job=ServerJob.RUN_TASKS,
    shard=0,
    producer="gardener.tasks.compaction",
    git_sha=SEED_COMMIT,
)


def seed_publication_inventory(public_root: Path) -> None:
    """Initialize a new publication fixture tree."""
    from idhazh.contracts.publication_inventory import PublicationInventory
    from idhazh.publication import initialize_inventory

    initialize_inventory(
        public_root,
        seed=PublicationInventory(version=PublicationInventory.schema_version(), dates=[]),
    )


def record_fixture_day(public_root: Path, day: str, *, items: int = 0) -> None:
    """Register a test-written digest day."""
    from idhazh.publication import record_files

    if not (public_root / "publication.json").exists():
        seed_publication_inventory(public_root)
    name = f"digest/{day.replace('-', '/')}/digest.json"
    record_files(public_root, dates=[day], paths=[name], item_counts={name: items})


def writer_identity(
    run_id: str,
    *,
    attempt: int = 1,
    job: ServerJob = ServerJob.ASSEMBLE,
    shard: int = 0,
    producer: str = "tests.conftest",
) -> WriterIdentity:
    return WriterIdentity(
        run_id=run_id,
        attempt=attempt,
        job=job,
        shard=shard,
        producer=producer,
        git_sha=SEED_COMMIT,
    )


def _item_health_key(row: ItemHealthRow) -> tuple[str, ...]:
    return tuple(str(getattr(row, name)) for name in ledger.ITEM_HEALTH_KEY)


def seed_item_health(state_dir: Path, date: str, rows: Iterable[ItemHealthRow]) -> int:
    """Add rows through the real writer, preserving the first row for each existing key."""
    pending = list(rows)
    days = {date, *(row.date for row in pending)}
    held = {
        _item_health_key(row)
        for row in ledger.load_days(state_dir, LedgerName.ITEM_HEALTH, days, model=ItemHealthRow)
    }
    kept: list[ItemHealthRow] = []
    for row in pending:
        key = _item_health_key(row)
        if key in held:
            continue
        held.add(key)
        kept.append(row)
    if not kept:
        return 0
    filed = ledger.persist(
        state_dir,
        kept,
        ledger=LedgerName.ITEM_HEALTH,
        covers=date,
        identity=writer_identity(f"{date}-1", producer=f"tests.conftest:seed-{next(_SEED_CALLS)}"),
    )
    return len(kept) if filed else 0


def seed_host_fingerprint(
    state_dir: Path, rows: Iterable[HostFingerprintRow], *, attempt: int = 1
) -> int:
    """Write each job's rows under its own identity so later attempts replace earlier ones."""
    by_job: dict[tuple[str, ServerJob, int], list[HostFingerprintRow]] = {}
    for row in rows:
        if row.job is None:
            raise ValueError("this history fixture requires legacy job identities")
        by_job.setdefault((row.run_id, ServerJob(row.job), row.shard), []).append(row)
    filed = 0
    for (run_id, job, shard), held in by_job.items():
        if ledger.persist(
            state_dir,
            held,
            ledger=LedgerName.HOST_FINGERPRINT,
            covers=held[0].date,
            identity=writer_identity(
                run_id, attempt=attempt, job=job, shard=shard, producer=HOST_FINGERPRINT_PRODUCER
            ),
        ):
            filed += len(held)
    return filed


def seed_feed_health(
    state_dir: Path,
    date: str,
    rows: Iterable[FeedHealthRow],
    *,
    run_id: str | None = None,
    attempt: int = 1,
    job: ServerJob = ServerJob.PLAN,
    shard: int = 0,
) -> int:
    recorded = list(rows)
    filed = ledger.persist(
        state_dir,
        recorded,
        ledger=LedgerName.FEED_HEALTH,
        covers=date,
        identity=writer_identity(
            run_id if run_id is not None else f"{date}-1",
            attempt=attempt,
            job=job,
            shard=shard,
            producer=PLAN_PRODUCER,
        ),
    )
    return len(recorded) if filed else 0


def seed_scores(
    state_dir: Path,
    rows: Iterable[EvalRow],
    *,
    run_id: str,
    attempt: int = 1,
    job: ServerJob = ServerJob.ASSEMBLE,
    shard: int = 0,
) -> int:
    return eval_writer.file_measurements(
        state_dir,
        rows,
        identity=writer_identity(run_id, attempt=attempt, job=job, shard=shard),
    )


def seed_raw_rows(
    state_dir: Path,
    which: LedgerName,
    rows: Sequence[Contract],
    *,
    covers: str,
    run_id: str,
    producer: str,
    job: ServerJob = ServerJob.SAVE_COUNCIL_RESULTS,
) -> list[Path]:
    """One raw file of these rows, through the door, under the identity of the run that filed them."""
    return list(
        ledger.persist(
            state_dir,
            list(rows),
            ledger=which,
            covers=covers,
            identity=writer_identity(run_id, job=job, producer=producer),
        )
    )


def seed_compact_period[C: Contract](
    state_dir: Path,
    which: LedgerName,
    model: type[C],
    period: Period,
    covers: str,
    rows: Sequence[tuple[str, str, C]],
    *,
    producer: str,
    job: ServerJob = ServerJob.SAVE_COUNCIL_RESULTS,
) -> Path:
    """One compact period file, written through the door the way the compaction writes it.

    Each row comes with the day it covers and the run that filed it, which is the identity its
    raw file gave it and a compact file keeps.
    """
    stored = [
        ledger.StoredRow(
            identity=RowIdentity(
                ledger=which,
                covers=day,
                run_id=run_id,
                attempt=1,
                job=job,
                shard=0,
                unit_id=str(
                    ledger.unit_id(
                        ledger=which, covers=day, run_id=run_id, job=job, shard=0, producer=producer
                    )
                ),
            ),
            row=row,
        )
        for day, run_id, row in rows
    ]
    return ledger.persist_period(
        state_dir,
        stored,
        model=model,
        ledger=which,
        period=period,
        covers=covers,
        identity=COMPACTION,
        built_from=len(stored),
    )


def seed_compact_index(
    state_dir: Path, which: LedgerName, period: Period, entries: Sequence[CompactEntry]
) -> Path:
    """One period's index naming these entries, written whole."""
    index = CompactIndex.from_period_entries(
        ledger=which, period=period, entries=list(entries)
    )
    path = ledger.compact_index_path(state_dir, which, period)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(index.to_json().encode("ascii"))
    return path
