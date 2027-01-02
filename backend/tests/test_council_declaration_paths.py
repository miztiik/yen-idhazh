"""Does a judge's declaration load from the path the council file names for it?"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from idhazh.config import load_judge_declarations
from idhazh.contracts.knobs.council import CouncilConfig

NAME = "own-folder-judge"


def test_a_judge_is_read_from_the_path_the_council_names(tmp_path: Path) -> None:
    declaration = tmp_path / "judges" / "own-folder" / "own-folder-judge.json"
    declaration.parent.mkdir(parents=True)
    declaration.write_text(
        json.dumps({"lifecycle_status": "paused", "runs_model": False}), encoding="utf-8"
    )
    council = CouncilConfig(
        judge_names=(NAME,),
        declaration_paths={NAME: "judges/own-folder/own-folder-judge.json"},
    )
    assert list(load_judge_declarations(tmp_path, council)) == [NAME]


@pytest.mark.parametrize(
    "paths",
    [
        {NAME: "models/own-folder-judge.json"},
        {NAME: "judges/../idhazh.json"},
        {"absent-judge": "judges/absent-judge.json"},
    ],
)
def test_a_path_outside_judges_or_for_an_unlisted_judge_is_refused(paths: dict[str, str]) -> None:
    with pytest.raises(ValidationError):
        CouncilConfig(judge_names=(NAME,), declaration_paths=paths)
