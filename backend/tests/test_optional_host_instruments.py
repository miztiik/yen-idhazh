"""Which individual instruments may skip collection without losing waiting logs?"""

from __future__ import annotations

import threading
from pathlib import Path

import pytest
from support.ledger import SEED_COMMIT
from support.paths import CONFIG_DIR

from idhazh import config
from idhazh.telemetry import native_capture
from idhazh.telemetry.item_heartbeat import ItemHeartbeat
from utilities import start_shard_memory


def test_disabled_fingerprint_and_ram_sampling_create_no_outputs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("MEMORY_PROFILING", "off")
    settings = config.load(CONFIG_DIR)
    settings.app.observability.host_fingerprint = False
    root = tmp_path / "config"
    root.mkdir()
    (root / "idhazh.json").write_text(settings.app.to_json(), encoding="ascii")
    writer = native_capture.writer_for_task(
        "2026-11-26-17", SEED_COMMIT, pipeline="encoder-evaluation", task="score-vectors",
    )
    assert native_capture.file_opening(
        date="2026-11-26", writer=writer, state=tmp_path / "state", settings=settings,
    ) == (None, [])
    assert not (tmp_path / "state").exists()
    start_shard_memory.main()
    assert not (tmp_path / "backend" / "var" / "shard-memory").exists()
    assert not (tmp_path / "memory-sampler.log").exists()


def test_heartbeat_can_tick_without_populating_item_host_cells() -> None:
    ticked = threading.Event()
    with ItemHeartbeat(interval_s=0.005, on_tick=lambda _: ticked.set()) as heartbeat:
        assert ticked.wait(timeout=2)
        assert all(value is None for value in heartbeat.close().cells().values())
