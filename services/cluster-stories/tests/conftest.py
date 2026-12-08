"""How do the live cluster tests receive the native task's private binding?"""

from pathlib import Path

import pytest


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
