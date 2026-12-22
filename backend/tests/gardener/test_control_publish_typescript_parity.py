"""Does the TypeScript admission take the same files from one download as the Python appender's verifier, and refuse by the same check?

Temporary. `services/gardener/src/admit-control-evidence.ts` is the TypeScript twin of `_readings`, the part of
`utilities/gardener_fingerprint_publish.py` that decides which receipts of which artifacts one append may admit, and the
TypeScript appender will run it in place of the Python one when the publish job flips. A download is written by one
language and read by the other, so over one tree of artifacts both must admit the same files, in the same order, with
the same hashes, and refuse the same ones by the same check. The native Parquet is written by the real TypeScript host
handlers, as `test_control_fingerprints.py` has them do; every receipt is Python's own `save_receipt`, and each refused
case edits a Python-written download. The TypeScript admission is stricter in exactly one place: it refuses a receipt
stamped with an older version, which `PublicationReceipt.read` accepts as any valid date stamp, so that case is pinned
apart from the comparison. Delete this file, and the harness it runs,
`services/gardener/test/print-control-admission.ts`, with the Python appender.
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
from idhazh.gardener.control_fingerprints import Job, Operation, artifact, expected, task_file
from idhazh.publication_paths import IntegrityError
from idhazh.telemetry import machine_api, machine_evidence
from utilities.gardener_fingerprint_publish import _readings

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-control-admission.ts"
HOST_PROBES: Final = REPO_ROOT / "services" / "host-probes"
REVISION: Final = "0123456789abcdef0123456789abcdef01234567"
#: A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
RUN_ID: Final = "2026-11-30-17"
OTHER_RUN_ID: Final = "2026-11-30-18"
#: The attempt of the job that appends, so an uploading job may have run in attempt 1 or 2.
RUN_ATTEMPT: Final = 2
DAY_FOLDER: Final = "/2026/11/30/"
DAY_BEFORE_FOLDER: Final = "/2026/11/29/"
#: The check each message of the Python verifier belongs to: the closed words of the TypeScript admission.
CHECKS: Final = {
    "gardener producing attempt is outside the workflow run": "attempt-outside-run",
    "mixed gardener control evidence download layout": "layout-mixed",
    "gardener artifact did not contain its named evidence": "evidence-absent",
    "machine receipt does not name its exact writer and one file": "receipt-invalid",
    "machine receipt is outside its admitted raw day": "outside-admitted-day",
    "completed write bytes changed": "bytes-changed",
    "completed raw file does not match its exact path or writer": "file-invalid",
    "completed row does not match its recorded task": "file-invalid",
    "hardware capture is not from the native runner": "file-invalid",
    "Task Performance file does not match its native task": "file-invalid",
    "Task Performance host reference lacks verified opening evidence": "host-link",
}

#: Which operations each run timed: a plan has one, the history runner two, and the append job one of its own.
RUNS: Final = (
    ("plan-1", Job.PLAN, 1, RUN_ID, (Operation.PLAN,)),
    ("plan-2", Job.PLAN, 2, RUN_ID, (Operation.PLAN,)),
    ("history-1", Job.HISTORY, 1, RUN_ID, (Operation.CHECK_HISTORY, Operation.SQUASH)),
    ("history-2", Job.HISTORY, 2, RUN_ID, (Operation.CHECK_HISTORY, Operation.SQUASH)),
    ("other-run", Job.PLAN, 1, OTHER_RUN_ID, (Operation.PLAN,)),
    ("append-2", Job.APPEND, RUN_ATTEMPT, RUN_ID, (Operation.PREPARE_APPEND,)),
)


@dataclass(frozen=True)
class Evidence:
    """One runner's opening and tasks, as files the TypeScript handlers wrote and the Python verifier read."""

    job: Job
    attempt: int
    run_id: str
    opening: machine_evidence.ExpectedFile
    tasks: tuple[machine_evidence.ExpectedFile, ...]
    opening_proof: machine_evidence.VerifiedFile
    task_proofs: tuple[machine_evidence.VerifiedFile, ...]


