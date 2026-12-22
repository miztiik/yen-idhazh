"""Keep legacy article IDs and desk filing compatible with saved plans."""

from __future__ import annotations

import re

from idhazh.contracts.base import ITEM_ID_PATTERN, derive_url_key
from idhazh.contracts.vertical_plan import VerticalPlan
from idhazh.rank import (
    CROCKFORD_ALPHABET,
    ITEM_ID_BYTES,
    ITEM_ID_SYMBOLS,
    desk_of,
    desks_below_floor,
    item_id,
)


def test_the_alphabet_is_crockford_base32() -> None:
    """Thirty-two distinct symbols, and the four that can be misread are not among them."""
    assert len(CROCKFORD_ALPHABET) == len(set(CROCKFORD_ALPHABET)) == 32
    assert not set(CROCKFORD_ALPHABET) & set("ilou")
    assert set(CROCKFORD_ALPHABET) <= set("abcdefghijklmnopqrstuvwxyz0123456789")


def test_an_item_id_carries_the_address_bytes_with_nothing_padded() -> None:
    key = derive_url_key("https://lab.example.org/a-story")
    address = item_id("ai", key)
    symbols = address.removeprefix("ai-")

    assert len(symbols) == ITEM_ID_SYMBOLS == 16
    assert re.fullmatch(ITEM_ID_PATTERN, address)
    read_back = 0
    for symbol in symbols:
        read_back = read_back * 32 + CROCKFORD_ALPHABET.index(symbol)
    assert read_back.to_bytes(ITEM_ID_BYTES, "big") == bytes.fromhex(key)[:ITEM_ID_BYTES]


def test_an_item_id_is_a_function_of_the_address_and_the_desk() -> None:
    one = derive_url_key("https://lab.example.org/one")
    two = derive_url_key("https://lab.example.org/two")
    assert item_id("ai", one) == item_id("ai", one)
    assert item_id("ai", one) != item_id("ai", two)
    assert item_id("energy", one) != item_id("ai", one)
    assert item_id("business-economy", one).startswith("business-economy-")


def _vertical_plan(vertical_id: str, *, below_floor: bool) -> VerticalPlan:
    return VerticalPlan(
        id=vertical_id,
        considered=4,
        planned=0 if below_floor else 1,
        eligible_feeds=1 if below_floor else 40,
        feed_floor=21,
        below_feed_floor=below_floor,
    )


def test_an_unlabelled_story_names_no_desk_at_all() -> None:
    assert desk_of("energy", None, below_floor=frozenset()) is None
    assert desk_of("energy", None, below_floor=frozenset({"energy"})) is None


def test_a_relabelled_story_publishes_under_its_desk() -> None:
    assert desk_of("energy", "ai", below_floor=frozenset()) == "ai"


def test_a_desk_below_its_own_floor_falls_back_to_the_feeds_word() -> None:
    assert desk_of("energy", "ai", below_floor=frozenset({"ai"})) == "energy"


def test_a_story_already_on_its_own_below_floor_vertical_is_left_alone() -> None:
    assert desk_of("ai", "ai", below_floor=frozenset({"ai"})) == "ai"


def test_the_below_floor_set_is_read_off_this_runs_own_plan() -> None:
    plans = [
        _vertical_plan("ai", below_floor=True),
        _vertical_plan("energy", below_floor=False),
        _vertical_plan("world", below_floor=True),
    ]
    assert desks_below_floor(plans) == frozenset({"ai", "world"})
    assert desks_below_floor([]) == frozenset()
