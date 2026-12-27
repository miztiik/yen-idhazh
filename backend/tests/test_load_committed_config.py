"""Does the committed config still load with the loader the encoder study uses?"""

from __future__ import annotations

from idhazh import config


def test_the_committed_config_loads() -> None:
    """The TypeScript config check owns `config/`; a change the study cannot read fails here too."""
    config.load()
