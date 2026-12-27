"""Does the run-shards row refuse anything but its declared fields?"""

import pytest

from idhazh.contracts.run_shards import RunShards

pytestmark = pytest.mark.contract


def test_no_manifest_or_plan_inputs_are_persisted() -> None:
    assert set(RunShards.model_fields) == {"version", "date", "run_id", "shards"}
    assert RunShards(version=RunShards.schema_version(), date="2026-10-11", run_id="2026-10-11-1").shards is None
    for invalid in (0, -1, True, 1.5, "3"):
        with pytest.raises(ValueError):
            RunShards.model_validate({
                "version": RunShards.schema_version(), "date": "2026-10-11",
                "run_id": "2026-10-11-1", "shards": invalid,
            })
