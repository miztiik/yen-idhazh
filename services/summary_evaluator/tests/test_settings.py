"""Prove startup-only validation, module import isolation, and CLI route selection."""

import json
import subprocess
import sys
from pathlib import Path
from typing import get_args

import pytest
from pydantic import ValidationError
from summary_evaluator_cases.contract_examples import API_SETTINGS_FILE, REPOSITORY

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.contracts.api_settings import ApiComponent, ApiSettings
from summary_evaluator.shared.contracts.service_settings import StartupContext


def test_application_construction_is_lazy_and_does_not_import_model_libraries() -> None:
    isolated = subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            "import io; import sys; "
            "from pathlib import Path; "
            "from summary_evaluator.serve_http.api_settings import load_scorer_api_settings; "
            "from summary_evaluator.serve_http.emit_events import EventWriter; "
            "from summary_evaluator.serve_http.serve_api import create_app; "
            "api = load_scorer_api_settings(Path(sys.argv[1]), 'unieval'); "
            "root = Path(sys.argv[2]); "
            "writer = EventWriter(api.logging, io.StringIO()); "
            "app = create_app(api, root, writer=writer); "
            "assert app.state.unieval.worker.process is None; "
            "assert not {'torch', 'transformers', 'nltk'} & sys.modules.keys()",
            str(API_SETTINGS_FILE),
            str(REPOSITORY),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert isolated.returncode == 0, isolated.stderr


@pytest.mark.parametrize(
    ("module", "forbidden"),
    [
        (
            "summary_evaluator.shared.queue_evaluations",
            ("summary_evaluator.unieval", "summary_evaluator.serve_http"),
        ),
        (
            "summary_evaluator.unieval.control_unieval",
            ("summary_evaluator.serve_http",),
        ),
        (
            "summary_evaluator.shared.create_api_component",
            ("summary_evaluator.unieval", "summary_evaluator.serve_http"),
        ),
        (
            "summary_evaluator.unieval.create_api_component",
            ("summary_evaluator.serve_http",),
        ),
    ],
)
def test_installed_children_import_only_their_declared_dependencies(
    module: str, forbidden: tuple[str, ...]
) -> None:
    isolated = subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            "import importlib,sys; importlib.import_module(sys.argv[1]); "
            "assert not any(name.startswith(tuple(sys.argv[2:])) for name in sys.modules)",
            module,
            *forbidden,
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert isolated.returncode == 0, isolated.stderr


@pytest.mark.parametrize(
    "change",
    [
        {"enabled_routes": ["llama"]},
        {"enabled_routes": ["hhem"]},
        {"enabled_routes": ["coverage"]},
        {"llama": {"connect_timeout_ms": 5000}},
        {"version": "2026-11-04"},
    ],
)
def test_retired_scorers_and_previous_application_versions_are_refused(
    change: dict[str, object],
) -> None:
    shared = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    with pytest.raises(ValidationError):
        ApiSettings.model_validate_json(json.dumps({**shared.model_dump(mode="json"), **change}))


@pytest.mark.parametrize(
    "options",
    [
        ["--routes", "llama"],
        ["--routes", "hhem"],
        ["--routes", "coverage"],
        ["--model-config", "retired.json"],
        ["--settings", "retired.json"],
    ],
)
def test_retired_cli_values_are_refused_before_configuration_reads(
    options: list[str], tmp_path: Path
) -> None:
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-m",
            "summary_evaluator",
            "--root",
            str(tmp_path),
            *options,
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 2
    assert "invalid choice" in result.stderr or "unrecognized arguments" in result.stderr
    assert "INVALID_SERVER_SETTINGS" not in result.stderr


@pytest.mark.parametrize("component", get_args(ApiComponent))
def test_declared_cli_choices_reach_settings_validation(
    component: ApiComponent, tmp_path: Path
) -> None:
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-m",
            "summary_evaluator",
            "--root",
            str(tmp_path),
            "--routes",
            component,
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 2
    assert "INVALID_SERVER_SETTINGS" in result.stderr
    assert "invalid choice" not in result.stderr


@pytest.mark.parametrize("value", ["", "two words", "../run", "run\nid", "r" * 129, "\u00e9"])
def test_startup_context_accepts_only_bounded_ascii_identities(value: str) -> None:
    with pytest.raises(ValidationError):
        StartupContext(run_id=value)


def test_optional_context_is_separate_from_scoring_configuration() -> None:
    assert StartupContext().model_dump() == {
        "run_id": None,
        "pipeline_name": None,
        "task_name": None,
    }
    context = StartupContext(run_id="12345", pipeline_name="unieval-evaluation", task_name="score")
    assert context.run_id == "12345"
