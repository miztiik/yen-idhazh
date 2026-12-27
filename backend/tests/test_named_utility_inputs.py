"""Do utility reads stay inside their named inputs when neighbouring files grow?"""

from __future__ import annotations

from pathlib import Path

import pytest

from utilities.named_inputs import day_files, named_files


@pytest.mark.parametrize("day", ["20260901", "2026-02-30", "../2026-09-01", ""])
def test_invalid_day_addresses_are_refused(tmp_path: Path, day: str) -> None:
    with pytest.raises(ValueError):
        day_files(tmp_path, [day])


def test_named_files_refuse_escape_and_empty_input(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        named_files(tmp_path, ["../other.json"])
    with pytest.raises(ValueError):
        named_files(tmp_path, [])
