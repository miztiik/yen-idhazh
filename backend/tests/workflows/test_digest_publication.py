"""Do the remaining independent consumers verify immutable publication and native receipts?"""

import dataclasses
import json
import shutil
import subprocess
from pathlib import Path
from uuid import UUID

import pytest
from gardener._garden import an_origin, git, quiet_git
from support.native_performance import capture_openings
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import HOST_FINGERPRINT_PRODUCER, WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import staging
from idhazh.llm.serving_metrics import serving_measurement
from idhazh.telemetry import machine_api, machine_evidence, task_probe
from utilities.publication_request import IntegrityError, PublicationRequest, Write
from utilities.publish_to_repo import _verify_preparation


def test_preparation_cannot_change_immutable_counts_inside_its_scope() -> None:
    source, fresh = "a" * 40, "b" * 40
    scope = f"{staging.staged_path(LedgerName.RUN_SHARDS)}/2026/08/21"
    path = f"{scope}/completed.parquet"
    identity = WriterIdentity(
        run_id="2026-08-21-1", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="tests.publisher", git_sha=source,
    )
    original = PublicationRequest(
        identity, "assembled", source, (scope,), (),
        {path: Write("c" * 64, None, immutable=True)},
        preparation_scopes=(scope,),
    )
    changed = dataclasses.replace(
        original, source_tip=fresh, writes={path: Write("d" * 64, None, immutable=True)}
    )
    with pytest.raises(IntegrityError, match="changed completed artifact"):
        _verify_preparation(original, changed, fresh)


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
    store = tmp_path / "receipts"
    (opening,) = capture_openings(((store, machine_evidence.ExpectedFile(job, day)),))
    assert isinstance(opening.row, HostHardwareRow)
    assert (opening.row.job, opening.row.pipeline_name, opening.row.task_name, opening.row.shard) == (
        "work", "digest", "work", job.shard,
    )
    opening.place(private)
    host_unit = str(opening.envelope.unit_id)

    raw_counters = "llamacpp:prompt_tokens_total 139\nllamacpp:prompt_seconds_total 2.25\n"
    measurement = serving_measurement(raw_counters, subject_id="test-model", outcome="success")
    assert measurement is not None

    bun = shutil.which("bun")
    assert bun, "Install Bun to exercise the native record route"
    profile_reply = tmp_path / "native-stop.json"
    run = subprocess.run(
        [bun, "run", "--no-install", "test/write-digest-performance.ts"],
        input=json.dumps({
            "private_root": str(private / "state"), "execution": {
                "run_id": job.run_id, "attempt": job.attempt, "pipeline_name": "digest",
                "shard": job.shard, "git_sha": source, "accounting_days": [day], "runner_job": "work",
            },
            "host_unit_id": host_unit,
            "profile_reply": str(profile_reply),
            "serving": measurement,
        }), cwd=REPO_ROOT / "services" / "host-probes",
        check=False, capture_output=True, text=True, timeout=30,
    )
    assert run.returncode == 0, run.stderr
    work, serving = [machine_api.Written.model_validate_json(line) for line in run.stdout.splitlines()]
    stopped = profile_reply.read_bytes()
    measured = machine_api.closed_measurement(
        stopped, handle=UUID(json.loads(stopped)["handle"]), identity=machine_api.ProfileIdentity(
            run_id=job.run_id, pipeline_name="digest", task_name="work",
        ), outcome="success",
    )
    assert measured == work.row.model_dump(mode="json", include=set(measured))
    assert (measured["machine_memory_available_min_kib"], measured["machine_memory_total_kib"]) == (
        4000, 16000,
    )
    for reply in (work, serving):
        expected = task_probe.task_file(
            job, pipeline="digest", task=reply.row.task_name, day=day,
            kind="model-serving" if reply is serving else "workflow-task",
        )
        proof = machine_evidence.verify_file(private, f"state/{reply.files[0].path}", expected)
        assert proof.row == reply.row
        proof.save_receipt(store, expected)
        stored = machine_evidence.read_receipt(store, expected)
        assert stored is not None and stored.data == proof.data
        assert stored.row == reply.row
        assert reply.row.host_unit_id == host_unit
    assert work.row.elapsed_ms is not None
    assert work.row.work_window == "ready-work"
    assert work.row.worker_cpu_time_ms is None and work.row.worker_rss_peak_kib is None
    assert work.row.process_inventory_coverage == "partial"
    assert work.row.process_measurements is not None
    assert [row.role for row in work.row.process_measurements] == ["digest-worker", "model-server"]
    assert serving.row.elapsed_ms is None and serving.row.model_load_ms is None
    assert serving.row.work_window is None and serving.row.completed_count is None
    assert serving.row.process_measurements is None
    assert (serving.row.prompt_tokens_total, serving.row.prompt_seconds_total) == (139, 2.25)
