"""Where is this checkout, and where is its committed configuration?

A leaf module, so any module can read the two paths without importing the config
loader. `idhazh.config` re-exports both names.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

REPO_ROOT: Final = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_DIR: Final = REPO_ROOT / "config"
