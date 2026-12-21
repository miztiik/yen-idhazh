"""Does the operator's prune load no gardener module?

`idhazh telemetry prune`, the ledger prune behind it and `idhazh telemetry item`
share a few modules with the gardener. Those live in `idhazh` itself, so the
gardener can be deleted without breaking either command. Checked in a fresh
interpreter, because this process has imported the gardener long before this
test runs.
"""

from __future__ import annotations

import os
import subprocess
import sys

import pytest
from support.paths import REPO_ROOT

pytestmark = pytest.mark.contract

#: The modules that read a pass record, an error's meaning or a retention window.
COMMANDS = (
    "idhazh.telemetry.prune",
    "idhazh.telemetry.door_prune",
    "idhazh.telemetry.item",
    "idhazh.telemetry.cli",
)


def test_importing_the_prune_and_the_item_command_loads_no_gardener_module() -> None:
    body = (
        "import importlib, sys\n"
        f"for name in {COMMANDS!r}:\n"
        "    importlib.import_module(name)\n"
        "loaded = sorted(\n"
        "    name for name in sys.modules\n"
        "    if name == 'idhazh.gardener' or name.startswith('idhazh.gardener.')\n"
        ")\n"
        "sys.exit('loaded ' + ', '.join(loaded) if loaded else 0)\n"
    )
    done = subprocess.run(
        [sys.executable, "-c", body],
        capture_output=True,
        text=True,
        check=False,
        env=os.environ | {"PYTHONPATH": str(REPO_ROOT / "backend")},
        cwd=str(REPO_ROOT),
    )
    assert done.returncode == 0, done.stderr or done.stdout
