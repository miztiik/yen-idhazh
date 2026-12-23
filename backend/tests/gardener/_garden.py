"""What does every gardener test build before it asks its question?

Three things, each real. A config folder: the committed `config/idhazh.json`,
`config/appearance.json` and `config/gardener/config/idhazh_gardener.json`, with declarations
copied in from a fixture tree under `tests/fixtures/gardener/`. A package of
task modules, imported from `tests/fixtures/gardener/task_packages/` - real
modules that do real work through the real core. And a checkout with a bare
repository standing in for origin, so the commit loop pushes to something that
answers the way GitHub does, with no network (CLAUDE.md section 13).

Git runs with no machine configuration to fall back on, so a developer's own
settings - a signing key, a hook, an identity - cannot make a test pass or fail.
"""

from __future__ import annotations

import hashlib
import importlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path
from types import ModuleType
from typing import Any, Final
from uuid import uuid4

import pytest
from fixture_git import command as fixture_git_command
from origin_template import copy_origin, template
from support.paths import CONFIG_DIR, FIXTURES_DIR, REPO_ROOT

from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener.registry import TaskModule

GARDENER_FIXTURES: Final = FIXTURES_DIR / "gardener"
TASK_PACKAGES: Final = GARDENER_FIXTURES / "task_packages"

#: The committed files a gardener config folder needs beside its declarations.
COMMITTED_FILES: Final = (
    "idhazh.json",
    "ledgers.json",
    "appearance.json",
    "data-delivery.json",
    "gardener/config/idhazh_gardener.json",
)

#: The task declarations these integration fixtures exercise, not a directory census.
COMMITTED_DECLARATIONS: Final = (
    "compact-content-similarity-judge-pair-verdicts.json",
    "compact-content-similarity-judge-holdout-pairs.json",
    "compact-council-run-records.json",
    "compact-counterfactual-scores.json",
    "compact-feed-health.json",
    "compact-feed-retirements.json",
    "compact-gardener.json",
    "compact-host-fingerprint.json",
    "compact-item-health.json",
    "compact-published.json",
    "compact-seen.json",
    "compact-story-clusters.json",
    "compact-story-grouping.json",
    "compact-summary-quality-evals.json",
    "compact-visual-prunes.json",
    "compact-visual-design-attempts.json",
    "corpus-squash.json",
    "digest-fragments.json",
    "telemetry-aggregate.json",
    "traces.json",
    "trials.json",
    "visual-prune.json",
    "workflow-artifacts.json",
    "workflow-runs.json",
)

TASK_MODULES: Final = (
    "collection",
    "compaction",
    "corpus_squash",
    "digest_fragments",
    "telemetry_aggregate",
    "traces",
    "trials",
    "visual_prune",
)

FIXTURE_DECLARATIONS: Final = {
    "garden": (
        "compact-gardener.json",
        "compact-feed-health.json",
        "day-validations.json",
        "history.json",
        "host-fingerprint.json",
        "seen.json",
        "telemetry-aggregate.json",
        "traces.json",
        "trials.json",
        "workflow-artifacts.json",
    ),
    "runner": ("compact-gardener.json", "old-days.json", "rehearsal.json"),
    "breaks": ("broken.json", "defect.json", "old-days.json"),
}

#: Who the seed commits are by. Not the repository's identity, on purpose: a
#: commit the gardener made is told from the seed by its author.
SEED_IDENTITY: Final = (
    "-c",
    "user.name=Scripted Origin",
    "-c",
    "user.email=origin@example.invalid",
)

#: One download a partial clone starts for itself, as a `GIT_TRACE` log records
#: it: a fetch handed the ids of the files it lacks on its input.
LAZY_FETCH: Final = re.compile(r"run_command: .*fetch.*--filter=blob:none --stdin")

#: How GitHub's tree API is asked for metadata from one named directory.
_TREE_ROUTE: Final = re.compile(r"git/trees/([0-9a-f]{40})")


