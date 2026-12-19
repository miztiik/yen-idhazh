"""Does the model owner hand its real serving measurement to a private slot?"""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from idhazh.llm.serving_metrics import serving_measurement
from utilities import model_runtime
from utilities.model_runtime import close_serving_to_slot, write_serving_measurement


def test_private_serving_slot_keeps_the_owner_measurement_or_null(tmp_path: Path) -> None:
    workspace = tmp_path / "backend" / "var"
    workspace.mkdir(parents=True)
    slot = "backend/var/serving.json"
    measurement = serving_measurement(
        "llamacpp:prompt_tokens_total 42\nllamacpp:prompt_seconds_total 2.5\n",
        subject_id="model", outcome="success",
        started_at="2026-12-18T00:00:00Z", finished_at="2026-12-18T01:00:00Z",
    )
    assert measurement is not None
    write_serving_measurement(tmp_path, slot, measurement)
    assert json.loads((workspace / "serving.json").read_text(encoding="utf-8")) == measurement

    close_serving_to_slot(tmp_path, tmp_path / "config", "unused", "skipped", slot)
    assert json.loads((workspace / "serving.json").read_text(encoding="utf-8")) is None

    for outside in ("../serving.json", "backend/var/../serving.json", "/serving.json", "serving.json"):
        with pytest.raises(ValueError):
            write_serving_measurement(tmp_path, outside, measurement)


def test_model_owner_cli_writes_null_when_the_server_was_skipped(tmp_path: Path) -> None:
    workspace = tmp_path / "backend" / "var"
    workspace.mkdir(parents=True)
    subprocess.run(
        [
            sys.executable, str(Path(model_runtime.__file__)), "close-serving",
            "--runtime-outcome", "skipped", "--measurement-slot", "backend/var/serving.json",
        ],
        cwd=tmp_path, check=True, capture_output=True, text=True,
    )
    assert json.loads((workspace / "serving.json").read_text(encoding="utf-8")) is None
