"""Do the Python appender and the TypeScript owner land the same files, and end with the same exit code?

Temporary. The publish job still runs `utilities/gardener_fingerprint_publish.py`. `services/gardener` holds the
TypeScript owner that replaces it, `src/run-gardener-publish.ts`, and nothing calls it yet, so until the job flips this
test is what says the replacement does what the original does. Each side starts from its own copy of one origin and
its own copy of one download of the control artifacts, both written by the real TypeScript handlers with Python's own
`save_receipt`. The same files must land by the same bytes under the same commit message and committer, and the process
must end with the same exit code, whether the evidence lands, lands again, is refused by a check, or meets a different
blob at a path it may add. The machine is off for these runs, so neither side times its own append; the one measured
run is the TypeScript owner's alone, and the Python verifier must admit the evidence it leaves.
`test_control_publish_typescript_parity.py` compares the two verifiers over many more downloads; this file compares
what the whole job does with them. Delete this file with the Python appender when the job flips.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.gardener.control_fingerprints import Job, Operation, expected, task_file
from idhazh.telemetry import machine_api, machine_evidence
from utilities.gardener_fingerprint_publish import land

from ._garden import a_bare_origin, git, quiet_git, write
from .test_control_evidence_owner_parity import require_machine_runtime, write_measured_root
from .test_control_publish_typescript_parity import (
    RUN_ID,
    Evidence,
    fill,
    folder_of,
    write_native_evidence,
)
from .test_plan_typescript_parity import write_owner_settings

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
OWNER: Final = SERVICE / "src" / "run-gardener-publish.ts"
#: The workflow run that appends, which the control run id ends with, and the attempt it is in: the second.
RUN_NUMBER: Final = RUN_ID.rsplit("-", 1)[1]
ATTEMPT: Final = 2
#: Where the workflow downloads the artifacts for the owner, and where the owner keeps the evidence of its own append.
INCOMING: Final = "backend/var/gardener/publish/incoming"
BUNDLE: Final = "backend/var/gardener/publish/control"
#: The folder the owner keeps its private files in, which the checkout does not track.
IGNORED: Final = "backend/var/\n"


@dataclass(frozen=True)
class World:
    """The revision every checkout is at, and the native evidence written for the commit that is."""

    revision: str
    evidence: dict[str, Evidence]


@dataclass(frozen=True)
class Side:
    """One appender's own copy of the origin, its checkout of it, and the download it reads."""

    origin: Path
    checkout: Path
    incoming: Path
    local: Path


@dataclass(frozen=True)
class Landing:
    """What an appender left: its exit code, the words of its reply, and what `main` holds beyond the revision."""

    exit_code: int
    landing: str | None
    refusal_paths: tuple[str, ...]
    files: dict[str, str]
    commits: tuple[str, ...]
    # What the owner printed to say why, for a failing comparison to show; it is not compared.
    stderr: str = field(default="", compare=False)


def read_seed() -> dict[str, str]:
    """The committed files an append reads from its checkout: the retry policy and the ledger registry."""
    return {
        ".gitignore": IGNORED,
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
        "config/ledgers.json": (CONFIG_DIR / "ledgers.json").read_text(encoding="utf-8"),
    }


@pytest.fixture(scope="module")
def world(tmp_path_factory: pytest.TempPathFactory) -> World:
    """One revision for every case: the origin each side copies is built once, so its commit id is the same."""
    root = tmp_path_factory.mktemp("publish-owner-origin")
    with pytest.MonkeyPatch.context() as patch:
        quiet_git(root, patch)
        revision = git(a_bare_origin(root, read_seed()), "rev-parse", "main").strip()
    native = tmp_path_factory.mktemp("publish-owner-native")
    return World(revision, write_native_evidence(native, revision))


def start_side(root: Path, *, typescript: bool) -> Side:
    """An origin, a checkout that is a clone of it, and, for the owner, the settings a real child reads."""
    root.mkdir()
    origin = a_bare_origin(root, read_seed())
    checkout = root / "checkout"
    git(root, "clone", "--quiet", str(origin), str(checkout))
    if typescript:
        write_owner_settings(checkout)
    incoming = checkout / INCOMING if typescript else root / "incoming"
    return Side(origin, checkout, incoming, root / "local")


def place_download(side: Side, parts: tuple[Evidence, ...], *, flat: bool) -> None:
    """The artifacts the workflow downloaded: each in a folder of its name, or at the top for a download of one."""
    side.incoming.mkdir(parents=True, exist_ok=True)
    for found in parts:
        fill(side.incoming if flat else folder_of(side.incoming, found), found)


