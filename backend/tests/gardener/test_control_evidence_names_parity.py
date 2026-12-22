"""Do the Python and the TypeScript control runners give each evidence file the same writer, artifact and receipt path?

Temporary. `idhazh.gardener.control_fingerprints` and `idhazh.telemetry.machine_evidence` name the evidence of the three
control runners (`plan`, `history`, `publish-fingerprints`), and the history runner still names it with them.
`services/gardener/src/name-control-evidence.ts` is the TypeScript twin the plan and publish runners use, and a
bundle one language writes is read by the other, by name: a runner
that named one file differently would leave a bundle the other refuses. For every job, operation and a spread of
run ids and attempts, both sides name the same writer, day, ledger, receipt path, artifact and raw-day folder, and a
run no runner could have is refused by both. Delete this file, and the harness it runs,
`services/gardener/test/print-control-evidence-names.ts`, with the Python runners.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener.control_fingerprints import (
    OPERATIONS,
    Job,
    Operation,
    artifact,
    expected,
    task_file,
)
from idhazh.gardener.performance import PIPELINE
from idhazh.telemetry import machine_api, machine_evidence

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-control-evidence-names.ts"
REVISION: Final = "0123456789abcdef0123456789abcdef01234567"
#: Run ids and attempts a runner meets: an ordinary run, one that crossed the year boundary, a long run
#: number, a leap day, and a second and a twelfth attempt.
RUNS: Final = (
    ("2026-12-22-17", 1), ("2026-12-31-9", 2), ("2027-01-01-123456789012", 12), ("2028-02-29-5", 1),
)
#: Runs no runner could have. Each must be refused by both.
REFUSED_RUNS: Final = (
    ("2026-02-30-1", 1, REVISION), ("2026-13-01-1", 1, REVISION), ("2026-12-22", 1, REVISION),
    ("2026-12-22-17", 0, REVISION), ("2026-12-22-17", 1, REVISION.upper()), ("2026-12-22-17", 1, REVISION[:39]),
)


def build_cases() -> list[dict[str, Any]]:
    cases = [
        {"job": job.value, "run_id": run_id, "attempt": attempt, "revision": REVISION}
        for job in Job
        for run_id, attempt in RUNS
    ]
    cases += [
        {"job": job.value, "run_id": run_id, "attempt": attempt, "revision": revision}
        for job in Job
        for run_id, attempt, revision in REFUSED_RUNS
    ]
    return cases


def describe(file: machine_evidence.ExpectedFile) -> dict[str, Any]:
    return {
        "writer": file.writer.model_dump(mode="json"), "date": file.date,
        "ledger": str(file.ledger), "receipt": file.receipt,
    }


def name_with_python(case: dict[str, Any]) -> dict[str, Any] | None:
    """What the Python runners name for the case, or None when they refuse it."""
    job = Job(case["job"])
    try:
        opening = expected(job, run_id=case["run_id"], attempt=case["attempt"], revision=case["revision"])
    except ValueError:
        return None
    return {
        "opening": describe(opening),
        "tasks": {operation.value: describe(task_file(opening, operation)) for operation in OPERATIONS[job]},
        "artifact": artifact(job, case["run_id"], case["attempt"]),
        "scopes": {
            "host": machine_evidence.raw_scope(LedgerName.HOST_FINGERPRINT, opening.date),
            "task": machine_evidence.raw_scope(LedgerName.TASK_PERFORMANCE, opening.date),
        },
    }


@pytest.fixture(scope="module")
def typescript_names() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the control evidence naming parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(build_cases()),
        text=True, encoding="utf-8", capture_output=True, check=False, timeout=120,
    )
    assert completed.returncode == 0, completed.stderr
    document: dict[str, Any] = json.loads(completed.stdout)
    return document


def test_both_languages_name_every_file_alike(typescript_names: dict[str, Any]) -> None:
    for case, said in zip(build_cases(), typescript_names["rows"], strict=True):
        assert said == name_with_python(case), f"the runners name different files: {case}"


def test_the_agreed_names_are_real_where_a_run_is_real(typescript_names: dict[str, Any]) -> None:
    """Two namers that refused everything would agree and prove nothing."""
    cases = build_cases()
    agreed = [row for case, row in zip(cases, typescript_names["rows"], strict=True) if row is not None]
    assert len(agreed) == len(Job) * len(RUNS)
    first = typescript_names["rows"][0]
    assert first["opening"]["receipt"] == "machine-receipts/2026-12-22/plan-0-host-fingerprint.json"
    assert first["tasks"]["plan"]["receipt"] == "machine-receipts/2026-12-22/gardener-plan-0-task-performance.json"
    assert first["artifact"] == "gardener-fingerprint-plan-2026-12-22-17-1"


def test_both_languages_hold_the_same_jobs_operations_and_producer(typescript_names: dict[str, Any]) -> None:
    assert typescript_names["constants"] == {
        "jobs": [job.value for job in Job],
        "operations": [operation.value for operation in Operation],
        "operations_of": {job.value: [operation.value for operation in operations] for job, operations in OPERATIONS.items()},
        "pipeline": PIPELINE,
        "task_producer": machine_api.PRODUCER,
    }
