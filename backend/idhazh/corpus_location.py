"""Where does the committed harvested article collection live?

The history and Pages checks read this before installing any dependencies.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Final

SETTINGS_FILE: Final = Path("corpus-harvester") / "harvest-corpus.json"
MANIFEST_NAME: Final = "corpus.meta.json"
CHECKPOINT_NAME: Final = "corpus-squash.meta.json"
ACTIVE_DIR: Final = "active"

_DATASET_ROOT = re.compile(r"corpus/[a-z][a-z0-9]*(?:-[a-z0-9]+)*")


def require_corpus_root(settings: object) -> str:
    root = settings.get("dataset_root") if isinstance(settings, dict) else None
    if not isinstance(root, str) or not _DATASET_ROOT.fullmatch(root):
        raise ValueError("dataset_root must name one lowercase folder directly under corpus/")
    return root


def load_corpus_root(config_dir: Path) -> str:
    return require_corpus_root(json.loads((config_dir / SETTINGS_FILE).read_bytes()))


def require_checkpoint(repo: Path, dataset_root: str) -> Path:
    root = repo / dataset_root
    checkpoint = root / CHECKPOINT_NAME
    if any(path.is_symlink() or path.is_junction() for path in (root.parent, root, checkpoint)):
        raise ValueError("corpus history checkpoint cannot be reached through a link")
    if not checkpoint.is_file():
        raise ValueError("corpus history checkpoint is missing or is not a plain file")
    return checkpoint
