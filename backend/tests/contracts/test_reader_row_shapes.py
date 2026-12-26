"""Do the item-health and host rows keep the shape and meaning their readers were written against?"""

from __future__ import annotations

import hashlib
import json

import pytest

from idhazh.contracts.host_fingerprint import HostFingerprintRow
from idhazh.contracts.item_health import ItemHealthRow

pytestmark = pytest.mark.contract


def test_time_to_first_byte_still_ends_at_the_response_headers() -> None:
    assert "response headers" in (ItemHealthRow.model_fields["fetch_ttfb_ms"].description or "")


def without_descriptions(value: object) -> object:
    if isinstance(value, dict):
        return {key: without_descriptions(child) for key, child in value.items() if key != "description"}
    if isinstance(value, list):
        return [without_descriptions(child) for child in value]
    return value


@pytest.mark.parametrize(
    ("model", "expected"),
    (
        (ItemHealthRow, "c997d8f84043ac3d9175d5282055d56a5640eec3fb835f89e5351ba04bd7d386"),
        (HostFingerprintRow, "5b01720740946d5ff37c2045ee201642e6072e5bc1c9d476f2b15c06c227f1b2"),
    ),
)
def test_a_row_keeps_its_field_order_types_limits_and_defaults(
    model: type[ItemHealthRow] | type[HostFingerprintRow], expected: str
) -> None:
    encoded = json.dumps(
        without_descriptions(model.model_json_schema()), separators=(",", ":"), ensure_ascii=True
    )
    assert hashlib.sha256(encoded.encode()).hexdigest() == expected