def a_config(root: Path, *declarations: Path) -> Path:
    """A config folder under `root`: the committed files, plus these declarations.

    Each argument is a declaration file, a fixture folder, or the committed
    task folder, whose named integration inputs are copied. Local host collection
    is on; external placement and the bandwidth benchmark are off.
    """
    config_dir = root / "config"
    (config_dir / "gardener" / "config").mkdir(parents=True, exist_ok=True)
    for name in COMMITTED_FILES:
        shutil.copyfile(CONFIG_DIR / name, config_dir / name)
    app_config = config_dir / "idhazh.json"
    app_settings = json.loads(app_config.read_text(encoding="utf-8"))
    app_settings["observability"].update(
        host_fingerprint=True,
        host_fingerprint_bandwidth_jobs=[],
        host_fingerprint_placement_enabled=False,
    )
    app_config.write_text(json.dumps(app_settings, indent=2) + "\n", encoding="utf-8")
    task_names: set[str] = set()
    for given in declarations:
        if given == CONFIG_DIR / "gardener":
            configured = json.loads(
                (config_dir / "gardener/config/idhazh_gardener.json").read_text(encoding="utf-8")
            )["task_names"]
            sources = [given / f"{name}.json" for name in configured]
        elif given.parent == GARDENER_FIXTURES:
            sources = [given / name for name in FIXTURE_DECLARATIONS[given.name]]
        elif given.is_dir():
            raise ValueError(f"test declarations must be named, not listed: {given}")
        else:
            sources = [given]
        for source in sources:
            shutil.copyfile(source, config_dir / "gardener" / source.name)
            task_names.add(source.stem)
    gardener_config = config_dir / "gardener/config/idhazh_gardener.json"
    gardener_settings = json.loads(gardener_config.read_text(encoding="utf-8"))
    gardener_settings["task_names"] = sorted(task_names)
    gardener_config.write_text(
        json.dumps(gardener_settings, indent=2) + "\n", encoding="utf-8"
    )
    return config_dir


def planner_raw_fixture(
    root: Path, which: LedgerName, *, day: str | None = None, execution: int = 1
) -> Path:
    """Write one recorded planner row through its real native contract and Parquet writer.

    The row is the entry-point fixture's, or, with `day` named, the writer's planner
    recording of that UTC day, `execution` telling two runs of the day apart.
    """
    bun = shutil.which("bun")
    if bun is None:
        raise RuntimeError("planner fixtures require the installed Bun runtime")
    writer = (REPO_ROOT / "packages/ledger-file-writer/src/index.ts").as_uri()
    recordings = (REPO_ROOT / "packages/ledger-file-writer/test/planner-recordings.ts").as_uri()
    fixture = (FIXTURES_DIR / "feed-ingest-plan/entry-points" / f"{which.value}.rows.json")
    recorded = "" if day is None else f"{json.dumps(day)}, 1, {execution}"
    row = (
        f"(await Bun.file({json.dumps(str(fixture))}).json())[0]"
        if day is None
        else "recording.row"
    )
    script = (
        f"import {{ persistLedger }} from {json.dumps(writer)};\n"
        f"import {{ plannerRecordings }} from {json.dumps(recordings)};\n"
        "if (Bun.which('git') !== null) throw new Error('Fixture generation requires Git unavailable');\n"
        f"const ledger = {json.dumps(which.value)};\n"
        f"const recording = plannerRecordings({recorded}).find(record => record.name === ledger);\n"
        "if (!recording) throw new Error('The fixture needs a current planner contract');\n"
        f"const row = {row};\n"
        "const result = await persistLedger({ ledger, rowContract: recording.contract, rows: [row],\n"
        f"outputRoot: {json.dumps(str(root / 'state'))},\n"
        "registryEntry: { name: ledger, family: 'feed-ingest-plan', grain: 'raw-and-compact',\n"
        "lifecycle_status: 'active', prefix: ['feed-ingest-plan', ledger] },\n"
        "ledgerSettings: { format: 'parquet', compression_raw: 'snappy', compression_compact: 'zstd' },\n"
        "period: { tier: 'raw', covers: row.date } });\n"
        "if (result.status !== 'written' || result.files.length !== 1) throw new Error('No native fixture file');\n"
        "console.log(JSON.stringify({ path: `state/${result.files[0].path}` }));\n"
    )
    completed = subprocess.run(
        [bun, "-e", script],
        cwd=REPO_ROOT,
        env=os.environ | {"PATH": str(Path(bun).parent), "Path": str(Path(bun).parent)},
        capture_output=True,
        text=True,
        check=True,
    )
    result = json.loads(completed.stdout)
    if not isinstance(result, dict):
        raise ValueError("the native planner fixture returned no result object")
    path = result.get("path")
    if not isinstance(path, str):
        raise ValueError("the native planner fixture returned no file path")
    return root / path


