"""How does a test plant a library failure and read how a dropped step reported it?"""

from __future__ import annotations

import json
import re
from importlib.metadata import version
from typing import Final, NoReturn

import pytest

#: Text the failure carries in its message, so a test can tell whether a record repeated it.
PLANTED: Final = "planted-by-the-test-and-never-to-be-written-down"

#: What the in-process encoder's call uses, which a dropped step names with its versions.
ENCODER_USES: Final = ("onnxruntime", "tokenizers", "numpy")


def raise_a_real_attribute_error() -> NoReturn:
    """A library release that lacks a function this code calls: `json` has no such attribute."""
    getattr(json, PLANTED)
    raise AssertionError("the json module must not define an attribute named after planted text")


def assert_dropped_once_and_said_why(
    step: str,
    caplog: pytest.LogCaptureFixture,
    stderr: str,
    *,
    error: str = "AttributeError",
    distributions: tuple[str, ...] = ENCODER_USES,
) -> None:
    """One warning and one annotation name the step, the type, the place and the versions."""
    said = [record.getMessage() for record in caplog.records if step in record.getMessage()]
    assert len(said) == 1
    assert said[0].startswith(f"{step} dropped")
    assert error in said[0]
    assert re.search(r"\bidhazh\.[a-z_.]+:\d+", said[0])
    for distribution in distributions:
        assert f"{distribution}={version(distribution)}" in said[0]
    prefix = f"::warning title={step} dropped::"
    annotations = [line for line in stderr.splitlines() if line.startswith(prefix)]
    assert annotations == [f"{prefix}{said[0]}"]
    assert PLANTED not in caplog.text
    assert PLANTED not in stderr
