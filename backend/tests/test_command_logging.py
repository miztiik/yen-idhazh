"""Do command entry points print the same UTC instant on every machine?"""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import pytest

pytestmark = pytest.mark.contract

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXED_INSTANT = datetime(2026, 6, 1, 12, 34, 56, tzinfo=UTC)
FIXED_EPOCH = FIXED_INSTANT.timestamp()
EXPECTED_LINE = "2026-06-01T12:34:56.789Z WARNING utc.oracle fixed command message"

_DRIVER = r"""
import logging
import sys
import time

config_dir, state_root, fixed_epoch = sys.argv[1:]
from idhazh.cli import main

result = main([
    "telemetry", "show", "--date", "2026-06-01", "--config", config_dir,
    "--state-root", state_root,
])
if result:
    raise SystemExit(result)

if hasattr(time, "tzset"):
    time.tzset()
record = logging.LogRecord(
    "utc.oracle", logging.WARNING, "oracle.py", 7, "fixed command message", (), None,
)
record.created = float(fixed_epoch)
record.msecs = 789
if time.localtime(record.created)[:6] == time.gmtime(record.created)[:6]:
    raise RuntimeError("the logging oracle requires a non-UTC process timezone")
root = logging.getLogger()
root.handle(record)
print(f"oracle-state:{root.level}:{len(root.handlers)}:{root.handlers[0].stream is sys.stderr}")
"""


def _can_run_non_utc_oracle() -> bool:
    return hasattr(time, "tzset") or time.localtime(FIXED_EPOCH)[:6] != time.gmtime(
        FIXED_EPOCH
    )[:6]


@pytest.mark.skipif(
    not _can_run_non_utc_oracle(),
    reason="this platform cannot set or provide a non-UTC process timezone",
)
def test_the_command_formats_a_fixed_log_record_in_utc(tmp_path: Path) -> None:
    """The real entry point keeps the record's instant, level and destination."""
    state_root = tmp_path / "state"
    state_root.mkdir()
    environment = os.environ.copy()
    environment["TZ"] = "Europe/Paris"
    environment["PYTHONPATH"] = os.pathsep.join(
        part for part in (str(REPO_ROOT / "backend"), environment.get("PYTHONPATH")) if part
    )

    completed = subprocess.run(
        [
            sys.executable,
            "-c",
            _DRIVER,
            str(REPO_ROOT / "config"),
            str(state_root),
            str(FIXED_EPOCH),
        ],
        check=True,
        capture_output=True,
        cwd=REPO_ROOT,
        env=environment,
        text=True,
    )

    assert EXPECTED_LINE in completed.stderr.splitlines()
    assert f"oracle-state:{logging.INFO}:1:True" in completed.stdout.splitlines()
