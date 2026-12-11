"""Which runtime release does a standalone preparation install?"""

import os
import subprocess
from pathlib import Path
from typing import Final

from utilities.runtime_release import RuntimeRelease

# The step every workflow runs to select a release; a standalone preparation runs the same one.
SELECT_PROGRAM: Final = (
    Path(__file__).resolve().parents[2]
    / "select-runtime-release" / "src" / "run-select-runtime-release.ts"
)
RELEASE_OUTPUT: Final = "llama_cpp_release"


def read_runtime_release() -> RuntimeRelease:
    """The release a job handed over, or else the one the shared selection makes today."""
    declared = os.environ.get("LLAMA_CPP_RELEASE")
    if declared is not None:
        return RuntimeRelease.from_json(declared)
    selection = subprocess.run(
        ["bun", "run", "--no-install", str(SELECT_PROGRAM)],
        capture_output=True, text=True, check=False,
    )
    if selection.returncode != 0:
        raise SystemExit(selection.stderr.strip() or "the runtime selection failed")
    outputs = {
        name: value
        for name, _, value in (line.partition("=") for line in selection.stdout.splitlines())
    }
    return RuntimeRelease.from_json(outputs.get(RELEASE_OUTPUT, ""))
