"""Do the Python and the TypeScript shard planners print the same bytes for the same config and dispatch?

Temporary. The plan job still runs `backend/utilities/gardener_shards.py`. `services/gardener` holds the
TypeScript planner that replaces it and the owner that serves it, and nothing calls either yet, so until the job
flips this test is what says the replacement answers as the original does. For the committed config and for
several gardens written to a temp config root, the four step-output lines and the one-line payload match byte
for byte, and a refusal on one side is a refusal of the same kind on the other. A refused config names the same
committed file on both sides: the file its Python refusal text starts with. The owner CLI the plan job will
run, started over a real child, prints those same lines to its stdout, or ends with the code for the same kind
of refusal and, for a refused config, that file and one closed rule. Delete this file, and the harness it runs,
`services/gardener/test/print-gardener-plans.ts`, with `gardener_shards.py` when the job flips.

The script reads two keys of a declaration and the TypeScript planner reads every key through the
contracts, so a declaration the contracts refuse is planned by one and refused by the other. Every
declaration below is a real committed one, so both read it. Each refused case breaks exactly one file: with
two broken files the Python planner names the first in config order and the TypeScript one the first sorted.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
from dataclasses import dataclass, replace
from functools import cache
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT

from utilities import gardener_shards

pytestmark = pytest.mark.contract

SERVICE: Final = REPO_ROOT / "services" / "gardener"
HARNESS: Final = SERVICE / "test" / "print-gardener-plans.ts"
OWNER: Final = SERVICE / "src" / "run-gardener-plan.ts"
DISPATCH: Final = "workflow_dispatch"
#: The code the owner ends with for each kind of refusal the Python planner makes.
OWNER_REFUSAL: Final = {"dispatch": "INPUT", "declaration": "CONFIG_REFUSED"}
#: The one closed rule the owner names after the file of a refused config: a word, or `<issue code>@<key path>`.
OWNER_RULE: Final = r"(?:missing|unreadable|not-json|[a-z]+(?:_[a-z]+)*@[A-Za-z0-9_.*]*)"
#: The real committed declaration each kind of task below starts from.
BASES: Final = {
    "retention": "traces",
    "collection": "workflow-artifacts",
    "compaction": "compact-host-fingerprint",
    "history": "corpus-squash",
}
#: The committed file a refusal of the Gardener config itself names.
GARDENER_CONFIG_FILE: Final = "config/gardener/config/idhazh_gardener.json"


@dataclass(frozen=True)
class Case:
    """One config root and one runner event, and what both planners must do with them."""

    config_root: Path
    event_name: str | None = "schedule"
    event_path: Path | None = None
    #: None means both print the same bytes. A word means both refuse, and name this kind of refusal.
    refusal: str | None = None
    #: The committed file a refused config names on both sides, and None for every other case.
    file: str | None = None


@cache
def read_base_declaration(kind: str) -> dict[str, Any]:
    base: dict[str, Any] = json.loads(
        (CONFIG_DIR / "gardener" / f"{BASES[kind]}.json").read_text(encoding="utf-8")
    )
    return base


def read_declaration(kind: str, status: str = "active") -> dict[str, Any]:
    return {**read_base_declaration(kind), "lifecycle_status": status}


def without(declaration: dict[str, Any], key: str) -> dict[str, Any]:
    return {name: value for name, value in declaration.items() if name != key}


def write_config_root(
    root: Path, shards: int, tasks: dict[str, dict[str, Any]], names: list[str] | None = None,
) -> Path:
    """A config folder with the Gardener config and the declarations, and nothing else in it."""
    folder = root / "config" / "gardener"
    (folder / "config").mkdir(parents=True)
    knobs = {
        "version": "2026-12-21", "task_names": list(tasks) if names is None else names,
        "attempts": shards + 1, "shards": shards, "first_ledger_year": "2026",
    }
    (folder / "config" / "idhazh_gardener.json").write_text(
        json.dumps(knobs), encoding="ascii", newline="\n"
    )
    for name, declaration in tasks.items():
        (folder / f"{name}.json").write_text(
            json.dumps(declaration), encoding="ascii", newline="\n"
        )
    return root / "config"


def build_event_text(**values: object) -> str:
    return json.dumps({"inputs": values})


def write_case(
    root: Path, key: str, *, tasks: dict[str, dict[str, Any]] | None = None, shards: int = 5,
    names: list[str] | None = None, event: str | None = None, event_name: str | None = None,
    refusal: str | None = None, file: str | None = None, config_root: Path | None = None,
) -> Case:
    """One case under its own folder, reading the committed config unless it has `tasks`.

    The runner event is a manual dispatch when it has `event` text or is named one, a schedule otherwise.
    """
    folder = root / key
    folder.mkdir()
    if tasks is not None:
        config_root = write_config_root(folder, shards, tasks, names)
    event_path = None
    if event is not None:
        event_path = folder / "event.json"
        event_path.write_text(event, encoding="ascii", newline="\n")
    name = event_name or (DISPATCH if event is not None else "schedule")
    return Case(config_root or CONFIG_DIR, name, event_path, refusal, file)


@pytest.fixture(scope="module")
def planning_cases(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Case]:
    root = tmp_path_factory.mktemp("planner-parity")
    garden = {
        "compact-feed-health": read_declaration("compaction"),
        "compact-gardener": read_declaration("compaction"),
        "day-validations": read_declaration("retention", "retired"),
        "history": read_declaration("history"),
        "host-fingerprint": read_declaration("retention", "paused"),
        "seen": read_declaration("retention"),
        "telemetry-aggregate": read_declaration("retention"),
        "traces": read_declaration("retention"),
        "trials": read_declaration("retention"),
        "workflow-artifacts": read_declaration("collection"),
    }
    proof_garden = {
        "compact-feed-health": read_declaration("compaction"),
        "compact-host-fingerprint": read_declaration("compaction"),
        "compact-task-performance": read_declaration("compaction", "paused"),
        "corpus-squash": read_declaration("history"),
        "traces": read_declaration("retention"),
    }
    return {
        "the committed config, scheduled": write_case(root, "c1"),
        "the committed config, no event name": Case(CONFIG_DIR, None),
        "the committed config, dispatched with no inputs": write_case(
            root, "c2", event=build_event_text(),
        ),
        "the committed config, force with no proof": write_case(
            root, "c3", event=build_event_text(force="true"),
        ),
        "the committed config, a telemetry proof as words": write_case(
            root, "c4", event=build_event_text(telemetry_proof="true", force="false"),
        ),
        "the committed config, a telemetry proof as booleans": write_case(
            root, "c5", event=build_event_text(telemetry_proof=True, force=False),
        ),
        "seven tasks in five shards": write_case(root, "g1", tasks=garden),
        "three tasks in five shards": write_case(
            root, "g2",
            tasks={name: read_declaration("retention") for name in ("old-days", "rehearsal", "seen")},
        ),
        "names that sort by code point": write_case(
            root, "g3", shards=2,
            tasks={name: read_declaration("retention") for name in ("ab", "a1", "a-b")},
        ),
        "no task the matrix runs": write_case(
            root, "g4",
            tasks={"history": read_declaration("history"), "seen": read_declaration("retention", "paused")},
        ),
        "no task named at all": write_case(root, "g5", tasks={}),
        "a proof over a garden with a paused proof task": write_case(
            root, "g6", tasks=proof_garden, event=build_event_text(telemetry_proof="true"),
        ),
        "a proof whose named task has the wrong kind": write_case(
            root, "g7", tasks={"compact-host-fingerprint": read_declaration("retention")},
            event=build_event_text(telemetry_proof="true"),
        ),
        "a dispatch with no proof over a garden": write_case(
            root, "g8", tasks=garden, event=build_event_text(force="true"),
        ),
        "a forced proof, and no config root to read": write_case(
            root, "r1", event=build_event_text(telemetry_proof="true", force="true"),
            config_root=root / "absent", refusal="dispatch",
        ),
        "a proof flag that is not a boolean": write_case(
            root, "r2", event=build_event_text(telemetry_proof="yes"), refusal="dispatch",
        ),
        "a force beside a proof that is not a boolean": write_case(
            root, "r3", event=build_event_text(telemetry_proof="true", force=1), refusal="dispatch",
        ),
        "inputs that are not an object": write_case(
            root, "r4", event='{"inputs": []}', refusal="dispatch",
        ),
        "an event file that is not JSON": write_case(
            root, "r5", event="not JSON", refusal="dispatch",
        ),
        "a dispatch with no event file": write_case(
            root, "r6", event_name=DISPATCH, refusal="dispatch",
        ),
        "a named declaration that is missing": write_case(
            root, "r7", tasks={"seen": read_declaration("retention")}, names=["seen", "traces"],
            refusal="declaration", file="config/gardener/traces.json",
        ),
        "a task named twice": write_case(
            root, "r8", tasks={"seen": read_declaration("retention")}, names=["seen", "seen"],
            refusal="declaration", file=GARDENER_CONFIG_FILE,
        ),
        "a name that is not a slug": write_case(
            root, "r9", tasks={"Seen": read_declaration("retention")}, refusal="declaration",
            file=GARDENER_CONFIG_FILE,
        ),
        "an active declaration with no kind": write_case(
            root, "r10", tasks={"seen": without(read_declaration("retention"), "kind")},
            refusal="declaration", file="config/gardener/seen.json",
        ),
        "a declaration with no lifecycle_status": write_case(
            root, "r11", tasks={"seen": without(read_declaration("retention"), "lifecycle_status")},
            refusal="declaration", file="config/gardener/seen.json",
        ),
    }


def plan_with_python(case: Case) -> dict[str, Any]:
    """What `gardener_shards.main` decides for the case, in the order it decides it."""
    env: dict[str, str] = {}
    if case.event_name is not None:
        env["GITHUB_EVENT_NAME"] = case.event_name
    if case.event_path is not None:
        env["GITHUB_EVENT_PATH"] = str(case.event_path)
    try:
        allowed = gardener_shards.dispatch_task_filter(env)
    except ValueError:
        return {"refusal": "dispatch", "file": None, "outputs": [], "payload": ""}
    try:
        planned = gardener_shards.plan(case.config_root, allowed_tasks=allowed)
    except SystemExit as refused:
        # The refusal text starts with the committed file it names, then says what is wrong with it.
        return {"refusal": "declaration", "file": str(refused.code).split(" ", 1)[0], "outputs": [], "payload": ""}
    return {
        "refusal": None,
        "file": None,
        "outputs": gardener_shards.outputs(planned, history_allowed=allowed is None),
        "payload": gardener_shards.payload(planned),
    }


@pytest.fixture(scope="module")
def typescript_plans(planning_cases: dict[str, Case]) -> dict[str, dict[str, Any]]:
    """What the TypeScript planner says for every case, from one process."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener planner parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener planner first: bun install --frozen-lockfile --cwd services/gardener"
    )
    request = [
        {
            "name": name, "config_root": str(case.config_root), "event_name": case.event_name,
            "event_path": None if case.event_path is None else str(case.event_path),
        }
        for name, case in planning_cases.items()
    ]
    completed = subprocess.run(
        [bun, "--no-install", "run", str(HARNESS)], cwd=SERVICE, input=json.dumps(request),
        text=True, encoding="utf-8", capture_output=True, check=False, timeout=180,
    )
    assert completed.returncode == 0, completed.stderr
    rows = json.loads(completed.stdout)
    return {row.pop("name"): row for row in rows}


