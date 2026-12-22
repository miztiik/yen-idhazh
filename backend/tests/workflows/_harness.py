"""Test helpers for isolated repositories and named standalone programs."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from fixture_git import command as fixture_git_command
from origin_template import copy_origin, template
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

PROBE_URL_VALUE = "http://127.0.0.1:8080"
START_SERVER_MODULE = REPO_ROOT / "backend" / "utilities" / "model_runtime.py"

PRUNE_PUSH_MODULE = REPO_ROOT / "backend" / "utilities" / "corpus_history.py"
SQUASH_DUE_MODULE = REPO_ROOT / "backend" / "utilities" / "corpus_squash_due.py"
GARDENER_PLAN_MODULE = REPO_ROOT / "backend" / "utilities" / "gardener_shards.py"
CRASH_TRACE_MODULE = REPO_ROOT / "backend" / "idhazh" / "crash_trace.py"
PACKAGE_INIT_MODULE = REPO_ROOT / "backend" / "idhazh" / "__init__.py"
PUBLISH_DECISION_MODULE = REPO_ROOT / "backend" / "utilities" / "publish_decision.py"

#: What the publication check runs, from a checkout's frontend, to project a day whose items
#: carry section labels for serving. The projector imports nothing else when it runs.
PROJECTOR_FILES = (
    "frontend/asset-base.js",
    "frontend/scripts/stage-publication.mjs",
    "frontend/scripts/staged-publication.mjs",
    "frontend/src/lib/payload/project.ts",
)



def projector_files() -> dict[str, str]:
    """The named projector files as an origin's seed, so every clone can project a day."""
    return {name: read_text(REPO_ROOT / name) for name in PROJECTOR_FILES}


def _copy_config(target: Path, *, models_file: str | None = None) -> None:
    """Copy only the named configs used by these tests."""
    pointer = json.loads(read_text(CONFIG_DIR / "idhazh.json"))["models_file"]
    names = (
        "idhazh.json",
        "llm_council.json",
        "judges/content-similarity-judge.json",
        "judges/model-guardrails-judge.json",
        "cluster-stories/settings.json",
        "cluster-stories/presets/initial.json",
        "sources.json",
        "taxonomy.json",
        "watchlist.json",
        "appearance.json",
        "hono-server.json",
        "pipeline-tests.json",
        "push-retry.json",
        "ledgers.json",
        pointer,
    )
    for name in names:
        destination = target / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(CONFIG_DIR / name, destination)
    if models_file is not None and models_file != pointer:
        destination = target / models_file
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(CONFIG_DIR / pointer, destination)


def _isolated_env(tmp_path: Path) -> dict[str, str]:
    """Run Git without machine identity, global config, or inherited step outputs."""
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    if sys.platform == "win32":
        (home / "gitconfig").write_text("[core]\n\tlongpaths = true\n", encoding="ascii")
    return {
        **{
            name: value
            for name, value in os.environ.items()
            if name not in {"GITHUB_OUTPUT", "PUSH_RETRY_CONFIG"}
        },
        "HOME": str(home),
        "USERPROFILE": str(home),
        "GIT_CONFIG_GLOBAL": str(home / "gitconfig"),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }


def _git(repo: Path, env: dict[str, str], *args: str) -> str:
    completed = subprocess.run(
        fixture_git_command(
            repo,
            "-c",
            "user.name=Scripted Origin",
            "-c",
            "user.email=origin@example.invalid",
            *args,
        ),
        cwd=repo,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return completed.stdout


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="ascii", newline="\n")


def _seed_ledger(staged: str) -> str:
    return staged if staged.endswith((".csv", ".json")) else f"{staged}/ledger.csv"


def _fast_push_retry() -> dict[str, Any]:
    config: dict[str, Any] = json.loads(read_text(CONFIG_DIR / "push-retry.json"))
    config.update(base_step_seconds=0.003, ceiling_seconds=0.024)
    return config


def _seed_scripted_origin(root: Path, staged_paths: Sequence[str]) -> None:
    env = _isolated_env(root)
    origin = root / "origin.git"
    _git(root, env, "init", "--bare", "-b", "main", str(origin))
    seed = root / "seed"
    _git(root, env, "clone", str(origin), str(seed))
    for index, staged in enumerate(staged_paths):
        _write(seed / _seed_ledger(staged), f"header\nrow-{index}\n")
    _write(seed / "docs" / "unrelated.md", "seed\n")
    _write(seed / "runner-noise.txt", "clean\n")
    _write(seed / ".gitattributes", read_text(REPO_ROOT / ".gitattributes"))
    _write(seed / ".gitignore", read_text(REPO_ROOT / ".gitignore"))
    _write(seed / "config/push-retry.json", json.dumps(_fast_push_retry()) + "\n")
    _git(
        seed,
        env,
        "add",
        ".gitattributes",
        ".gitignore",
        "config/push-retry.json",
        "docs",
        "runner-noise.txt",
        *staged_paths,
    )
    _git(seed, env, "commit", "-m", "seed")
    _git(seed, env, "push", "-u", "origin", "main")


def _scripted_origin(
    tmp_path: Path, env: dict[str, str], staged_paths: Sequence[str]
) -> tuple[Path, Path]:
    """Create a private bare origin and the clone a job would check out."""
    root, unbuilt = template(("scripted", *staged_paths))
    if unbuilt:
        _seed_scripted_origin(root, staged_paths)
    origin = tmp_path / "origin.git"
    copy_origin(root, origin)
    runner = tmp_path / "runner"
    _git(tmp_path, env, "clone", str(origin), str(runner))
    return origin, runner


def _race(tmp_path: Path, env: dict[str, str], relative: str, text: str) -> None:
    """Push a competing change to the scripted origin."""
    other = tmp_path / "other"
    if not other.exists():
        _git(tmp_path, env, "clone", str(tmp_path / "origin.git"), str(other))
    _write(other / relative, text)
    _git(other, env, "add", relative)
    _git(other, env, "commit", "-m", "racing change")
    _git(other, env, "push", "origin", "main")
