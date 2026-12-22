"""Does the Python verifier admit the bundles the TypeScript owners write?

The TypeScript plan owner and history owners each time their own work over a real machine listener and keep the
native files and their receipts as a bundle for a job to upload. `idhazh.telemetry.machine_evidence.read_receipt`
plus `verify_host_link` must admit what each leaves: the plan owner's whether the plan was made or its config refused
it, the check's opening with the check's reading linked to it, and the history job's one bundle with the rewrite's
reading linked to the check's opening, whether the rewrite was pushed or refused. The publish job's TypeScript
admission is held to that verifier by `test_control_publish_typescript_parity.py`. Delete this file with the Python
verifier.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.gardener.control_fingerprints import Job, Operation, expected, task_file
from idhazh.telemetry import machine_evidence

from ._garden import quiet_git, write
from .test_corpus_history_typescript_parity import (
    REWRITE_OWNER,
    REWRITE_STEP,
    a_history_dated_around,
    quiet_home,
)
from .test_plan_typescript_parity import (
    copy_committed_declarations,
    free_port,
    write_owner_settings,
)

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
OWNER: Final = SERVICE / "src" / "run-gardener-plan.ts"
HISTORY_OWNER: Final = SERVICE / "src" / "run-gardener-history-check.ts"
REVISION: Final = "0123456789abcdef0123456789abcdef01234567"
#: A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
RUN_ID: Final = "2026-11-30-17"
#: Where the plan owner leaves the bundle the job uploads, under the checkout it ran in.
BUNDLE: Final = "backend/var/gardener/plan/control"
#: Where the history job's owners keep the one bundle that job uploads, under the checkout they ran in.
HISTORY_BUNDLE: Final = "backend/var/gardener/history/control"


def require_machine_runtime() -> None:
    """The measured plan starts the real machine listener from the Gardener's installed copies of its packages.

    A machine without them skips, and says what to install. An Actions runner that lacks them fails instead, so a
    job that stopped installing them cannot pass by skipping.
    """
    missing = [
        name
        for name in ("host-probes", "task-performance", "ledger-file-writer")
        if not (SERVICE / "node_modules" / "@idhazh" / name).exists()
    ]
    if shutil.which("bun") is None:
        missing.append("bun")
    if missing:
        message = (
            f"the measured plan needs {', '.join(missing)}: "
            "bun install --frozen-lockfile --cwd services/gardener"
        )
        if os.environ.get("GITHUB_ACTIONS") == "true":
            pytest.fail(message)
        pytest.skip(message)


def write_measured_root(root: Path) -> None:
    """A checkout root the plan owner measures in: the service files, the garden and the machine's own files.

    The network is off (no metadata request, no placement probe) and the machine listener has a free port.
    """
    write_owner_settings(root)
    listeners = json.loads((root / "config" / "hono-server.json").read_text(encoding="utf-8"))
    machine = free_port()
    while machine == listeners["listeners"]["gardener"]["port"]:
        machine = free_port()
    listeners["listeners"]["machine"]["port"] = machine
    (root / "config" / "hono-server.json").write_text(json.dumps(listeners), encoding="ascii", newline="\n")
    copy_committed_declarations(root)
    for name in ("host-fingerprints.json", "host-probes.json", "idhazh.json", "ledgers.json"):
        shutil.copyfile(CONFIG_DIR / name, root / "config" / name)
    settings = json.loads((root / "config" / "idhazh.json").read_text(encoding="utf-8"))
    settings["observability"].update(
        host_fingerprint=True, host_fingerprint_placement_enabled=False, host_fingerprint_bandwidth_jobs=[]
    )
    (root / "config" / "idhazh.json").write_text(json.dumps(settings), encoding="ascii", newline="\n")
    fingerprints = json.loads((root / "config" / "host-fingerprints.json").read_text(encoding="utf-8"))
    fingerprints["metadata_url"] = None
    (root / "config" / "host-fingerprints.json").write_text(
        json.dumps(fingerprints), encoding="ascii", newline="\n"
    )


def run_measured_owner(
    root: Path, owner: Path = OWNER, *args: str, extra_env: dict[str, str] | None = None
) -> subprocess.CompletedProcess[bytes]:
    """An owner as the workflow runs it after `machine-apis`: its runtime ready and the control run named."""
    bun = shutil.which("bun")
    assert bun
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("GITHUB_", "IDHAZH_MACHINE_")) and name not in {"RUN_ID", "FORCE", "BUN_OPTIONS"}
    }
    env |= {
        "GITHUB_SHA": REVISION,
        "GITHUB_RUN_ID": "17",
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_EVENT_NAME": "schedule",
        "GITHUB_ACTIONS": "true",
        "IDHAZH_MACHINE_APIS_READY": "true",
        "RUN_ID": RUN_ID,
    }
    env |= extra_env or {}
    return subprocess.run(
        [bun, "--no-install", "run", str(owner), *args],
        cwd=root,
        env=env,
        capture_output=True,
        check=False,
        timeout=300,
    )


def read_with_python(
    root: Path,
    job: Job = Job.PLAN,
    operation: Operation = Operation.PLAN,
    kept_at: str = BUNDLE,
) -> tuple[machine_evidence.VerifiedFile, machine_evidence.VerifiedFile]:
    """What the Python verifier admits from the bundle an owner left: both files, and their link."""
    bundle = root / kept_at
    opening = expected(job, run_id=RUN_ID, attempt=1, revision=REVISION)
    task = task_file(opening, operation)
    opened = machine_evidence.read_receipt(bundle, opening)
    measured = machine_evidence.read_receipt(bundle, task)
    assert opened is not None and measured is not None
    machine_evidence.verify_host_link(measured, opened)
    return opened, measured


def write_data_root(data: Path) -> None:
    """The data root the history job checks out beside its code: the files the due check reads and a `.git` folder."""
    (data / ".git").mkdir(parents=True)
    write(
        data / "config" / "gardener" / "corpus-squash.json",
        (CONFIG_DIR / "gardener" / "corpus-squash.json").read_text(encoding="utf-8"),
    )
    write(
        data / "config" / "corpus-harvester" / "harvest-corpus.json",
        json.dumps({"dataset_root": "corpus/test-verifier"}),
    )
    write(data / "corpus" / "test-verifier" / "corpus-squash.meta.json", json.dumps({"last_run": None}))


def test_the_bundle_the_typescript_plan_owner_writes_is_admitted_by_the_python_verifier(tmp_path: Path) -> None:
    require_machine_runtime()
    write_measured_root(tmp_path)

    owner = run_measured_owner(tmp_path)

    assert owner.returncode == 0, owner.stderr.decode("utf-8", errors="replace")
    opened, measured = read_with_python(tmp_path)
    assert isinstance(opened.row, HostHardwareRow)
    assert (opened.row.job, opened.row.pipeline_name, opened.row.task_name, opened.row.shard) == (
        "plan",
        "gardener",
        "plan",
        0,
    )
    assert isinstance(measured.row, TaskPerformanceRow)
    assert (measured.row.outcome, measured.row.task_kind) == ("success", "workflow-task")
    assert measured.row.host_unit_id == str(opened.envelope.unit_id)
    assert measured.envelope.identity == task_file(
        expected(Job.PLAN, run_id=RUN_ID, attempt=1, revision=REVISION), Operation.PLAN
    ).writer


def test_the_bundle_of_a_plan_its_config_refuses_is_admitted_too_with_the_error_it_records(
    tmp_path: Path,
) -> None:
    require_machine_runtime()
    write_measured_root(tmp_path)
    declaration = json.loads((CONFIG_DIR / "gardener" / "traces.json").read_text(encoding="utf-8"))
    declaration["kind"] = "not-a-kind"
    (tmp_path / "config" / "gardener" / "traces.json").write_text(
        json.dumps(declaration), encoding="ascii", newline="\n"
    )

    owner = run_measured_owner(tmp_path)

    assert owner.returncode == 2
    assert owner.stdout == b""
    opened, measured = read_with_python(tmp_path)
    assert isinstance(measured.row, TaskPerformanceRow)
    assert measured.row.outcome == "error"
    assert measured.row.host_unit_id == str(opened.envelope.unit_id)


def test_the_bundle_the_typescript_history_check_writes_is_admitted_by_the_python_verifier(tmp_path: Path) -> None:
    require_machine_runtime()
    code = tmp_path / "code"
    code.mkdir()
    write_measured_root(code)
    write_data_root(tmp_path / "data")

    owner = run_measured_owner(code, HISTORY_OWNER, "--history-root", "../data")

    assert owner.returncode == 0, owner.stderr.decode("utf-8", errors="replace")
    assert owner.stdout.startswith(b"due=")
    opened, measured = read_with_python(code, Job.HISTORY, Operation.CHECK_HISTORY, HISTORY_BUNDLE)
    assert isinstance(opened.row, HostHardwareRow)
    assert (opened.row.job, opened.row.pipeline_name, opened.row.task_name, opened.row.shard) == (
        "history",
        "gardener",
        "history",
        0,
    )
    assert isinstance(measured.row, TaskPerformanceRow)
    assert (measured.row.outcome, measured.row.task_kind) == ("success", "workflow-task")
    assert measured.row.host_unit_id == str(opened.envelope.unit_id)
    assert measured.envelope.identity == task_file(
        expected(Job.HISTORY, run_id=RUN_ID, attempt=1, revision=REVISION), Operation.CHECK_HISTORY
    ).writer


def refuse_every_push(origin: Path) -> None:
    """A hook origin runs that rejects every ref update, as a branch rule would."""
    hook = origin / "hooks" / "pre-receive"
    hook.write_text("#!/bin/sh\ncat >/dev/null\nexit 1\n", encoding="ascii", newline="\n")
    hook.chmod(0o755)


@pytest.mark.parametrize(
    ("refused", "line", "outcome"),
    [
        (False, b"history rewritten ", "success"),
        (True, b"history git-failed command=push ", "error"),
    ],
    ids=["rewritten", "push-refused"],
)
def test_the_history_jobs_one_bundle_of_check_and_rewrite_is_admitted_by_the_python_verifier(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, refused: bool, line: bytes, outcome: str
) -> None:
    require_machine_runtime()
    quiet_git(tmp_path, monkeypatch)
    today = datetime.now(UTC).date()
    history = a_history_dated_around(tmp_path, today)
    history.publish()
    if refused:
        refuse_every_push(history.origin)
    code = tmp_path / "code"
    code.mkdir()
    write_measured_root(code)

    checked = run_measured_owner(code, HISTORY_OWNER, "--history-root", "../job")
    rewritten = run_measured_owner(
        code,
        REWRITE_OWNER,
        "--history-root",
        "../job",
        extra_env=REWRITE_STEP | quiet_home(tmp_path / "home") | {"TODAY": today.isoformat()},
    )

    assert checked.stdout.startswith(b"due=true\n"), checked.stderr
    assert rewritten.stdout.startswith(line), rewritten.stderr
    assert rewritten.returncode == (1 if refused else 0), rewritten.stderr
    opened, check = read_with_python(code, Job.HISTORY, Operation.CHECK_HISTORY, HISTORY_BUNDLE)
    _, squashed = read_with_python(code, Job.HISTORY, Operation.SQUASH, HISTORY_BUNDLE)
    for measured, expected_outcome in ((check, "success"), (squashed, outcome)):
        assert isinstance(measured.row, TaskPerformanceRow)
        assert measured.row.outcome == expected_outcome
        assert measured.row.host_unit_id == str(opened.envelope.unit_id)
