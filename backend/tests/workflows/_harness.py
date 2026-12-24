"""Test helpers for isolated repositories and named configs."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from fixture_git import command as fixture_git_command
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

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
