"""Interpret historical ranking and filing facts without reranking saved plans."""

from __future__ import annotations

from collections.abc import Container, Iterable
from datetime import UTC, datetime
from typing import Final

from idhazh.contracts.vertical_plan import VerticalPlan

# The last Python scoring version; new plans record their own selection version.
RANK_VERSION: Final = "idhazh-rank-6"

# The legacy base32 ID format uses the first 80 address bits, without padding.
CROCKFORD_ALPHABET: Final = "0123456789abcdefghjkmnpqrstvwxyz"
ITEM_ID_BYTES: Final = 10
ITEM_ID_SYMBOLS: Final = ITEM_ID_BYTES * 8 // 5

_STAMP: Final = "%Y-%m-%dT%H:%M:%SZ"


def _at(stamp: str) -> datetime:
    return datetime.strptime(stamp, _STAMP).replace(tzinfo=UTC)


def hours_between(later: str, earlier: str) -> float:
    """Hours between two UTC payload stamps, for placement and story windows."""
    return (_at(later) - _at(earlier)).total_seconds() / 3600.0


def item_id(vertical: str, url_key: str) -> str:
    """Build the legacy `<vertical>-<base32>` ID used in compatibility cases."""
    number = int.from_bytes(bytes.fromhex(url_key)[:ITEM_ID_BYTES], "big")
    symbols = "".join(
        CROCKFORD_ALPHABET[(number >> shift) & 0x1F]
        for shift in range(5 * (ITEM_ID_SYMBOLS - 1), -1, -5)
    )
    return f"{vertical}-{symbols}"


def desks_below_floor(verticals: Iterable[VerticalPlan]) -> frozenset[str]:
    """Read the unavailable desks from this saved plan, not current settings."""
    return frozenset(plan.id for plan in verticals if plan.below_feed_floor)


def desk_of(vertical: str, desk: str | None, *, below_floor: Container[str]) -> str | None:
    """Preserve an old plan's filing, falling back if its chosen desk was closed."""
    if desk is None:
        return None
    return vertical if desk in below_floor else desk
