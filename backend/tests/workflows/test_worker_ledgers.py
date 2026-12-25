"""Does a committed file that one writer owns take no merge driver?"""

from __future__ import annotations

import subprocess

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.base import ServerJob
from idhazh.telemetry.traces import committed_trace_relpath

pytestmark = pytest.mark.workflow

SUBSTITUTED_DATE = "2026-10-09"


def test_a_file_one_writer_owns_takes_no_merge_driver() -> None:
    one_writer = [
        committed_trace_relpath(
            run_id=f"{SUBSTITUTED_DATE}-1", attempt=1, job=ServerJob.WORK, shard=1
        )
    ]
    answered = subprocess.run(
        ["git", "check-attr", "merge", "--", *one_writer],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.splitlines()
    assert answered == [f"{path}: merge: unspecified" for path in one_writer]
