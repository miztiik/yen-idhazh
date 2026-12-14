"""Do utility reads stay inside their named inputs when neighbouring files grow?"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from idhazh.contracts.pipeline_tests import TRIAL_STATE_PREFIX
from utilities import (
    backfill_report,
    build_reference_dataset,
    index_sizing,
    pipeline_test_ledgers,
    token_budget,
)
from utilities.named_inputs import day_files, named_files
from utilities.slow_mark_audit import average_seconds_by_module, report_modules


def a_digest(root: Path, day: str, title: str = "A bridge opened") -> Path:
    path = day_files(root, [day])[0]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {"date": day, "items": [{"source_url": "https://example.org/bridge", "title": title}]}
        ),
        encoding="ascii",
        newline="\n",
    )
    return path


def test_day_addresses_do_not_discover_neighbours(tmp_path: Path) -> None:
    root = tmp_path / "frontend/public/digest"
    wanted = a_digest(root, "2026-09-01")
    unrelated = a_digest(root, "2026-09-02")
    unrelated.write_bytes(b"\xff")
    assert index_sizing.digest_paths(tmp_path, ["2026-09-01"]) == [wanted]
    assert token_budget.digest_paths(tmp_path, ["2026-09-01"]) == [wanted]
    assert len(build_reference_dataset.archive_candidates(root, ["2026-09-01"])) == 1


@pytest.mark.parametrize("day", ["20260901", "2026-02-30", "../2026-09-01", ""])
def test_invalid_day_addresses_are_refused(tmp_path: Path, day: str) -> None:
    with pytest.raises(ValueError):
        day_files(tmp_path, [day])


def test_named_files_refuse_escape_and_empty_input(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        named_files(tmp_path, ["../other.json"])
    with pytest.raises(ValueError):
        named_files(tmp_path, [])


def test_backfill_report_reads_only_requested_days(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    a_digest(tmp_path, "2026-09-01")
    a_digest(tmp_path, "2026-09-02").write_bytes(b"\xff")
    assert backfill_report.main(["--digest-root", str(tmp_path), "--day", "2026-09-01"]) == 0
    printed = capsys.readouterr().out
    assert "2026-09-01" in printed
    assert "2026-09-02" not in printed
    assert "named days: 0 vectors over 1 items" in printed


def test_junit_report_names_only_modules_it_ran(tmp_path: Path) -> None:
    report = tmp_path / "report.xml"
    report.write_text(
        '<testsuite><testcase classname="backend.tests.test_named.TestClass" time="2"/>'
        '<testcase classname="backend.tests.test_named" time="4"/></testsuite>',
        encoding="ascii",
    )
    assert report_modules(report, repo_root=tmp_path) == [tmp_path / "backend/tests/test_named.py"]
    assert average_seconds_by_module(report, repo_root=tmp_path) == {"test_named": 3.0}




def test_trial_gather_copies_only_named_days(tmp_path: Path) -> None:
    state = tmp_path / "state"
    root = "fixture"
    # `gather` reads raw ledger files tier-first, from `state/raw/pipeline-tests/<root>/<ledger>/`
    # (`ledger.overlay_registry`), and traces from their own sibling root at
    # `state/raw/traces/pipeline-tests/<root>/` (module docstring). Written-to and
    # artifact-shaped paths differ for both cases, so both sides are tracked.
    written = (
        f"raw/{TRIAL_STATE_PREFIX}/{root}/feed-health/2026/09/01/a.parquet",
        f"raw/traces/{TRIAL_STATE_PREFIX}/{root}/2026/09/01/a.jsonl",
        f"raw/{TRIAL_STATE_PREFIX}/{root}/published/2026/09/01/a.parquet",
    )
    wanted = (
        f"{root}/raw/feed-health/2026/09/01/a.parquet",
        f"{root}/traces/2026/09/01/a.jsonl",
        f"{root}/raw/published/2026/09/01/a.parquet",
    )
    for name in written:
        path = state / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("one day", encoding="ascii")
    other = state / "raw" / TRIAL_STATE_PREFIX / root / "feed-health/2026/09/02/a.parquet"
    other.parent.mkdir(parents=True)
    other.write_bytes(b"\xff")
    tree = tmp_path / "artifact"

    assert pipeline_test_ledgers.gather(state, tree, roots=[root], days=["2026-09-01"]) == [root]
    assert sorted(
        path.relative_to(tree).as_posix() for path in tree.rglob("*") if path.is_file()
    ) == sorted(wanted)
    with pytest.raises(ValueError, match="name at least one UTC day"):
        pipeline_test_ledgers.gather(state, tree, roots=[root], days=[])