def read_landing(
    side: Side,
    revision: str,
    *,
    exit_code: int,
    landing: str | None,
    refusal_paths: tuple[str, ...],
    stderr: str = "",
) -> Landing:
    """The origin's `main` beyond the revision: each changed path with the blob it holds, and each commit's message."""
    changed = git(side.origin, "diff", "--name-only", revision, "main").splitlines()
    commits = git(
        side.origin, "log", "--format=%an <%ae>|%cn <%ce>|%B%x1e", f"{revision}..main"
    ).split("\x1e")
    return Landing(
        exit_code,
        landing,
        refusal_paths,
        {path: git(side.origin, "rev-parse", f"main:{path}").strip() for path in changed},
        tuple(commit.strip() for commit in commits if commit.strip()),
        stderr,
    )


def land_with_python(side: Side, world: World, *, plan: int | None, history: int | None) -> Landing:
    """The Python appender, called as its `main` calls it and ending with the code its `main` ends with."""
    try:
        result = land(
            side.checkout,
            side.incoming,
            side.local,
            run_id=RUN_ID,
            attempt=ATTEMPT,
            revision=world.revision,
            plan_attempt=plan,
            history_attempt=history,
        )
    except (OSError, ValueError, RuntimeError):
        return read_landing(side, world.revision, exit_code=2, landing=None, refusal_paths=())
    return read_landing(
        side,
        world.revision,
        exit_code=result.exit_code,
        landing=str(result.status),
        refusal_paths=tuple(result.refusal_paths),
    )


def run_owner(
    side: Side, world: World, *, plan: int | None, history: int | None, measured: bool = False
) -> subprocess.CompletedProcess[bytes]:
    """The owner as the workflow runs it: only the variables the job gets are set, and only the runner's own are removed."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the publish owner parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener service first: bun install --frozen-lockfile --cwd services/gardener"
    )
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("GITHUB_", "IDHAZH_MACHINE_"))
        and name not in {"RUN_ID", "PLAN_ATTEMPT", "HISTORY_ATTEMPT", "BUN_OPTIONS"}
    }
    env |= {
        "GITHUB_JOB": "publish-fingerprints",
        "GITHUB_SHA": world.revision,
        "GITHUB_RUN_ID": RUN_NUMBER,
        "GITHUB_RUN_ATTEMPT": str(ATTEMPT),
        "RUN_ID": RUN_ID,
        "PLAN_ATTEMPT": "" if plan is None else str(plan),
        "HISTORY_ATTEMPT": "" if history is None else str(history),
    }
    if measured:
        env |= {"GITHUB_ACTIONS": "true", "IDHAZH_MACHINE_APIS_READY": "true"}
    return subprocess.run(
        [bun, "--no-install", "run", str(OWNER)],
        cwd=side.checkout,
        env=env,
        capture_output=True,
        check=False,
        timeout=600,
    )


def land_with_typescript(
    side: Side, world: World, *, plan: int | None, history: int | None
) -> Landing:
    owner = run_owner(side, world, plan=plan, history=history)
    # A reply on stdout is the landing's; a refused check or input prints none and ends with its own line on stderr.
    reply = json.loads(owner.stdout) if owner.stdout else None
    return read_landing(
        side,
        world.revision,
        exit_code=owner.returncode,
        landing=None if reply is None else reply["landing"],
        refusal_paths=() if reply is None else tuple(reply["refusal_paths"]),
        stderr=owner.stderr.decode("utf-8", errors="replace"),
    )


def land_on_both(
    world: World,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    *,
    plan: int | None,
    history: int | None,
    parts: tuple[Evidence, ...],
    flat: bool = False,
    prepare: Callable[[Side], None] | None = None,
    times: int = 1,
) -> tuple[list[Landing], list[Landing]]:
    """The same download over the same origin, landed by each side `times` in turn, and what each one left."""
    quiet_git(tmp_path, monkeypatch)
    # No machine listener is named, so the Python appender is not timed either, as the TypeScript one is not.
    monkeypatch.delenv(machine_api.ORIGIN_ENV, raising=False)
    python = start_side(tmp_path / "python", typescript=False)
    typescript = start_side(tmp_path / "typescript", typescript=True)
    for side in (python, typescript):
        place_download(side, parts, flat=flat)
        if prepare is not None:
            prepare(side)
    monkeypatch.chdir(python.checkout)
    by_python = [land_with_python(python, world, plan=plan, history=history) for _ in range(times)]
    by_typescript = [
        land_with_typescript(typescript, world, plan=plan, history=history) for _ in range(times)
    ]
    return by_python, by_typescript


def paths_of(*runners: Evidence) -> set[str]:
    """The files an append of these runners lands: each one's opening, and each reading linked to it."""
    return {
        path
        for runner in runners
        for path in (runner.opening_proof.path, *(proof.path for proof in runner.task_proofs))
    }


