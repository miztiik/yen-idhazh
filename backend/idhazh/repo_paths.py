"""Where is this checkout, and where is its committed configuration?

A leaf module on purpose. `idhazh.config` imports the model layer, the model layer
imports the source-text door, and that door needs the committed address of the
machine listener. Declared here, the two paths can be read by all three without
a cycle. `idhazh.config` re-exports both names, so its callers do not change.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

REPO_ROOT: Final = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_DIR: Final = REPO_ROOT / "config"
