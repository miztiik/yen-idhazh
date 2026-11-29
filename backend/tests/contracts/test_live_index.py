"""Does LiveIndex accept valid uncompacted snapshots and reject ordering, watermark, and empty-day violations?"""

from __future__ import annotations

import json
from typing import Any

import pytest
from pydantic import ValidationError

from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_index import LiveDayEntry, LiveIndex, LiveLedgerRecord

pytestmark = pytest.mark.contract

_SHA_A = "a" * 64
_SHA_B = "b" * 64


def _day(covers: str, *, sha: str = _SHA_A, set_aside: int = 0) -> dict[str, Any]:
    return {
        "covers": covers,
        "rows": 10,
        "bytes": 2048,
        "file_sha256": sha,
        "set_aside": set_aside,
    }


def _valid_payload(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "version": LiveIndex.schema_version(),
        "generated_at_utc": "2026-11-29T12:00:00Z",
        "max_tail_days": 7,
        "ledgers": {
            "published": {
                "compact_through": "2026-11-27",
                "days": [_day("2026-11-28", sha=_SHA_A), _day("2026-11-29", sha=_SHA_B)],
            },
            "item-health": {
                "compact_through": None,
                "days": [_day("2026-11-29", sha=_SHA_A, set_aside=2)],
            },
        },
    }
    return base | overrides


def test_live_index_round_trips_with_sorted_ledger_keys_and_defaults() -> None:
    index = LiveIndex.model_validate(_valid_payload())

    assert list(index.ledgers) == [LedgerName.ITEM_HEALTH, LedgerName.PUBLISHED]
    serialized = index.to_json()
    parsed = json.loads(serialized)
    assert list(parsed["ledgers"]) == ["item-health", "published"]
    assert LiveIndex.from_json(serialized) == index
    assert LiveIndex.from_json(serialized).to_json() == serialized


def test_live_index_accepts_empty_ledgers_and_omitted_optional_fields() -> None:
    empty = LiveIndex.model_validate(_valid_payload(ledgers={}))
    assert empty.ledgers == {}

    minimal_day = {"covers": "2026-11-29", "rows": 0, "bytes": 0, "file_sha256": _SHA_A}
    index = LiveIndex.model_validate(
        {
            "generated_at_utc": "2026-11-29T12:00:00Z",
            "max_tail_days": 1,
            "ledgers": {"seen": {"days": [minimal_day]}},
        }
    )
    record = index.ledgers[LedgerName.SEEN]
    assert index.version == LiveIndex.schema_version()
    assert record.compact_through is None
    assert record.days == [
        LiveDayEntry(covers="2026-11-29", rows=0, bytes=0, file_sha256=_SHA_A, set_aside=0)
    ]


@pytest.mark.parametrize("covers", ["2026-11-27", "2026-11-26"], ids=["equal", "before"])
def test_live_index_rejects_covers_at_or_before_compact_through(covers: str) -> None:
    payload = _valid_payload(
        ledgers={
            "published": {
                "compact_through": "2026-11-27",
                "days": [_day(covers), _day("2026-11-28", sha=_SHA_B)],
            }
        }
    )

    with pytest.raises(ValidationError, match="at or before compact_through"):
        LiveIndex.model_validate(payload)


def test_live_index_rejects_unsorted_days() -> None:
    payload = _valid_payload(
        ledgers={
            "published": {
                "compact_through": "2026-11-26",
                "days": [_day("2026-11-29", sha=_SHA_B), _day("2026-11-28", sha=_SHA_A)],
            }
        }
    )

    with pytest.raises(ValidationError, match="out of order"):
        LiveIndex.model_validate(payload)


def test_live_index_rejects_duplicate_days() -> None:
    payload = _valid_payload(
        ledgers={
            "published": {
                "compact_through": "2026-11-27",
                "days": [_day("2026-11-28", sha=_SHA_A), _day("2026-11-28", sha=_SHA_B)],
            }
        }
    )

    with pytest.raises(ValidationError, match="more than once"):
        LiveIndex.model_validate(payload)


def test_live_index_rejects_empty_ledger_days() -> None:
    payload = _valid_payload(
        ledgers={
            "published": {
                "compact_through": "2026-11-27",
                "days": [],
            }
        }
    )

    with pytest.raises(ValidationError, match="at least one day"):
        LiveIndex.model_validate(payload)


def test_live_index_rejects_unsupported_version_and_invalid_calendar_dates() -> None:
    with pytest.raises(ValidationError, match="unsupported version"):
        LiveIndex.model_validate(_valid_payload(version="2026-11-28"))

    with pytest.raises(ValidationError, match="valid UTC calendar date"):
        LiveDayEntry.model_validate(_day("2026-02-30"))

    with pytest.raises(ValidationError, match="valid UTC calendar date"):
        LiveLedgerRecord.model_validate(
            {"compact_through": "2026-02-30", "days": [_day("2026-03-01")]}
        )

    with pytest.raises(ValidationError, match="max_tail_days"):
        LiveIndex.model_validate(_valid_payload(max_tail_days=0))
