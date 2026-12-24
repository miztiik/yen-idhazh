"""Which git repositories does a publishing test push to and work in?

A bare repository standing in for origin and a clone of it, so a publisher
pushes to something that answers the way GitHub does, with no network. Git runs
with no machine configuration to fall back on, so a developer's own settings - a
signing key, a hook, an identity - cannot make a test pass or fail.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
from pathlib import Path
from typing import Final

import pytest
from fixture_git import command as fixture_git_command
from origin_template import copy_origin, template

from support.paths import CONFIG_DIR

#: Who the seed commits are by. Not the repository's identity, on purpose: a
#: commit the code under test made is told from the seed by its author.
_SEED_IDENTITY: Final = (
    "-c",
    "user.name=Scripted Origin",
    "-c",
    "user.email=origin@example.invalid",
)


def quiet_git(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Git in this process and its children, with no machine configuration at all.

    The variables a GitHub step sets go too, because CI runs these tests inside
    one: a publisher driven here must not write into the CI job's own outputs or
    summary page.
    """
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    (home / "gitconfig").write_text("[core]\n\tlongpaths = true\n", encoding="ascii", newline="\n")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(home / "gitconfig"))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_TERMINAL_PROMPT", "0")
    for variable in ("GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "GITHUB_ACTIONS"):
        monkeypatch.delenv(variable, raising=False)


def git(repo: Path, *args: str) -> str:
    """One git command in `repo`, as the seed's author, raising on failure."""
    done = subprocess.run(
        fixture_git_command(repo, *_SEED_IDENTITY, *args),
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


def an_origin(root: Path, files: dict[str, str]) -> tuple[Path, Path]:
    """A private bare origin holding these files in one commit, and a clone of it to work in.

    The origin is built once per session for each distinct set of files and
    copied here, so the commit behind it is paid once. The copy is the test's
    own: it pushes to it, and nothing writes to what was copied.
    """
    files = {
        "config/data-delivery.json": (CONFIG_DIR / "data-delivery.json").read_text(encoding="utf-8"),
        **files,
    }
    held = hashlib.sha256(json.dumps(files, sort_keys=True).encode("utf-8")).hexdigest()
    built, unbuilt = template(("origin", held))
    if unbuilt:
        _build_origin(built, files)
    origin = root / "origin.git"
    copy_origin(built, origin)
    checkout = root / "checkout"
    git(root, "clone", "--quiet", str(origin), str(checkout))
    return origin, checkout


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
