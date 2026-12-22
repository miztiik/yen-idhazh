"""Does a receipt the Python runners wrote admit the same file in TypeScript, and a tampered one fail the same check?

Temporary. `services/gardener/src/read-control-evidence.ts` is the TypeScript twin of
`idhazh.telemetry.machine_evidence.read_receipt` plus `verify_host_link`, and the TypeScript plan producer checks each
file it keeps with it. A bundle is written by one language and read by the other, so what one admits the other must admit
and what one refuses the other must refuse by the same check. The native Parquet is written by the real TypeScript
host handlers, as `test_control_fingerprints.py` has them do; the receipts are Python's own `save_receipt`, and each
tampered case edits a Python-written bundle. The TypeScript reader is stricter in exactly one place: it refuses a
receipt stamped with an older version, which `PublicationReceipt.read` accepts as any valid date stamp, so that case
is pinned apart from the comparison. Delete this file, and the harness it runs,
`services/gardener/test/print-control-evidence.ts`, with the Python verifier.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.base import StalePayloadError
from idhazh.gardener.control_fingerprints import Job, Operation, expected, task_file
from idhazh.publication_paths import IntegrityError
from idhazh.telemetry import machine_api, machine_evidence

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-control-evidence.ts"
HOST_PROBES: Final = REPO_ROOT / "services" / "host-probes"
REVISION: Final = "0123456789abcdef0123456789abcdef01234567"
#: A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
RUN_ID: Final = "2026-11-30-17"
#: The folder a raw ledger keeps RUN_ID's day in, and the folder of the day before it.
DAY_FOLDER: Final = "/2026/11/30/"
DAY_BEFORE_FOLDER: Final = "/2026/11/29/"
#: The check each message of the Python verifier belongs to: the closed words of the TypeScript reader.
CHECKS: Final = {
    "machine receipt does not name its exact writer and one file": "receipt-invalid",
    "machine receipt is outside its admitted raw day": "outside-admitted-day",
    "completed write bytes changed": "bytes-changed",
    "completed raw file does not match its exact path or writer": "file-invalid",
    "completed row does not match its recorded task": "file-invalid",
    "hardware capture is not from the native runner": "file-invalid",
    "Task Performance file does not match its native task": "file-invalid",
    "Task Performance host reference lacks verified opening evidence": "host-link",
}


@dataclass(frozen=True)
class Evidence:
    """One runner's opening and task, as files the TypeScript handlers wrote and the Python verifier read."""

    job: Job
    operation: Operation
    attempt: int
    opening: machine_evidence.ExpectedFile
    task: machine_evidence.ExpectedFile
    opening_proof: machine_evidence.VerifiedFile
    task_proof: machine_evidence.VerifiedFile


RUNS: Final = (
    (Job.PLAN, Operation.PLAN, 1, "success"),
    (Job.PLAN, Operation.PLAN, 2, "success"),
    (Job.HISTORY, Operation.CHECK_HISTORY, 1, "error"),
)


@pytest.fixture(scope="module")
def evidence(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Evidence]:
    """The native files of each run, written once by the real TypeScript handlers."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the control evidence parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    root = tmp_path_factory.mktemp("native-control-evidence")
    runs = []
    for index, (job, operation, attempt, _outcome) in enumerate(RUNS):
        opening = expected(job, run_id=RUN_ID, attempt=attempt, revision=REVISION)
        runs.append((root / f"native-{index}" / "state", opening, task_file(opening, operation)))
    captured = subprocess.run(
        [bun, "run", "--no-install", "test/write-gardener-control.ts"],
        cwd=HOST_PROBES,
        input=json.dumps(
            [
                {
                    "state": str(state),
                    "request": {"date": opening.date, "writer": opening.writer.model_dump(mode="json")},
                    "tasks": [
                        machine_api.record_request(
                            date=task.date,
                            identity=task.writer,
                            measurement={"task_kind": "workflow-task", "outcome": outcome, "elapsed_ms": 1.25},
                        )
                    ],
                }
                for (state, opening, task), (_, _, _, outcome) in zip(runs, RUNS, strict=True)
            ]
        ),
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert captured.returncode == 0, captured.stderr
    replies = [json.loads(line) for line in captured.stdout.splitlines()]
    written: dict[str, Evidence] = {}
    for (state, opening, task), reply, (job, operation, attempt, _) in zip(runs, replies, RUNS, strict=True):
        opened = machine_evidence.verify_capture(state, machine_api.Captured.model_validate(reply["opening"]), opening)
        (received,) = machine_api.Written.model_validate(reply["recorded"][0]).files
        measured = machine_evidence.verify_file(state.parent, f"state/{received.path}", task)
        written[f"{job.value}-{attempt}"] = Evidence(job, operation, attempt, opening, task, opened, measured)
    return written


def bundle_of(root: Path, found: Evidence) -> Path:
    """A bundle as the runner keeps it, with Python's own `save_receipt`."""
    found.opening_proof.save_receipt(root, found.opening)
    found.task_proof.save_receipt(root, found.task)
    return root


