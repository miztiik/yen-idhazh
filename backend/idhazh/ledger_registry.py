"""Which fixed state roots and claims come from the committed ledger registry?"""

from __future__ import annotations

from pathlib import Path
from typing import Final

from pydantic import ValidationError

from idhazh.contracts.file_envelope import Tier
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgerEntry, LedgersConfig
from idhazh.repo_paths import DEFAULT_CONFIG_DIR

STATE_DIRNAME: Final = "state"
REGISTRY_FILENAME: Final = "ledgers.json"
RAW_DIRNAME: Final = Tier.RAW.value
COMPACT_DIRNAME: Final = Tier.COMPACT.value
THE_TWO_ROOTS: Final = (RAW_DIRNAME, COMPACT_DIRNAME)


def read_registry(config_dir: Path = DEFAULT_CONFIG_DIR) -> LedgersConfig:
    """Read one named registry and name a contract refusal."""
    path = config_dir / REGISTRY_FILENAME
    try:
        return LedgersConfig.from_json(path.read_text(encoding="utf-8"))
    except ValidationError as error:
        raise ValueError(f"config/{REGISTRY_FILENAME} is refused: {error}") from error


def registry_entries(registry: LedgersConfig) -> dict[LedgerName, LedgerEntry]:
    """Index one validated registry by its ledger names."""
    return {entry.name: entry for family in registry.families for entry in family.ledgers}


def claimed_roots(registry: LedgersConfig) -> frozenset[str]:
    """Every state child owned by a ledger family or the two door roots."""
    return frozenset(family.name for family in registry.families) | frozenset(THE_TWO_ROOTS)
