"""Does a run record carry the shard count it was handed, and read without one?"""

from __future__ import annotations

import pytest

from idhazh.contracts.run_manifest import RunRecord, RunStatus

pytestmark = pytest.mark.contract


def test_the_manifest_records_the_count_it_was_handed_and_never_a_derived_one() -> None:
    """The denominator is carried, not recomputed. That is the whole point of it.

    The planner decides how many workers it dealt articles to, and the manifest
    carries that count unchanged. A denominator counted off the rows the workers
    filed can never disagree with them, and that disagreement is what the check
    for a worker that reported nothing exists to find.

    Null is also a designed state: a record without a count says nothing rather
    than claiming a run of one shard, and a manifest written before the cell
    existed has to read, not fail the build.
    """
    handed = 3
    recorded = RunRecord(
        run_id="2026-08-21-1",
        n=1,
        started_at="2026-08-21T06:00:00Z",
        completed_at="2026-08-21T06:30:00Z",
        status=RunStatus.COMPLETED,
        commit_sha="0" * 40,
        runner="test-cpu",
        shards=handed,
        items_planned=5,
        items_succeeded=5,
        items_failed=0,
        site_bytes=1,
        site_files=1,
    )
    written = recorded.model_dump(mode="json")

    assert RunRecord.model_validate(written).shards == handed
    assert RunRecord.model_validate({**written, "shards": None}).shards is None

    del written["shards"]
    assert RunRecord.model_validate(written).shards is None, (
        "a manifest written before the cell has to read, not fail the build"
    )