def edit_receipt(root: Path, file: machine_evidence.ExpectedFile, change: Any) -> None:
    path = root / file.receipt
    document = json.loads(path.read_text(encoding="utf-8"))
    change(document)
    path.write_text(json.dumps(document), encoding="utf-8")


def with_older_stamp(document: dict[str, Any]) -> None:
    document["version"] = "2026-10-08"


def verdict_of(proof: machine_evidence.VerifiedFile) -> dict[str, Any]:
    row = proof.row
    return {
        "kind": "admitted",
        "path": proof.path,
        "sha256": proof.sha256,
        "unit_id": str(proof.envelope.unit_id),
        "host_unit_id": getattr(row, "host_unit_id", None),
    }


def refusal_of(error: Exception) -> dict[str, str]:
    if isinstance(error, IntegrityError):
        return {"kind": "refused", "id": CHECKS.get(str(error), f"unclassified: {error}")}
    # A receipt that does not parse is a contract failure of the receipt, not a check of the file it names.
    return {"kind": "refused", "id": "receipt-invalid"}


def python_verdict(root: Path, found: Evidence) -> dict[str, Any]:
    """What `read_receipt` and `verify_host_link` decide, the opening first, as the producer's verifier asks."""
    try:
        opening = machine_evidence.read_receipt(root, found.opening)
    except (ValueError, OSError, StalePayloadError) as error:
        return {"opening": refusal_of(error), "task": {"kind": "unread"}}
    shown = {"kind": "absent"} if opening is None else verdict_of(opening)
    try:
        task = machine_evidence.read_receipt(root, found.task)
        if task is None:
            return {"opening": shown, "task": {"kind": "absent"}}
        machine_evidence.verify_host_link(task, opening)
    except (ValueError, OSError, StalePayloadError) as error:
        return {"opening": shown, "task": refusal_of(error)}
    return {"opening": shown, "task": verdict_of(task)}


@dataclass(frozen=True)
class Case:
    bundle: Path
    found: Evidence
    #: The attempt the reader is told to expect, when it is not the one the bundle was written for.
    reads_as: Evidence | None = None


@pytest.fixture(scope="module")
def cases(evidence: dict[str, Evidence], tmp_path_factory: pytest.TempPathFactory) -> dict[str, Case]:
    root = tmp_path_factory.mktemp("control-evidence-bundles")
    plan, retry, history = evidence["plan-1"], evidence["plan-2"], evidence["history-1"]
    built: dict[str, Case] = {}

    def start(name: str, found: Evidence, reads_as: Evidence | None = None) -> Path:
        built[name] = Case(bundle_of(root / name, found), found, reads_as)
        return built[name].bundle

    def host_path(found: Evidence) -> str:
        return found.opening_proof.path

    start("a fresh plan bundle", plan)
    start("a fresh history bundle", history)
    start("a first try's bundle read as the second", plan, retry)
    start("a second try's bundle read as the first", retry, plan)
    start("a plan bundle with no opening receipt", plan)
    (built["a plan bundle with no opening receipt"].bundle / plan.opening.receipt).unlink()

    changed = start("a bundle whose opening bytes changed", plan)
    path = changed / host_path(plan)
    path.write_bytes(path.read_bytes() + b"x")

    stale = start("an older try's file passed as a fresh one", retry)
    plan.opening_proof.save_receipt(stale, retry.opening)

    other_job = start("another job's receipt at this name", plan)
    (other_job / plan.opening.receipt).write_text(
        (bundle_of(root / "history-source", history) / history.opening.receipt).read_text(encoding="utf-8"),
        encoding="utf-8",
    )

    def move_to(name: str, old: str, new: str) -> None:
        assert new != old, f"{name}: the move changed nothing"
        bundle = start(name, plan)
        edit_receipt(bundle, plan.opening, lambda document: document.update(writes={new: document["writes"][old]}))

    move_to("a path in another day", host_path(plan), host_path(plan).replace(DAY_FOLDER, DAY_BEFORE_FOLDER))
    move_to("a path in another ledger", host_path(plan), plan.task_proof.path)
    move_to("a path in the compact tree", host_path(plan), host_path(plan).replace("state/raw/", "state/compact/"))

    two = start("a receipt naming two writes", plan)
    edit_receipt(two, plan.opening, lambda document: document["writes"].update({plan.task_proof.path: "0" * 64}))
    below = start("the right file in a folder below its day", plan)
    parent, _, name = host_path(plan).rpartition("/")
    (below / parent / "below").mkdir()
    (below / parent / "below" / name).write_bytes(plan.opening_proof.data)
    edit_receipt(
        below,
        plan.opening,
        lambda document: document.update(writes={f"{parent}/below/{name}": plan.opening_proof.sha256}),
    )
    none = start("a receipt naming no write", plan)
    edit_receipt(none, plan.opening, lambda document: document.update(writes={}))
    broken = start("a receipt that is not JSON", plan)
    (broken / plan.opening.receipt).write_text("not json", encoding="utf-8")
    extra = start("a receipt with a key it does not declare", plan)
    edit_receipt(extra, plan.opening, lambda document: document.update(permission="publish"))
    return built


