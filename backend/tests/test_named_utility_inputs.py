"""Do utility reads stay inside their named inputs when neighbouring files grow?"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from utilities import build_reference_dataset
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
    a_digest(root, "2026-09-01")
    unrelated = a_digest(root, "2026-09-02")
    unrelated.write_bytes(b"\xff")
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


def test_junit_report_names_only_modules_it_ran(tmp_path: Path) -> None:
    report = tmp_path / "report.xml"
    report.write_text(
        '<testsuite><testcase classname="backend.tests.test_named.TestClass" time="2"/>'
        '<testcase classname="backend.tests.test_named" time="4"/></testsuite>',
        encoding="ascii",
    )
    assert report_modules(report, repo_root=tmp_path) == [tmp_path / "backend/tests/test_named.py"]
    assert average_seconds_by_module(report, repo_root=tmp_path) == {"test_named": 3.0}
