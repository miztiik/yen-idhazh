"""How do the live cluster tests receive the native task's private binding?"""

import json
import socket
from pathlib import Path

import pytest

from cluster_stories.load_settings import load_settings

ROOT = Path(__file__).resolve().parents[3]


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--encoder-binding", type=Path, help="Private startup file from the native encoder task."
    )


@pytest.fixture(scope="session")
def encoder_binding(request: pytest.FixtureRequest) -> Path:
    path = request.config.getoption("--encoder-binding")
    if not isinstance(path, Path):
        pytest.fail("Run the live cluster tests under the native encoder task (--encoder-binding).")
    return path.resolve(strict=True)


@pytest.fixture
def settings_file(tmp_path: Path) -> Path:
    with socket.socket() as bound:
        bound.bind(("127.0.0.1", 0))
        port = int(bound.getsockname()[1])
    settings = load_settings(ROOT / "config/cluster-stories/settings.json").model_dump(mode="json")
    settings["host"]["listener"]["port"] = port
    path = tmp_path / "cluster-settings.json"
    path.write_text(json.dumps(settings), encoding="utf-8")
    return path
