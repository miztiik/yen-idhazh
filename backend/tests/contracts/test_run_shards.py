"""Does the run-shards ledger hold exactly the count a manifest recorded?"""

from pathlib import Path

import pytest
from support.paths import CONTRACT_FIXTURES_DIR

from idhazh import native_ledger
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import RunManifest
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


def test_canary_files_the_latest_number_from_a_custom_digest_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from utilities import build_canary_day

    checkout = tmp_path / "checkout"
    checkout.mkdir()
    monkeypatch.chdir(checkout)
    digest = tmp_path / "digest"
    staged = tmp_path / "fixture-rows"
    staged.mkdir()
    state = tmp_path / "state"
    state.mkdir()
    on = build_canary_day.DATE
    recorded = RunManifest.read(CONTRACT_FIXTURES_DIR / "run-manifest" / "two-runs.json")
    # An old manifest may repeat a run; the bridge must still file one number for it.
    sample = recorded.model_copy(update={
        "date": on,
        "runs": [
            recorded.runs[0].model_copy(update={"run_id": f"{on}-1", "shards": count})
            for count in (1, 3, None)
        ],
    })
    target = digest.joinpath(*on.split("-"), "run.json")
    target.parent.mkdir(parents=True)
    target.write_text(sample.to_json(), encoding="utf-8", newline="\n")
    original = target.read_bytes()
    monkeypatch.setattr("sys.argv", [
        "build_canary_day", "--file-fixture-rows", str(staged),
        "--out", str(digest), "--state", str(state),
    ])
    assert build_canary_day.main() == 0
    held = native_ledger.load_days(state, LedgerName.RUN_SHARDS, [on], model=RunShards)
    assert [(row.run_id, row.shards) for row in held] == [(f"{on}-1", 3)]
    assert target.read_bytes() == original
