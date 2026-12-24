"""Where does the console's published folder sit?"""

from __future__ import annotations

from pathlib import Path
from typing import Final

CONSOLE_DIRNAME: Final = "console"
PUBLISHED_ROOTS: Final[tuple[str, ...]] = (CONSOLE_DIRNAME,)


def console_root(digest_root: Path) -> Path:
    """The public root derived from this run's digest root."""
    return digest_root.parent
