"""What are the two kinds of watchlist entry, and what does each one owe?"""

from __future__ import annotations

import json
from typing import Any

import pytest
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.collect import CollectConfig
from idhazh.contracts.watchlist import EntityKind, Watchlist

pytestmark = pytest.mark.contract


def watchlist_payload() -> dict[str, Any]:
    payload: dict[str, Any] = json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "watchlist" / "seeded.json")
    )
    return payload


def test_the_removed_entry_limit_is_refused_by_name() -> None:
    payload = json.loads(read_text(CONFIG_DIR / "idhazh.json"))
    payload["collect"]["watchlist_max_entities"] = 30
    with pytest.raises(ValueError, match="watchlist_max_entities"):
        AppConfig.model_validate(payload)
    with pytest.raises(ValueError, match="watchlist_max_entities"):
        CollectConfig.model_validate(payload["collect"])


@pytest.mark.parametrize("entity_count", [31, 61])
def test_authored_entries_are_not_limited_by_count(entity_count: int) -> None:
    payload = watchlist_payload()
    payload["entities"] = [
        {
            "id": f"subject-{index}",
            "display_name": f"Subject {index}",
            "kind": "subject",
            "aliases": [f"Subject alias {index}"],
        }
        for index in range(entity_count)
    ]
    watchlist = Watchlist.model_validate(payload)
    expected = {entity["id"]: entity["aliases"] for entity in payload["entities"]}
    assert len(watchlist.entities) == entity_count
    assert watchlist.entity_terms() == expected
    assert Watchlist.from_json(watchlist.to_json()).entity_terms() == expected


def test_a_subject_needs_neither_a_filer_id_nor_a_feed() -> None:
    """The whole point of the widening.

    A pandemic, a tournament or an export-control regime has no SEC filer id
    and no newsroom of its own. Before `kind` the registry described itself as
    a list of named organisations, so an entry like this had no way in.
    """
    seeded = Watchlist.model_validate(watchlist_payload())
    subject = next(entity for entity in seeded.entities if entity.kind is EntityKind.SUBJECT)
    assert subject.cik is None
    assert subject.feeds == []
    assert subject.aliases, "a subject with no alias is never matched (EntityDef.aliases)"


def test_a_subject_may_not_carry_a_filer_id() -> None:
    """Only an organisation files with the SEC, so the pairing is a data error."""
    payload = watchlist_payload()
    payload["entities"][0]["kind"] = EntityKind.SUBJECT.value
    with pytest.raises(ValueError, match="cik belongs to an organisation"):
        Watchlist.model_validate(payload)


def test_a_watchlist_written_before_the_kind_field_reads_as_organisations() -> None:
    """Section 10's release blocker, tested against the key rather than the stamp.

    Every entry the registry held on 2026-08-31 was a standing organisation, so
    absence has exactly one honest meaning and the change needs no migration.
    """
    payload = watchlist_payload()
    for entity in payload["entities"]:
        del entity["kind"]
    payload["version"] = "2026-08-26"
    older = Watchlist.model_validate(payload)
    assert {entity.kind for entity in older.entities} == {EntityKind.ORGANISATION}


def test_every_committed_registry_entry_is_still_an_organisation() -> None:
    """The row's oracle, and the reason the gap measurement is worth taking.

    A half-life on a company is meaningless - its gap between our own mentions
    is near zero. Until a subject is curated in, the widening carries no
    behaviour, and this test says so out loud rather than leaving it implied.
    """
    watchlist = Watchlist.from_json(read_text(CONFIG_DIR / "watchlist.json"))
    assert [entity.id for entity in watchlist.entities if entity.kind is EntityKind.SUBJECT] == []


def test_every_committed_entity_carries_an_alias() -> None:
    """An entity with no alias is never matched and never lifts a score."""
    watchlist = Watchlist.from_json(read_text(CONFIG_DIR / "watchlist.json"))
    assert watchlist.entities, "an empty watchlist caps entity coverage at zero"
    assert [entity.id for entity in watchlist.entities if not entity.aliases] == []


def test_a_retired_entity_stops_matching_but_keeps_its_tombstone() -> None:
    payload = watchlist_payload()
    first = payload["entities"][0]
    first.update(status="retired", retired_on="2026-08-26")
    watchlist = Watchlist.model_validate(payload)

    assert first["id"] not in watchlist.entity_terms()
    assert first["id"] in {entity.id for entity in watchlist.entities}