def write_native_evidence(root: Path, revision: str) -> dict[str, Evidence]:
    """The native files of each run of `RUNS`, for the commit `revision`, written by the real TypeScript handlers."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the control evidence publish parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    planned = []
    for index, (_, job, attempt, run_id, operations) in enumerate(RUNS):
        opening = expected(job, run_id=run_id, attempt=attempt, revision=revision)
        planned.append(
            (
                root / f"native-{index}" / "state",
                opening,
                tuple(task_file(opening, op) for op in operations),
            )
        )
    captured = subprocess.run(
        [bun, "run", "--no-install", "test/write-gardener-control.ts"],
        cwd=HOST_PROBES,
        input=json.dumps(
            [
                {
                    "state": str(state),
                    "request": {
                        "date": opening.date,
                        "writer": opening.writer.model_dump(mode="json"),
                    },
                    "tasks": [
                        machine_api.record_request(
                            date=task.date,
                            identity=task.writer,
                            measurement={
                                "task_kind": "workflow-task",
                                "outcome": "success",
                                "elapsed_ms": 1.25,
                            },
                        )
                        for task in tasks
                    ],
                }
                for state, opening, tasks in planned
            ]
        ),
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    assert captured.returncode == 0, captured.stderr
    replies = [json.loads(line) for line in captured.stdout.splitlines()]
    written: dict[str, Evidence] = {}
    for (name, job, attempt, run_id, _), (state, opening, tasks), reply in zip(
        RUNS, planned, replies, strict=True
    ):
        opened = machine_evidence.verify_capture(
            state, machine_api.Captured.model_validate(reply["opening"]), opening
        )
        proofs = []
        for task, recorded in zip(tasks, reply["recorded"], strict=True):
            (received,) = machine_api.Written.model_validate(recorded).files
            proofs.append(
                machine_evidence.verify_file(state.parent, f"state/{received.path}", task)
            )
        written[name] = Evidence(job, attempt, run_id, opening, tasks, opened, tuple(proofs))
    return written


@pytest.fixture(scope="module")
def evidence(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Evidence]:
    """The native files of each run, written once for the fixed revision of the verdict cases."""
    return write_native_evidence(tmp_path_factory.mktemp("native-append-evidence"), REVISION)


def fill(root: Path, found: Evidence, *, tasks: tuple[int, ...] | None = None) -> Path:
    """A runner's bundle as it keeps it, with Python's own `save_receipt`."""
    found.opening_proof.save_receipt(root, found.opening)
    for position, (task, proof) in enumerate(zip(found.tasks, found.task_proofs, strict=True)):
        if tasks is None or position in tasks:
            proof.save_receipt(root, task)
    return root


def folder_of(incoming: Path, found: Evidence) -> Path:
    return incoming / artifact(found.job, found.run_id, found.attempt)


def edit_receipt(path: Path, change: Any) -> None:
    document = json.loads(path.read_text(encoding="utf-8"))
    change(document)
    path.write_text(json.dumps(document), encoding="utf-8")


@dataclass(frozen=True)
class Case:
    incoming: Path
    plan_attempt: int | None
    history_attempt: int | None


@pytest.fixture(scope="module")
def cases(
    evidence: dict[str, Evidence], tmp_path_factory: pytest.TempPathFactory
) -> dict[str, Case]:
    root = tmp_path_factory.mktemp("append-downloads")
    plan1, plan2 = evidence["plan-1"], evidence["plan-2"]
    history1, history2, other = evidence["history-1"], evidence["history-2"], evidence["other-run"]
    built: dict[str, Case] = {}

    def start(
        name: str, plan: int | None, history: int | None, *parts: Evidence, flat: bool = False
    ) -> Path:
        incoming = root / name
        incoming.mkdir()
        for found in parts:
            fill(incoming if flat else folder_of(incoming, found), found)
        built[name] = Case(incoming, plan, history)
        return incoming

    start("a first try's plan beside a second try's history", 1, 2, plan1, history2)
    start("both jobs on their first try", 1, 1, plan1, history1)
    start("a plan alone, in folders", 1, None, plan1)
    start("a plan alone, at the top of the download", 1, None, plan1, flat=True)
    start("a history alone, at the top of the download", None, 1, history1, flat=True)
    start("no job named", None, None)
    start("a plan named when the download holds only the history", 1, 2, history2)
    stopped = root / "a history that stopped before its second operation"
    stopped.mkdir()
    fill(folder_of(stopped, history1), history1, tasks=(0,))
    built[stopped.name] = Case(stopped, None, 1)

    beside = start("files at the top beside the folder of the artifact", 1, None, plan1)
    fill(beside, plan1)
    start("files at the top while two jobs are named", 1, 2, plan1, history2, flat=True)
    empty = start("a named history whose artifact holds none of its files", 1, 2, plan1)
    folder_of(empty, history2).mkdir()
    start("an attempt of 0", 0, None, plan1)
    start("an attempt past the run's own", 1, 3, plan1, history2)

    changed = start("a file whose bytes changed", None, 1, history1)
    path = folder_of(changed, history1) / history1.task_proofs[0].path
    path.write_bytes(path.read_bytes() + b"x")

    stale = root / "an older try's file passed as a fresh one"
    stale.mkdir()
    plan1.opening_proof.save_receipt(folder_of(stale, plan2), plan2.opening)
    built[stale.name] = Case(stale, 2, None)

    unlinked = start("a task reading whose opening receipt is missing", 1, None, plan1)
    (folder_of(unlinked, plan1) / plan1.opening.receipt).unlink()

    foreign = start("a receipt of another run", 1, None, plan1)
    source = fill(root / "other-source", other)
    (folder_of(foreign, plan1) / plan1.opening.receipt).write_text(
        (source / other.opening.receipt).read_text(encoding="utf-8"), encoding="utf-8"
    )

    far = start("a path in another day", 1, None, plan1)
    old_path = plan1.opening_proof.path
    new_path = old_path.replace(DAY_FOLDER, DAY_BEFORE_FOLDER)
    assert new_path != old_path
    edit_receipt(
        folder_of(far, plan1) / plan1.opening.receipt,
        lambda document: document.update(writes={new_path: document["writes"][old_path]}),
    )

    two = start("a receipt naming two writes", 1, None, plan1)
    edit_receipt(
        folder_of(two, plan1) / plan1.opening.receipt,
        lambda document: document["writes"].update({plan1.task_proofs[0].path: "0" * 64}),
    )
    broken = start("a receipt that is not JSON", None, 1, history1)
    (folder_of(broken, history1) / history1.opening.receipt).write_text(
        "not json", encoding="utf-8"
    )
    return built


@pytest.fixture(scope="module")
def typescript_verdicts(cases: dict[str, Case]) -> dict[str, Any]:
    return run_harness(
        [
            {
                "name": name,
                "incoming": str(case.incoming),
                "run_id": RUN_ID,
                "attempt": RUN_ATTEMPT,
                "revision": REVISION,
                "head": REVISION,
                "plan_attempt": case.plan_attempt,
                "history_attempt": case.history_attempt,
            }
            for name, case in cases.items()
        ]
    )


def run_harness(request: list[dict[str, Any]]) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the control evidence publish parity gate"
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)],
        cwd=SERVICE,
        input=json.dumps(request),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=240,
    )
    assert completed.returncode == 0, completed.stderr
    verdicts: dict[str, Any] = json.loads(completed.stdout)
    return verdicts


def python_verdict(case: Case) -> dict[str, Any]:
    """What `_readings` admits from the download, or the check its refusal belongs to."""
    try:
        files = [
            [proof.path, proof.sha256]
            for proof in _readings(
                case.incoming,
                run_id=RUN_ID,
                attempt=RUN_ATTEMPT,
                revision=REVISION,
                plan_attempt=case.plan_attempt,
                history_attempt=case.history_attempt,
            )
        ]
    except IntegrityError as error:
        return {"kind": "refused", "id": CHECKS.get(str(error), f"unclassified: {error}")}
    except (ValueError, OSError, StalePayloadError):
        # A receipt that does not parse is a contract failure of the receipt, not a check of the file it names.
        return {"kind": "refused", "id": "receipt-invalid"}
    return {"kind": "admitted", "files": files}


def without_job(verdict: dict[str, Any]) -> dict[str, Any]:
    """The Python verifier names no runner in a refusal; the TypeScript admission does, which is compared apart."""
    return {key: value for key, value in verdict.items() if key != "job"}


def test_both_verifiers_admit_the_same_files_and_refuse_by_the_same_check(
    cases: dict[str, Case], typescript_verdicts: dict[str, Any]
) -> None:
    for name, case in cases.items():
        assert without_job(typescript_verdicts[name]) == python_verdict(case), (
            f"the verifiers disagree: {name}"
        )


def test_the_agreed_verdicts_are_not_all_refusals_and_a_refusal_names_the_runner(
    typescript_verdicts: dict[str, Any],
) -> None:
    """Two verifiers that refused everything would agree and prove nothing."""
    verdict = typescript_verdicts
    assert [
        len(verdict[name]["files"])
        for name in ("a first try's plan beside a second try's history", "no job named")
    ] == [5, 0]
    assert len(verdict["a history that stopped before its second operation"]["files"]) == 2
    refused = {name: row["id"] for name, row in verdict.items() if row["kind"] == "refused"}
    assert refused["files at the top beside the folder of the artifact"] == "layout-mixed"
    assert refused["a named history whose artifact holds none of its files"] == "evidence-absent"
    assert refused["an attempt past the run's own"] == "attempt-outside-run"
    assert refused["a file whose bytes changed"] == "bytes-changed"
    assert refused["an older try's file passed as a fresh one"] == "file-invalid"
    assert refused["a task reading whose opening receipt is missing"] == "host-link"
    assert refused["a receipt of another run"] == "receipt-invalid"
    assert refused["a path in another day"] == "outside-admitted-day"
    named = {name: row["job"] for name, row in verdict.items() if row["kind"] == "refused"}
    assert named["a named history whose artifact holds none of its files"] == "history"
    assert named["an attempt of 0"] == "plan"
    assert named["a file whose bytes changed"] == "history"


def test_a_receipt_of_an_older_stamp_is_the_one_thing_only_the_typescript_admission_refuses(
    evidence: dict[str, Evidence], tmp_path_factory: pytest.TempPathFactory
) -> None:
    plan = evidence["plan-1"]
    incoming = tmp_path_factory.mktemp("older-stamp")
    fill(folder_of(incoming, plan), plan)
    for receipt in (plan.opening.receipt, plan.tasks[0].receipt):
        edit_receipt(
            folder_of(incoming, plan) / receipt,
            lambda document: document.update(version="2026-10-08"),
        )
    case = Case(incoming, 1, None)

    assert python_verdict(case)["kind"] == "admitted"
    verdict = run_harness(
        [
            {
                "name": "older",
                "incoming": str(incoming),
                "run_id": RUN_ID,
                "attempt": RUN_ATTEMPT,
                "revision": REVISION,
                "head": REVISION,
                "plan_attempt": 1,
                "history_attempt": None,
            }
        ]
    )
    assert verdict["older"] == {"kind": "refused", "id": "receipt-invalid", "job": "plan"}
