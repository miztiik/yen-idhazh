"""How does a Python parity test ask the Gardener's TypeScript package a question and read its answer?

One harness script under `services/gardener/test/` reads a JSON request on standard input and prints one JSON
answer on standard output. Temporary, with the parity tests that call it: all of them go with the Python runner.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Final

from support.paths import REPO_ROOT

SERVICE: Final = REPO_ROOT / "services" / "gardener"


def run_harness(
    harness: Path,
    request: Any,
    *,
    env: Mapping[str, str] | None = None,
    cwd: Path = SERVICE,
    timeout: int = 900,
) -> Any:
    """Run `harness` with `request` on its input and return what it printed, read as JSON."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener parity gates"
    assert (SERVICE / "node_modules").is_dir(), (
        "Install the Gardener package first: bun install --frozen-lockfile --cwd services/gardener"
    )
    done = subprocess.run(
        [bun, "--no-install", "run", str(harness)],
        cwd=cwd,
        env=None if env is None else dict(env),
        input=json.dumps(request),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=timeout,
    )
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)
