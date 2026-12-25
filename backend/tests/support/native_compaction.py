"""How does a Python test compact its own checkout with the TypeScript Gardener?"""

from __future__ import annotations

import json
import shutil
import subprocess
from datetime import date
from pathlib import Path

from support.paths import REPO_ROOT


def compact(
    root: Path, task: str, today: date, *,
    changes: dict[str, object], period_range: tuple[str, str] | None = None,
) -> dict[str, object]:
    """The pass one committed compaction declaration, with these knobs changed, makes over `root`."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to compact with the TypeScript Gardener"
    completed = subprocess.run(
        [bun, "run", "test/print-committed-compaction.ts"],
        cwd=REPO_ROOT / "services" / "gardener",
        input=json.dumps({
            "root": str(root), "task": task, "today": today.isoformat(),
            "period_range": period_range, "changes": changes,
        }),
        capture_output=True, text=True, timeout=120, check=False,
    )
    assert completed.returncode == 0, completed.stderr
    passed: dict[str, object] = json.loads(completed.stdout)
    assert passed["fault"] is None, passed
    return passed
