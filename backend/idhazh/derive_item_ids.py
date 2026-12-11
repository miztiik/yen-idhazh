"""Which digest item ids do these URL keys get?"""

from __future__ import annotations

import json
import subprocess
from collections.abc import Sequence
from typing import Final

from pydantic import TypeAdapter

from idhazh import config
from idhazh.contracts.base import ItemId

_COMMAND: Final = "packages/common-contracts/scripts/derive-digest-item-ids.ts"
_ITEM_IDS = TypeAdapter(list[ItemId])


def derive_item_ids(keys: Sequence[str], *, maximum: int, timeout: float) -> list[str]:
    """Use the digest ID codec for named tool inputs, with no acquisition or labels."""
    result = subprocess.run(
        ["bun", "run", "--no-install", "--no-env-file", _COMMAND],
        cwd=config.REPO_ROOT,
        input=json.dumps({"url_keys": list(keys), "max_items": maximum}).encode(),
        stdout=subprocess.PIPE,
        timeout=timeout,
        check=True,
    )
    ids = _ITEM_IDS.validate_json(result.stdout)
    if len(ids) != len(keys):
        raise ValueError("digest item identities do not cover the named inputs")
    return ids
