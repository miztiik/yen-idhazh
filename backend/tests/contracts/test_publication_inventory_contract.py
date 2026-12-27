"""Does the publication inventory model refuse a list its readers cannot trust?"""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError
from support.paths import CONTRACT_FIXTURES_DIR

from idhazh.contracts.publication_inventory import PublicationEntry, PublicationInventory

pytestmark = pytest.mark.contract

FIXTURES = CONTRACT_FIXTURES_DIR / "publication-inventory"


def test_recorded_inventory_round_trip() -> None:
    inventory = PublicationInventory.read(FIXTURES / "published.json")
    assert PublicationInventory.model_validate_json(inventory.to_json()) == inventory
    assert set(PublicationInventory.model_fields) == {
        "version",
        "changelog",
        "dates",
        "entries",
        "total_bytes",
        "total_items",
    }
    assert PublicationInventory.schema_version() == "2026-10-03T13:33"


def test_named_schema_fixture_matches_backend_model() -> None:
    path = FIXTURES / "schema.json"
    assert json.loads(path.read_text(encoding="utf-8")) == PublicationInventory.model_json_schema()


@pytest.mark.parametrize(
    ("dates", "files"),
    [
        (["2026-02-30"], ["digest/2026/02/30/digest.json"]),
        (["2026-08-20", "2026-08-20"], ["digest/2026/08/20/digest.json"]),
        (["2026-08-19", "2026-08-20"], []),
        ([], ["../outside.json"]),
        ([], ["C:/private.json"]),
        ([], ["digest\\unsafe.json"]),
        ([], ["z.json", "a.json"]),
        (["2026-08-20"], []),
    ],
)
def test_inventory_refuses_invalid_names_or_order(dates: list[str], files: list[str]) -> None:
    with pytest.raises(ValidationError):
        PublicationInventory(
            version=PublicationInventory.schema_version(),
            dates=dates,
            entries=[PublicationEntry(path=name, bytes=0, items=0) for name in files],
        )


@pytest.mark.parametrize("total", ["total_bytes", "total_items"])
def test_inconsistent_totals_are_refused(total: str) -> None:
    inventory = PublicationInventory.read(FIXTURES / "published.json").model_dump(mode="json")
    inventory[total] += 1
    with pytest.raises(ValidationError, match=total):
        PublicationInventory.model_validate(inventory)
