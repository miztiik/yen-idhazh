"""Can an independent task leave host capture off without creating a ledger?"""

from __future__ import annotations

from pathlib import Path

from support.ledger import SEED_COMMIT
from support.paths import CONFIG_DIR

from idhazh import config
from idhazh.telemetry import native_capture


def test_disabled_fingerprint_creates_no_outputs(tmp_path: Path) -> None:
    settings = config.load(CONFIG_DIR)
    settings.app.observability.host_fingerprint = False
    writer = native_capture.writer_for_task(
        "2026-11-26-17", SEED_COMMIT, pipeline="encoder-evaluation", task="score-vectors",
    )
    assert native_capture.file_opening(
        date="2026-11-26", writer=writer, state=tmp_path / "state", settings=settings,
    ) == (None, [])
    assert not (tmp_path / "state").exists()