def test_both_appenders_land_the_same_files_and_a_second_run_of_either_lands_nothing_more(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    plan, history = world.evidence["plan-1"], world.evidence["history-2"]

    python, typescript = land_on_both(
        world, tmp_path, monkeypatch, plan=1, history=2, parts=(plan, history), times=2
    )

    for first, second in (python, typescript):
        assert (first.exit_code, first.landing) == (0, "landed"), first.stderr
        assert set(first.files) == paths_of(plan, history)
        assert len(first.commits) == 1
        assert (second.exit_code, second.landing) == (0, "already-on-main"), second.stderr
        assert second.files == first.files and second.commits == first.commits
    assert typescript == python
    assert python[0].commits[0].endswith("|gardener control evidence: 2026-11-30")


def test_both_appenders_land_a_download_of_one_artifact_that_kept_no_folder(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    history = world.evidence["history-1"]

    python, typescript = land_on_both(
        world, tmp_path, monkeypatch, plan=None, history=1, parts=(history,), flat=True
    )

    assert typescript == python
    assert (python[0].exit_code, python[0].landing) == (0, "landed"), python[0].stderr
    assert set(python[0].files) == paths_of(history)


def test_both_appenders_land_nothing_for_a_run_where_no_job_uploaded_evidence(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    python, typescript = land_on_both(
        world, tmp_path, monkeypatch, plan=None, history=None, parts=()
    )

    assert typescript == python
    assert (python[0].exit_code, python[0].landing, python[0].files, python[0].commits) == (
        0,
        "no-changes",
        {},
        (),
    )


def change_bytes_of(found: Evidence) -> Callable[[Side], None]:
    def change(side: Side) -> None:
        path = folder_of(side.incoming, found) / found.task_proofs[0].path
        path.write_bytes(path.read_bytes() + b"x")

    return change


def move_off_the_revision(side: Side) -> None:
    git(
        side.checkout,
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "work the workflow did not check out",
    )


# The last line the owner ends with for each refusal, so a case cannot pass by being refused for another reason.
@pytest.mark.parametrize(
    ("name", "plan", "history", "prepare", "line"),
    [
        ("a file whose bytes changed", 1, 2, "bytes", "CHECK_REFUSED history bytes-changed"),
        (
            "a checkout that is not on the workflow revision",
            1,
            2,
            "revision",
            "CHECK_REFUSED not-on-revision",
        ),
        ("an attempt of 0", 0, None, None, "INPUT"),
        ("an attempt past the run's own", 1, ATTEMPT + 1, None, "INPUT"),
    ],
)
def test_both_appenders_refuse_what_fails_a_check_with_the_same_exit_code_and_land_nothing(
    name: str,
    plan: int | None,
    history: int | None,
    prepare: str | None,
    line: str,
    world: World,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    changes: dict[str | None, Callable[[Side], None] | None] = {
        "bytes": change_bytes_of(world.evidence["history-2"]),
        "revision": move_off_the_revision,
        None: None,
    }

    python, typescript = land_on_both(
        world,
        tmp_path,
        monkeypatch,
        plan=plan,
        history=history,
        parts=(world.evidence["plan-1"], world.evidence["history-2"]),
        prepare=changes[prepare],
    )

    assert typescript == python, name
    assert (python[0].exit_code, python[0].landing, python[0].files) == (2, None, {})
    assert python[0].commits == ()
    assert typescript[0].stderr.splitlines()[-1] == line


def test_both_appenders_refuse_a_different_blob_at_a_path_they_may_add_and_name_it(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    plan, history = world.evidence["plan-1"], world.evidence["history-2"]
    taken = plan.opening_proof.path

    def occupy(side: Side) -> None:
        contender = side.origin.parent / "contender"
        git(side.origin.parent, "clone", "--quiet", str(side.origin), str(contender))
        write(contender / taken, "conflicting bytes\n")
        git(contender, "add", "--", taken)
        git(contender, "commit", "--quiet", "-m", "occupy immutable control path")
        git(contender, "push", "--quiet", "origin", "HEAD:refs/heads/main")

    python, typescript = land_on_both(
        world, tmp_path, monkeypatch, plan=1, history=2, parts=(plan, history), prepare=occupy
    )

    assert typescript == python
    assert (python[0].exit_code, python[0].landing, python[0].refusal_paths) == (
        2,
        "integrity-refused",
        (taken,),
    ), typescript[0].stderr
    # Only the contender's own file is on main, so nothing of the append landed beside it.
    assert set(python[0].files) == {taken}


#: What the Python appender admits of its own evidence is the part of `land` after the named evidence, so `land` is run whole.
#: The owner reads only a bundle the recorder it starts has kept, so the TypeScript admission is given the same bundles directly.
OWN_HARNESS: Final = SERVICE / "test" / "print-own-control-admission.ts"
#: The files of the append job's own bundle that each case holds: its opening, and its reading.
OWN_BUNDLES: Final = (
    ("an opening and its reading", True, True),
    ("an opening and no reading", True, False),
    ("a reading linked to an opening that is not there", False, True),
    ("no file of its own", False, False),
)


def keep_own_bundle(root: Path, found: Evidence, *, opening: bool, reading: bool) -> None:
    """The append job's own bundle as its recorder keeps it: each file with its receipt, as Python's `save_receipt` writes them."""
    root.mkdir(parents=True, exist_ok=True)
    if opening:
        found.opening_proof.save_receipt(root, found.opening)
    if reading:
        for task, proof in zip(found.tasks, found.task_proofs, strict=True):
            proof.save_receipt(root, task)


def admit_own_with_typescript(bundles: dict[str, Path], revision: str) -> dict[str, Any]:
    """What the TypeScript admission decides of each bundle: the paths it admits, or the check that refuses."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the publish owner parity gate"
    completed = subprocess.run(
        [bun, "--no-install", "run", str(OWN_HARNESS)],
        cwd=SERVICE,
        input=json.dumps(
            [
                {
                    "name": name,
                    "bundle": str(bundle),
                    "run_id": RUN_ID,
                    "attempt": ATTEMPT,
                    "revision": revision,
                }
                for name, bundle in bundles.items()
            ]
        ),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=240,
    )
    assert completed.returncode == 0, completed.stderr
    verdicts: dict[str, Any] = json.loads(completed.stdout)
    return verdicts


def test_both_appenders_land_the_own_evidence_a_bundle_holds_and_refuse_the_same_bundles(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    monkeypatch.delenv(machine_api.ORIGIN_ENV, raising=False)
    found = world.evidence["append-2"]
    sides: dict[str, Side] = {}
    for index, (name, opening, reading) in enumerate(OWN_BUNDLES):
        sides[name] = start_side(tmp_path / f"python-{index}", typescript=False)
        keep_own_bundle(sides[name].local, found, opening=opening, reading=reading)

    verdicts = admit_own_with_typescript(
        {name: side.local for name, side in sides.items()}, world.revision
    )

    for name, side in sides.items():
        monkeypatch.chdir(side.checkout)
        landed = land_with_python(side, world, plan=None, history=None)
        if verdicts[name]["kind"] == "refused":
            assert (landed.exit_code, landed.files) == (2, {}), name
        else:
            assert landed.exit_code == 0, name
            assert set(landed.files) == set(verdicts[name]["files"]), name
    # Two admissions that agreed on nothing would prove nothing: the opening lands alone, and a reading with no opening is refused.
    opening_path, reading_path = found.opening_proof.path, found.task_proofs[0].path
    assert verdicts["an opening and its reading"] == {
        "kind": "admitted",
        "files": [opening_path, reading_path],
    }
    assert verdicts["an opening and no reading"] == {"kind": "admitted", "files": [opening_path]}
    assert verdicts["a reading linked to an opening that is not there"] == {
        "kind": "refused",
        "id": "host-link",
        "job": "publish-fingerprints",
    }
    assert verdicts["no file of its own"] == {"kind": "admitted", "files": []}


def test_the_python_verifier_admits_the_evidence_of_its_own_append_that_the_typescript_owner_lands(
    world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    require_machine_runtime()
    quiet_git(tmp_path, monkeypatch)
    plan, history = world.evidence["plan-1"], world.evidence["history-2"]
    side = start_side(tmp_path / "typescript", typescript=True)
    write_measured_root(side.checkout)
    place_download(side, (plan, history), flat=False)

    owner = run_owner(side, world, plan=1, history=2, measured=True)

    stderr = owner.stderr.decode("utf-8", errors="replace")
    assert owner.returncode == 0, stderr
    own = expected(Job.APPEND, run_id=RUN_ID, attempt=ATTEMPT, revision=world.revision)
    reading = task_file(own, Operation.PREPARE_APPEND)
    opened = machine_evidence.read_receipt(side.checkout / BUNDLE, own)
    measured = machine_evidence.read_receipt(side.checkout / BUNDLE, reading)
    assert opened is not None and measured is not None
    machine_evidence.verify_host_link(measured, opened)
    assert isinstance(opened.row, HostHardwareRow)
    assert (opened.row.job, opened.row.pipeline_name, opened.row.task_name) == (
        "publish-fingerprints",
        "gardener",
        "publish-fingerprints",
    )
    assert isinstance(measured.row, TaskPerformanceRow)
    assert (measured.row.task_name, measured.row.outcome) == ("prepare-control-append", "success")
    landed = read_landing(side, world.revision, exit_code=0, landing=None, refusal_paths=())
    assert set(landed.files) == paths_of(plan, history) | {opened.path, measured.path}
    assert landed.commits[0].endswith("|gardener control evidence: 2026-11-30")