@pytest.fixture(scope="module")
def typescript_verdicts(cases: dict[str, Case]) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the control evidence parity gate"
    request = []
    for name, case in cases.items():
        reader = case.reads_as or case.found
        request.append(
            {
                "name": name,
                "bundle": str(case.bundle),
                "job": reader.job.value,
                "operation": reader.operation.value,
                "run_id": RUN_ID,
                "attempt": reader.attempt,
                "revision": REVISION,
            }
        )
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(request),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=180,
    )
    assert completed.returncode == 0, completed.stderr
    verdicts: dict[str, Any] = json.loads(completed.stdout)
    return verdicts


def test_both_readers_admit_the_same_file_and_refuse_by_the_same_check(
    cases: dict[str, Case], typescript_verdicts: dict[str, Any]
) -> None:
    for name, case in cases.items():
        reader = case.reads_as or case.found
        assert typescript_verdicts[name] == python_verdict(case.bundle, reader), (
            f"the readers disagree: {name}"
        )


def test_the_agreed_verdicts_are_not_all_refusals(typescript_verdicts: dict[str, Any]) -> None:
    """Two readers that refused everything would agree and prove nothing."""
    fresh = typescript_verdicts["a fresh plan bundle"]
    assert fresh["opening"]["kind"] == fresh["task"]["kind"] == "admitted"
    assert fresh["task"]["host_unit_id"] == fresh["opening"]["unit_id"]
    assert typescript_verdicts["a fresh history bundle"]["task"]["kind"] == "admitted"
    refused = {
        name: row["opening"].get("id") or row["task"].get("id") for name, row in typescript_verdicts.items()
    }
    assert refused["a plan bundle with no opening receipt"] == "host-link"
    assert refused["a path in another day"] == "outside-admitted-day"
    assert refused["a bundle whose opening bytes changed"] == "bytes-changed"
    assert refused["an older try's file passed as a fresh one"] == "file-invalid"
    assert refused["a receipt naming two writes"] == "receipt-invalid"


def test_a_receipt_of_an_older_stamp_is_the_one_thing_only_the_typescript_reader_refuses(
    evidence: dict[str, Evidence], tmp_path_factory: pytest.TempPathFactory
) -> None:
    plan = evidence["plan-1"]
    bundle = bundle_of(tmp_path_factory.mktemp("older-stamp"), plan)
    edit_receipt(bundle, plan.opening, with_older_stamp)
    edit_receipt(bundle, plan.task, with_older_stamp)

    assert python_verdict(bundle, plan)["task"]["kind"] == "admitted"
    bun = shutil.which("bun")
    assert bun
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(
            [
                {
                    "name": "older",
                    "bundle": str(bundle),
                    "job": plan.job.value,
                    "operation": plan.operation.value,
                    "run_id": RUN_ID,
                    "attempt": plan.attempt,
                    "revision": REVISION,
                }
            ]
        ),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=180,
    )
    assert completed.returncode == 0, completed.stderr
    assert json.loads(completed.stdout)["older"]["opening"] == {"kind": "refused", "id": "receipt-invalid"}
