"""Does Python read what the TypeScript chunked compact writer writes, and write the same index bytes?"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from datetime import date
from pathlib import Path
from typing import Any, Final

import pyarrow.parquet as pq
import pytest
from support.ledger import COMPACTION
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import ledger
from idhazh.contracts import AppConfig
from idhazh.contracts.file_envelope import Period, RowIdentity, Tier
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.task_performance import (
    TASK_PERFORMANCE_VERSION,
    TaskCgroupReading,
    TaskPerformanceRow,
)
from idhazh.ledger import json_lines, parquet

pytestmark = pytest.mark.contract

LEDGER: Final = LedgerName.TASK_PERFORMANCE
WRITER_PACKAGE: Final = REPO_ROOT / "packages" / "ledger-file-writer"
PRODUCER: Final = "tests.task-performance"
PINNED_MS: Final = 1_766_275_200_000


def run_bun(script: str, *arguments: str, payload: object) -> Any:
    """One small bun script of the TypeScript writer package, fed JSON on stdin; its JSON answer."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to exercise the TypeScript ledger writer"
    completed = subprocess.run(
        [bun, "run", script, *arguments],
        cwd=WRITER_PACKAGE,
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr
    return json.loads(completed.stdout)


def task_rows() -> list[dict[str, Any]]:
    """Valid task-performance rows over three months: flat cells, a list of structs and a struct."""
    window = {"work_window": "ready-work"}
    worker = {"role": "digest-worker", "slot": 0, "cpu_time_ms": 0, "rss_peak_sampled_kib": None}
    cpu_only = dict.fromkeys(TaskCgroupReading.model_fields) | {
        "usage_usec": 0, "memory_reason": "configured_off",
    }
    rows: list[dict[str, Any]] = []
    for index, day in enumerate((
        "2026-01-05", "2026-01-20", "2026-01-31", "2026-02-11", "2026-02-12", "2026-03-30",
    )):
        row: dict[str, Any] = {
            "version": TASK_PERFORMANCE_VERSION, "date": day, "run_id": f"{day}-1",
            "pipeline_name": "digest", "task_name": "work", "shard": index % 2,
            "task_kind": "workflow-task", "outcome": "success", "elapsed_ms": 100 + index,
        }
        if index % 3 == 1:
            row |= window | {
                "started_at": f"{day}T00:00:00Z", "finished_at": f"{day}T00:00:01Z",
                "process_measurements": [worker], "process_inventory_coverage": "partial",
            }
        if index % 3 == 2:
            row |= window | {
                "started_at": f"{day}T00:00:00Z", "finished_at": f"{day}T00:00:01Z",
                "task_cgroup": cpu_only,
            }
        rows.append(row)
    return rows


def identity_of(row: dict[str, Any]) -> RowIdentity:
    day = row["date"]
    return RowIdentity(
        ledger=LEDGER, covers=day, run_id=row["run_id"], attempt=1, job=None,
        pipeline_name=row["pipeline_name"], task_name=row["task_name"], shard=row["shard"],
        unit_id=str(ledger.unit_id(
            ledger=LEDGER.value, covers=day, run_id=row["run_id"], shard=row["shard"],
            producer=PRODUCER, pipeline_name=row["pipeline_name"], task_name=row["task_name"],
        )),
    )


@pytest.fixture(scope="module")
def typescript_year(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """One yearly file the TypeScript writer wrote, a row group a month, with what it was given."""
    registry = LedgersConfig.from_json((CONFIG_DIR / "ledgers.json").read_text(encoding="utf-8"))
    family = next(held for held in registry.families if held.name == LEDGER.value)
    (entry,) = family.ledgers
    settings = AppConfig.from_json((CONFIG_DIR / "idhazh.json").read_text(encoding="utf-8")).ledger
    rows = task_rows()
    months = sorted({row["date"][:7] for row in rows})
    state = tmp_path_factory.mktemp("typescript-year") / ledger.STATE_DIRNAME
    receipt = run_bun(
        "test/write-chunked-compact-year.ts", str(state),
        payload={
            "nowMs": PINNED_MS,
            "period": {"tier": "compact", "period": "yearly", "covers": "2026", "builtFrom": len(rows)},
            "writerContext": COMPACTION.model_dump(mode="json"),
            "registryEntry": {
                "name": entry.name, "grain": entry.grain, "prefix": entry.prefix,
                "family": family.name, "lifecycle_status": family.lifecycle_status,
            },
            "ledgerSettings": settings.model_dump(
                mode="json", include={"format", "compression_raw", "compression_compact"}
            ),
            "chunks": [{
                "label": month,
                "rows": [
                    {"identity": identity_of(row).model_dump(mode="json"), "row": row}
                    for row in rows if row["date"].startswith(month)
                ],
            } for month in months],
        },
    )
    return {"path": state.joinpath(*receipt["file"]["path"].split("/")), "receipt": receipt,
            "rows": rows, "months": months}


def test_python_reads_a_typescript_year_with_a_row_group_a_month(
    typescript_year: dict[str, Any],
) -> None:
    path: Path = typescript_year["path"]
    rows: list[dict[str, Any]] = typescript_year["rows"]
    receipt = typescript_year["receipt"]
    assert receipt["rowGroups"] == 3
    held = ledger.load_stored([path], model=TaskPerformanceRow)
    assert [one.identity for one in held] == [identity_of(row) for row in rows]
    assert [one.row.model_dump(mode="json") for one in held] == [
        TaskPerformanceRow.model_validate(row).model_dump(mode="json") for row in rows
    ]
    envelope = ledger.read_envelope(path)
    assert (envelope.tier, envelope.period, envelope.covers) == (Tier.COMPACT, Period.YEARLY, "2026")
    assert envelope.ledger is LEDGER
    assert envelope.writer == "idhazh_typescript.ledger.parquet"
    assert envelope.built_from == len(rows)
    assert envelope.identity.producer == COMPACTION.producer
    assert ledger.read_footer(path).rows == len(rows)
    _, stored, _ = parquet.read_with_schema(path.read_bytes())
    recomputed = hashlib.sha256(json_lines.rows_bytes(stored)).hexdigest()
    assert recomputed == envelope.content_sha256 == receipt["file"]["content_sha256"]
    assert receipt["bytes"] == path.stat().st_size
    assert receipt["file_sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()


def test_pyarrow_shows_each_month_as_one_row_group_with_its_own_date_statistics(
    typescript_year: dict[str, Any],
) -> None:
    rows: list[dict[str, Any]] = typescript_year["rows"]
    months: list[str] = typescript_year["months"]
    file = pq.ParquetFile(typescript_year["path"])
    assert file.metadata.num_rows == len(rows)
    assert file.metadata.num_row_groups == len(months)
    for position, month in enumerate(months):
        days = sorted(row["date"] for row in rows if row["date"].startswith(month))
        group = file.metadata.row_group(position)
        assert group.num_rows == len(days)
        (column,) = [
            group.column(index) for index in range(group.num_columns)
            if group.column(index).path_in_schema == "date"
        ]
        assert column.statistics is not None
        assert column.statistics.has_min_max
        assert (column.statistics.min, column.statistics.max) == (days[0], days[-1])
        assert date.fromisoformat(column.statistics.max).strftime("%Y-%m") == month


def compact_index_cases() -> dict[str, CompactIndex]:
    sha_a, sha_b = "a" * 64, "0123456789abcdef" * 4

    def index(
        name: LedgerName, period: Period, entries: list[CompactEntry], expired: str | None = None,
    ) -> CompactIndex:
        return CompactIndex.from_period_entries(
            ledger=name, period=period, entries=entries, expired_through=expired,
        )

    return {
        "empty daily": index(LedgerName.ITEM_HEALTH, Period.DAILY, []),
        "empty yearly that expired a year": index(LedgerName.SEEN, Period.YEARLY, [], "2026"),
        "packed days": index(LedgerName.ITEM_HEALTH, Period.DAILY, [
            CompactEntry(covers="2026-10-01", rows=12, bytes=3456, file_sha256=sha_a),
            CompactEntry(covers="2026-10-02", rows=0, bytes=0, state=EntryState.PACKED),
            CompactEntry(covers="2026-10-03", rows=7, bytes=999),
        ]),
        "days that were empty or lost": index(LedgerName.FEED_HEALTH, Period.DAILY, [
            CompactEntry(covers="2026-10-01", rows=3, bytes=100, file_sha256=sha_b),
            CompactEntry(covers="2026-10-02", rows=0, bytes=0, state=EntryState.EMPTY),
            CompactEntry(covers="2026-10-03", rows=0, bytes=0, state=EntryState.LOST),
            CompactEntry(covers="2026-10-04", rows=0, bytes=0, state=EntryState.EMPTY, set_aside=2),
            CompactEntry(covers="2026-10-05", rows=9, bytes=5000, set_aside=1),
        ]),
        "months with lost days and set aside files": index(
            LedgerName.SUMMARY_QUALITY_EVALS, Period.MONTHLY, [
                CompactEntry(
                    covers="2026-09", rows=100, bytes=40000, file_sha256=sha_a,
                    lost_days=["2026-09-03", "2026-09-30"], set_aside=3,
                ),
                CompactEntry(covers="2026-10", rows=1, bytes=10, lost_days=["2026-10-31"]),
                CompactEntry(
                    covers="2026-11", rows=0, bytes=0, state=EntryState.EMPTY,
                    lost_days=["2026-11-02"], set_aside=4,
                ),
            ],
        ),
        "years after an expiry": index(LedgerName.TASK_PERFORMANCE, Period.YEARLY, [
            CompactEntry(
                covers="2027", rows=5, bytes=50, file_sha256=sha_b, lost_days=["2027-01-01"],
            ),
            CompactEntry(covers="2028", rows=0, bytes=0, state=EntryState.EMPTY, set_aside=1),
        ], "2026"),
    }


def test_typescript_writes_the_index_bytes_python_writes() -> None:
    cases = compact_index_cases()
    written = run_bun(
        "test/serialize-compact-indexes.ts",
        payload={
            name: {"dump": held.model_dump(mode="json"), "text": held.to_json()}
            for name, held in cases.items()
        },
    )
    assert set(written) == set(cases)
    for name, held in cases.items():
        # Built from Python's full dump (every default present), and read back from Python's own text.
        assert written[name]["from_dump"] == held.to_json(), name
        assert written[name]["from_text"] == held.to_json(), name