def test_both_planners_print_the_same_bytes_and_refuse_alike(
    planning_cases: dict[str, Case], typescript_plans: dict[str, dict[str, Any]],
) -> None:
    for name, case in planning_cases.items():
        said = plan_with_python(case)
        assert said["refusal"] == case.refusal, f"the Python planner changed its answer: {name}"
        assert said["file"] == case.file, f"the Python planner names another file: {name}"
        assert typescript_plans[name] == said, f"the planners disagree: {name}"


def test_the_agreed_plans_are_not_empty_where_they_should_run_tasks(
    typescript_plans: dict[str, dict[str, Any]],
) -> None:
    """Two planners that both printed nothing would agree and prove nothing."""
    scheduled = typescript_plans["the committed config, scheduled"]["outputs"]
    proof = typescript_plans["the committed config, a telemetry proof as words"]["outputs"]
    assert scheduled[0] == "any_active_task=true"
    assert scheduled[3] == "history_allowed=true"
    assert proof[0] == "any_active_task=true"
    assert proof[3] == "history_allowed=false"
    assert typescript_plans["seven tasks in five shards"]["outputs"][1] == "shard_count=5"
    assert typescript_plans["no task named at all"]["payload"] == (
        '{"any_active_task":false,"matrix":{"include":[]},"shard_count":0,"shards":[]}'
    )


