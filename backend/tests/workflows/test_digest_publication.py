"""Do native Work and serving receipts share the verified opening evidence?"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest
from support.git_origin import an_origin, git, quiet_git
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import HOST_FINGERPRINT_PRODUCER, WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.telemetry import machine_api, machine_evidence


def run_probe_script(script: str, request: object) -> list[str]:
    """One Host Probes recording script fed `request`, answering one JSON line a reply."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to exercise the native record routes"
    run = subprocess.run(
        [bun, "run", "--no-install", script],
        input=json.dumps(request),
        cwd=REPO_ROOT / "services" / "host-probes",
        check=False, capture_output=True, text=True, timeout=45,
    )
    assert run.returncode == 0, run.stderr
    return run.stdout.splitlines()


def test_native_digest_work_and_serving_receipts_share_the_verified_opening(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    _, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
    })
    source = git(repo, "rev-parse", "HEAD").strip()
    day = "2026-11-26"
    job = WriterIdentity(
        run_id=f"{day}-123", attempt=2, job=ServerJob.WORK, shard=3,
        producer=HOST_FINGERPRINT_PRODUCER, git_sha=source,
        pipeline_name="digest", task_name="work",
    )
    private = tmp_path / "native"
    (captured,) = run_probe_script("test/write-gardener-control.ts", [{
        "state": str(private / "state"),
        "request": {"date": day, "writer": job.model_dump(mode="json")},
        "tasks": [],
    }])
    opening = machine_evidence.verify_capture(
        private / "state",
        machine_api.Captured.model_validate(json.loads(captured)["opening"]),
        machine_evidence.ExpectedFile(job, day),
    )
    assert isinstance(opening.row, HostHardwareRow)
    assert (opening.row.job, opening.row.pipeline_name, opening.row.task_name, opening.row.shard) == (
        "work", "digest", "work", job.shard,
    )
    host_unit = str(opening.envelope.unit_id)

    replies = run_probe_script("test/write-digest-performance.ts", {
        "private_root": str(private / "state"), "execution": {
            "run_id": job.run_id, "attempt": job.attempt, "pipeline_name": "digest",
            "shard": job.shard, "git_sha": source, "accounting_days": [day], "runner_job": "work",
        },
        "host_unit_id": host_unit,
        "serving": {
            "task_kind": "model-serving", "outcome": "success", "subject_id": "test-model",
            "llamacpp:prompt_tokens_total": 139, "llamacpp:prompt_seconds_total": 2.25,
        },
    })
    rows: list[TaskPerformanceRow] = []
    for line in replies:
        reply = json.loads(line)
        row = TaskPerformanceRow.model_validate(reply["row"])
        (stored_path,) = (private / "state" / file["path"] for file in reply["files"])
        assert ledger.load([stored_path], model=TaskPerformanceRow) == [row]
        assert row.host_unit_id == host_unit
        rows.append(row)
    work, serving = rows
    assert (work.task_name, serving.task_name) == ("work", "serve-summarizer")
    assert (work.machine_memory_available_min_kib, work.machine_memory_total_kib) == (4000, 16000)
    assert work.elapsed_ms is not None
    assert work.work_window == "ready-work"
    assert work.worker_cpu_time_ms is None and work.worker_rss_peak_kib is None
    assert work.process_inventory_coverage == "partial"
    assert work.process_measurements is not None
    assert [process.role for process in work.process_measurements] == [
        "digest-worker", "model-server",
    ]
    assert serving.elapsed_ms is None and serving.model_load_ms is None
    assert serving.work_window is None and serving.completed_count is None
    assert serving.process_measurements is None
    assert (serving.prompt_tokens_total, serving.prompt_seconds_total) == (139, 2.25)