def task_package(name: str, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """One fixture package, imported by its name from the fixture folder, for one test."""
    monkeypatch.syspath_prepend(str(TASK_PACKAGES))
    return importlib.import_module(name)


def named_task_modules() -> dict[str, TaskModule]:
    """Import the named task implementations without discovering the source tree."""
    modules: dict[str, TaskModule] = {}
    for stem in TASK_MODULES:
        module = importlib.import_module(f"idhazh.gardener.tasks.{stem}")
        modules[stem] = TaskModule(stem=stem, kind=module.KIND, run=module.run)
    return modules


def named_task_package(root: Path, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """Build a discoverable package from named real sources, never a source-tree walk."""
    name = f"garden_tasks_{uuid4().hex}"
    folder = root / name
    folder.mkdir()
    source = REPO_ROOT / "backend" / "idhazh" / "gardener" / "tasks"
    for stem in (
        "__init__",
        "_compact_tree",
        "_daily_period",
        "_monthly_period",
        "_yearly_period",
        *TASK_MODULES,
    ):
        shutil.copyfile(source / f"{stem}.py", folder / f"{stem}.py")
    monkeypatch.syspath_prepend(str(root))
    return importlib.import_module(name)


def quiet_git(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Git in this process and its children, with no machine configuration at all.

    The variables a GitHub step sets go too, because CI runs these tests inside
    one: a shard driven here must not write into the CI job's own outputs or
    summary page, or write the workflow commands only a shard's own step may.
    """
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    if sys.platform == "win32":
        (home / "gitconfig").write_text("[core]\n\tlongpaths = true\n", encoding="ascii")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(home / "gitconfig"))
    (home / "gitconfig").write_text(
        "[core]\n\tlongpaths = true\n", encoding="ascii", newline="\n"
    )
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_TERMINAL_PROMPT", "0")
    for variable in ("GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "GITHUB_ACTIONS"):
        monkeypatch.delenv(variable, raising=False)


def git(repo: Path, *args: str) -> str:
    """One git command in `repo`, as the seed's author, raising on failure."""
    done = subprocess.run(
        fixture_git_command(repo, *SEED_IDENTITY, *args),
        cwd=repo,
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, f"git {' '.join(args)} failed: {done.stderr}"
    return done.stdout


def write(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")
    return path


def _build_origin(root: Path, files: dict[str, str]) -> None:
    """The bare origin holding these files in one commit, built in a template folder."""
    origin = root / "origin.git"
    git(root, "init", "--quiet", "--bare", "-b", "main", str(origin))
    seed = root / "seed"
    git(root, "clone", "--quiet", str(origin), str(seed))
    for relative, text in {"README.md": "seed\n", **files}.items():
        write(seed / relative, text)
    git(seed, "add", "--all")
    git(seed, "commit", "--quiet", "-m", "seed")
    git(seed, "push", "--quiet", "origin", "HEAD:refs/heads/main")


def a_bare_origin(root: Path, files: dict[str, str]) -> Path:
    """A private bare origin holding these files in one commit.

    The origin is built once per session for each distinct set of files and
    copied here, so the commit behind it is paid once. The copy is the test's
    own: it pushes to it, and nothing writes to what was copied.
    """
    files = {
        "config/data-delivery.json": (CONFIG_DIR / "data-delivery.json").read_text(encoding="utf-8"),
        **files,
    }
    held = hashlib.sha256(json.dumps(files, sort_keys=True).encode("utf-8")).hexdigest()
    built, unbuilt = template(("garden", held))
    if unbuilt:
        _build_origin(built, files)
    origin = root / "origin.git"
    copy_origin(built, origin)
    return origin


def an_origin(root: Path, files: dict[str, str]) -> tuple[Path, Path]:
    """A bare origin holding these files in one commit, and a clone of it to work in."""
    origin = a_bare_origin(root, files)
    checkout = root / "checkout"
    git(root, "clone", "--quiet", str(origin), str(checkout))
    return origin, checkout


def read_origin(origin: Path, destination: Path, *paths: str) -> Path:
    """These paths of the origin's `main`, written under `destination` without a clone."""
    packed = subprocess.run(
        fixture_git_command(origin, "archive", "--format=tar", "main", *paths),
        cwd=origin,
        env=os.environ.copy(),
        capture_output=True,
        check=True,
    ).stdout
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(packed)) as archive:
        archive.extractall(destination, filter="data")
    return destination


def on_origin(origin: Path, relative: str) -> str | None:
    """What `main` on the origin holds at this path, or None when it holds nothing.

    Read as bytes, because a record is parquet: text decoding would fail on it
    in the reader thread and look like a file that never landed.
    """
    done = subprocess.run(
        fixture_git_command(origin, "show", f"main:{relative}"),
        cwd=origin,
        env=os.environ.copy(),
        capture_output=True,
        check=False,
    )
    return done.stdout.decode("utf-8", errors="replace") if done.returncode == 0 else None


def commits_on(origin: Path) -> list[str]:
    """Every commit on the origin's `main`, newest first, as `author: subject`."""
    return git(origin, "log", "--format=%an <%ae>: %s", "main").splitlines()


def a_hook(origin: Path, body: str) -> None:
    """A pre-receive hook on the origin, the way a racing push or a refusal is staged."""
    hook = origin / "hooks" / "pre-receive"
    hook.write_text(f"#!/bin/sh\n{body}\n", encoding="ascii", newline="\n")
    hook.chmod(0o755)


def a_partial_clone(root: Path, origin: Path, *cone: str, name: str = "shard") -> Path:
    """A wake's shard: a depth-1 partial clone of `origin` whose checkout holds only `cone`.

    A `file://` address, because a plain local clone copies every file and would
    hide a file the shard never downloaded; the origin serves the filter a
    partial clone asks for, and the objects it asks for later.
    """
    git(origin, "config", "uploadpack.allowFilter", "true")
    git(origin, "config", "uploadpack.allowAnySHA1InWant", "true")
    shard = root / name
    git(
        root,
        "clone",
        "--quiet",
        "--filter=blob:none",
        "--depth=1",
        "--sparse",
        origin.as_uri(),
        str(shard),
    )
    git(shard, "sparse-checkout", "set", "--cone", *cone)
    git(shard, "config", "index.sparse", "true")
    return shard


def lazy_fetches(trace: Path) -> int:
    """How many downloads a partial clone started for itself, in a `GIT_TRACE` log."""
    if not trace.is_file():
        return 0
    logged = trace.read_text(encoding="utf-8", errors="replace").splitlines()
    return sum(1 for line in logged if LAZY_FETCH.search(line))


class OriginTrees:
    """GitHub's nonrecursive tree metadata, answered by the origin's own Git."""

    def __init__(self, origin: Path) -> None:
        self._origin = origin
        #: Every directory tree asked about, in order.
        self.asked: list[str] = []

    def read(self, path: str) -> dict[str, Any]:
        found = _TREE_ROUTE.fullmatch(path)
        assert found is not None, f"only a named tree is asked for, not {path}"
        oid = found[1]
        self.asked.append(oid)
        members: list[dict[str, Any]] = []
        for row in git(self._origin, "ls-tree", "-l", "-z", oid).split("\0"):
            if row:
                metadata, name = row.split("\t", 1)
                mode, kind, child, size = metadata.split()
                member: dict[str, Any] = {"mode": mode, "type": kind, "sha": child, "path": name}
                if kind == "blob":
                    member["size"] = int(size)
                members.append(member)
        return {"sha": oid, "tree": members, "truncated": False}