def free_port() -> int:
    """A loopback port nothing listens on now, so no case depends on the committed address being free."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def write_owner_settings(root: Path) -> None:
    """The listener map and the service settings the owner reads under `root/config`: the committed files, on a free port."""
    listeners = json.loads((CONFIG_DIR / "hono-server.json").read_text(encoding="utf-8"))
    listeners["listeners"]["gardener"]["port"] = free_port()
    # A loaded machine can take longer than the committed wait to start a process.
    listeners["supervision"]["readiness_timeout_ms"] = 120_000
    (root / "config").mkdir(exist_ok=True)
    (root / "config" / "hono-server.json").write_text(json.dumps(listeners), encoding="ascii", newline="\n")
    shutil.copyfile(CONFIG_DIR / "gardener-service.json", root / "config" / "gardener-service.json")


def copy_committed_declarations(root: Path) -> None:
    """The committed Gardener config and every declaration it names: a named list, never a folder walk."""
    source = CONFIG_DIR / "gardener"
    target = root / "config" / "gardener"
    (target / "config").mkdir(parents=True)
    shutil.copyfile(source / "config" / "idhazh_gardener.json", target / "config" / "idhazh_gardener.json")
    knobs = json.loads((source / "config" / "idhazh_gardener.json").read_text(encoding="utf-8"))
    for name in knobs["task_names"]:
        shutil.copyfile(source / f"{name}.json", target / f"{name}.json")


def write_owner_case(
    root: Path, key: str, *, tasks: dict[str, dict[str, Any]] | None = None,
    names: list[str] | None = None, event: str | None = None,
) -> tuple[Path, Case]:
    """A checkout root for the owner to run in, and the case the Python planner decides over the same files.

    Without `tasks` the root holds copies of the committed declarations, so what the owner reads is what is committed.
    """
    case = write_case(root, key, tasks=tasks, names=names, event=event)
    checkout = root / key
    if tasks is None:
        copy_committed_declarations(checkout)
        case = replace(case, config_root=checkout / "config")
    write_owner_settings(checkout)
    return checkout, case


@pytest.fixture(scope="module")
def owner_cases(tmp_path_factory: pytest.TempPathFactory) -> dict[str, tuple[Path, Case]]:
    root = tmp_path_factory.mktemp("owner-parity")
    return {
        "the committed config, scheduled": write_owner_case(root, "o1"),
        "the committed config, a telemetry proof": write_owner_case(
            root, "o2", event=build_event_text(telemetry_proof="true", force="false"),
        ),
        "a forced proof": write_owner_case(
            root, "o3", event=build_event_text(telemetry_proof="true", force="true"),
        ),
        "a named declaration that is missing": write_owner_case(
            root, "o4", tasks={"seen": read_declaration("retention")}, names=["seen", "traces"],
        ),
    }


def run_owner(checkout: Path, case: Case) -> subprocess.CompletedProcess[bytes]:
    """The owner CLI the plan job will run, with only the variables the case names set for it."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener owner parity gate"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener service first: bun install --frozen-lockfile --cwd services/gardener"
    )
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("GITHUB_", "IDHAZH_MACHINE_")) and name not in {"RUN_ID", "BUN_OPTIONS"}
    }
    env |= {
        "GITHUB_SHA": "0123456789abcdef0123456789abcdef01234567", "GITHUB_RUN_ID": "17", "GITHUB_RUN_ATTEMPT": "1",
    }
    if case.event_name is not None:
        env["GITHUB_EVENT_NAME"] = case.event_name
    if case.event_path is not None:
        env["GITHUB_EVENT_PATH"] = str(case.event_path)
    return subprocess.run(
        [bun, "--no-install", "run", str(OWNER)], cwd=checkout, env=env, capture_output=True, check=False, timeout=300,
    )


def test_the_owner_prints_the_bytes_the_python_planner_prints_or_ends_with_its_refusal(
    owner_cases: dict[str, tuple[Path, Case]],
) -> None:
    for name, (checkout, case) in owner_cases.items():
        said = plan_with_python(case)
        owner = run_owner(checkout, case)
        stderr = owner.stderr.decode("utf-8", errors="replace")
        if said["refusal"] is None:
            assert owner.returncode == 0, f"the owner failed: {name}: {stderr}"
            # The workflow appends this to its step outputs, so these four lines are all it may print.
            assert owner.stdout == ("\n".join(said["outputs"]) + "\n").encode("ascii"), f"the owner disagrees: {name}"
        else:
            assert owner.returncode == 2, f"the owner did not refuse: {name}: {stderr}"
            assert owner.stdout == b"", f"a refused owner printed step outputs: {name}"
            code = OWNER_REFUSAL[said["refusal"]]
            # A refused config is the code, the file Python names and one closed rule; any other refusal is its code.
            expected = code if said["file"] is None else f"{re.escape(code)} {re.escape(said['file'])} {OWNER_RULE}"
            assert re.fullmatch(expected, stderr.splitlines()[-1]), f"the owner refused differently: {name}: {stderr}"
