"""What does the Python configuration reader record about the config it loaded?"""

from __future__ import annotations

from pathlib import Path

import pytest
from support.paths import CONFIG_DIR

from idhazh import config


def test_the_config_that_was_read_travels_with_the_run() -> None:
    """A knob edited between two runs changes every output and is otherwise invisible."""
    settings = config.load(CONFIG_DIR)
    assert {digest.path for digest in settings.digests} == {
        "config/idhazh.json",
        "config/ledgers.json",
        "config/llm_council.json",
        *(f"config/judges/{name}.json" for name in settings.council.judge_names),
        # Named through the pointer, never spelled here: a swap moves it, and a
        # test that spelled the incumbent's filename would then be asserting
        # that the record still names a model the run did not read.
        f"config/{settings.app.models_file}",
        "config/sources.json",
        "config/taxonomy.json",
        "config/watchlist.json",
    }
    digests = settings.digests
    assert all(len(digest.sha256) == 64 for digest in digests)


def test_a_missing_config_file_fails_at_startup(tmp_path: Path) -> None:
    with pytest.raises(OSError):
        config.load(tmp_path)
