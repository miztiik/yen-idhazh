"""How is the committed ledger registry read?"""

from __future__ import annotations

from typing import Final

from pydantic import ValidationError

from idhazh.contracts.ledgers import LedgersConfig

REGISTRY_FILENAME: Final = "ledgers.json"


def parse_registry(text: str) -> LedgersConfig:
    """Validate one registry payload and name a contract refusal."""
    try:
        return LedgersConfig.from_json(text)
    except ValidationError as error:
        raise ValueError(f"config/{REGISTRY_FILENAME} is refused: {error}") from error
