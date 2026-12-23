"""Validate named prompt paths in current and historical app configuration."""

from __future__ import annotations

import json
import re

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.prompts import PromptFilesConfig


@pytest.mark.parametrize("task", tuple(PromptFilesConfig.model_fields))
@pytest.mark.parametrize(
    "named",
    (
        "/prompts/a.txt",
        "C:/prompts/a.txt",
        "https://example.test/a.txt",
        "prompts\\a.txt",
        "prompts/../a.txt",
        "prompts/./a.txt",
        "prompts//a.txt",
        "models/a.txt",
        "prompts/a.json",
        1,
    ),
)
def test_prompt_declarations_refuse_unsafe_paths_before_reading(task: str, named: object) -> None:
    with pytest.raises(ValidationError, match=task):
        PromptFilesConfig.model_validate({task: named})


def test_old_app_configuration_uses_declared_paths_without_reading_them() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    del raw["prompt_files"]
    raw["version"] = "2026-10-29"
    loaded = AppConfig.model_validate(raw)
    assert loaded.prompt_files == PromptFilesConfig()
    assert loaded.version == raw["version"]
    assert "additive" in AppConfig.json_schema()["readCompatibility"]


def test_legacy_prompt_paths_keep_overrides_and_default_the_classification_path() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    paths = raw["prompt_files"]
    classification_path = paths.pop("classify_digest_editorial")
    paths["write_digest_summary"] = "prompts/alternate-summary.txt"
    raw["version"] = "2026-11-29"

    loaded = AppConfig.model_validate(raw)

    assert loaded.prompt_files.model_dump() == paths | {
        "classify_digest_editorial": classification_path,
    }


def test_pre_2026_12_15_app_config_discards_retired_verify_story_event_and_current_refuses() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    raw["prompt_files"]["verify_story_event"] = "prompts/verify-story-event.txt"
    raw["version"] = "2026-12-13"
    loaded = AppConfig.model_validate(raw)
    assert loaded.prompt_files == PromptFilesConfig()

    raw["version"] = "2026-12-15"
    with pytest.raises(
        ValidationError,
        match=re.escape("prompt_files.verify_story_event is gone and nothing replaces it"),
    ):
        AppConfig.model_validate(raw)
