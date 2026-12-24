"""Does one strict memory control resolve before any production collection starts?"""

from __future__ import annotations

from pathlib import Path

import pytest
from support.copy_config import copy_config
from support.paths import CONFIG_DIR

from idhazh import config
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.observability import ObservabilityConfig
from idhazh.telemetry.memory_control import memory_override


def test_config_default_and_cli_override_resolve_once() -> None:
    loaded = config.load(CONFIG_DIR)
    loaded.app.observability.memory_profiling_enabled = True
    assert (
        config.with_memory_profiling_override(
            loaded, False
        ).app.observability.memory_profiling_enabled
        is False
    )
    assert loaded.app.observability.memory_profiling_enabled is True
    assert config.with_memory_profiling_override(loaded, None) is loaded


@pytest.mark.parametrize("choice", ["inherit", "on", "off"])
def test_workflow_environment_resolves_memory_when_settings_load(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, choice: str
) -> None:
    root = copy_config(tmp_path)
    path = root / "idhazh.json"
    app = AppConfig.from_json(path.read_text(encoding="utf-8"))
    app.observability.memory_profiling_enabled = False
    path.write_text(app.to_json(), encoding="utf-8", newline="\n")
    monkeypatch.setenv("MEMORY_PROFILING", choice)
    expected = {"inherit": False, "on": True, "off": False}[choice]
    assert config.load(root).app.observability.memory_profiling_enabled is expected
    assert config.with_memory_profiling_override(
        config.load(root), not expected
    ).app.observability.memory_profiling_enabled is not expected


@pytest.mark.parametrize("value", ["false", "true", "", "0", "yes", "OFF"])
def test_memory_environment_refuses_non_choices(value: str) -> None:
    with pytest.raises(ValueError, match="inherit, on or off"):
        memory_override({"MEMORY_PROFILING": value})


def test_memory_setting_refuses_truthy_strings() -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        ObservabilityConfig.model_validate({"memory_profiling_enabled": "false"})
