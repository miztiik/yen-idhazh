"""Where is one writer's committed trace filed?"""

from __future__ import annotations

from pathlib import Path

import pytest

from idhazh.contracts.base import ServerJob
from idhazh.ledger import overlay_registry, use_registry
from idhazh.telemetry.traces import committed_trace_path, committed_trace_relpath


def test_a_committed_trace_relpath_names_the_writer_under_the_day_it_ran() -> None:
    """state/traces/<YYYY>/<MM>/<DD>/<run>-<attempt>-<job>-<shard>.jsonl.

    The three directories are the run's own date and the name is the identity of
    the one writer that can have written the file - the same four elements every
    day tree spells, so two jobs of one run and two attempts at one job never
    arrive at one path.
    """
    assert (
        committed_trace_relpath(run_id="2026-08-21-1", attempt=1, job=ServerJob.WORK, shard=0)
        == "state/traces/2026/08/21/2026-08-21-1-1-work-00.jsonl"
    )


def test_the_shard_is_zero_padded_and_a_multi_digit_ordinal_survives() -> None:
    assert (
        committed_trace_relpath(run_id="2026-08-21-12", attempt=2, job=ServerJob.WORK, shard=3)
        == "state/traces/2026/08/21/2026-08-21-12-2-work-03.jsonl"
    )


def test_a_committed_trace_path_sits_under_its_run_day(tmp_path: Path) -> None:
    state = tmp_path / "state"
    path = committed_trace_path(
        state, run_id="2026-08-21-1", attempt=1, job=ServerJob.WORK, shard=0
    )
    assert path == state / "traces" / "2026" / "08" / "21" / "2026-08-21-1-1-work-00.jsonl"


def test_an_active_trial_registry_moves_only_the_trace_root(tmp_path: Path) -> None:
    state = tmp_path / "state"
    with use_registry(overlay_registry(("pipeline-tests", "sample"))):
        path = committed_trace_path(
            state, run_id="2026-08-21-1", attempt=1, job=ServerJob.WORK, shard=0
        )
        relative = committed_trace_relpath(
            run_id="2026-08-21-1", attempt=1, job=ServerJob.WORK, shard=0
        )

    suffix = Path("raw") / "traces" / "pipeline-tests" / "sample" / "2026" / "08" / "21"
    suffix /= "2026-08-21-1-1-work-00.jsonl"
    assert path == state / suffix
    assert relative == f"state/{suffix.as_posix()}"


def test_a_run_id_that_is_not_a_date_and_ordinal_is_refused() -> None:
    with pytest.raises(ValueError, match="not <YYYY>-<MM>-<DD>-<ordinal>"):
        committed_trace_relpath(run_id="2026-08-21", attempt=1, job=ServerJob.WORK, shard=0)
