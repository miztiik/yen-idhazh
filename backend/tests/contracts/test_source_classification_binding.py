"""Do configured source tiers bind to the selected plan without changing its rank?"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from idhazh.config import load
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.sources import Sources
from idhazh.stages.plan import selected_plan_from

from ._fixtures import copy_config

pytestmark = pytest.mark.contract


def read(root: Path, name: str) -> dict[str, Any]:
    value: dict[str, Any] = json.loads((root / name).read_text(encoding="utf-8"))
    return value


def write(root: Path, name: str, value: dict[str, Any]) -> None:
    (root / name).write_text(json.dumps(value), encoding="utf-8")


def extended_config(tmp_path: Path) -> Path:
    copy_config(tmp_path)
    root = tmp_path / "config"
    taxonomy = read(root, "taxonomy.json")
    tier_template = next(
        (entry for entry in taxonomy["source_tiers"] if entry["status"] == "active"), None
    )
    if tier_template is None:
        pytest.skip("This integration fixture needs one configured source tier")
    tier_id = max(tier["id"] for tier in taxonomy["source_tiers"]) + 1
    taxonomy["source_tiers"].append(
        {**tier_template, "id": tier_id, "display_name": "Review", "weight": 0.8}
    )
    write(root, "taxonomy.json", taxonomy)
    sources = read(root, "sources.json")
    if not sources["feeds"]:
        pytest.skip("This integration fixture needs one configured feed")
    sources["feeds"][0]["tier"] = tier_id
    write(root, "sources.json", sources)
    return root


def test_configured_tier_binds_to_selected_rank_without_recomputing_it(tmp_path: Path) -> None:
    root = extended_config(tmp_path)
    settings = load(root)
    feed = settings.sources.feeds[0]
    url = "https://example.test/registry"
    score = 1.25
    selected = {
        "date": "2026-10-20",
        "run_id": "2026-10-20-42",
        "generated_at": "2026-10-20T07:00:00Z",
        "selected_input": {
            "producer_sha": "a" * 40,
            "attempt": 1,
            "artifact_sha256": "b" * 64,
            "config_sha256": "c" * 64,
            "rank_version": "selected-test",
        },
        "items": [{
            "item_id": "article-0000000000000000",
            "url_key": derive_url_key(url),
            "canonical_url": url,
            "source_id": feed.id,
            "rank_score": score,
        }],
    }
    (planned,) = selected_plan_from(selected, settings=settings, shards=None).items
    assert planned.tier == feed.tier
    assert planned.rank_score == score
    assert planned.tier_score is None


@pytest.mark.parametrize(
    "change",
    [
        "missing-weight",
        "duplicate-tier",
        "unknown-tier",
        "default-tier",
        "nonfinite-weight",
        "invalid-property",
        "conflicting-legacy-weight",
        "obsolete-feed-floor",
    ],
)
def test_invalid_registry_refuses_loading_by_name(tmp_path: Path, change: str) -> None:
    root = extended_config(tmp_path)
    taxonomy = read(root, "taxonomy.json")
    source_tier_id = taxonomy["source_tiers"][-1]["id"]
    if change == "missing-weight":
        del taxonomy["source_tiers"][-1]["weight"]
    elif change == "duplicate-tier":
        taxonomy["source_tiers"].append(taxonomy["source_tiers"][-1])
    elif change == "unknown-tier":
        taxonomy["source_tiers"].pop()
    elif change == "default-tier":
        taxonomy["default_entity_tier"] = 99
    elif change == "nonfinite-weight":
        taxonomy["source_tiers"][-1]["weight"] = float("inf")
    elif change == "invalid-property":
        taxonomy["source_tiers"][-1]["invented_rule"] = True
    elif change == "conflicting-legacy-weight":
        app = read(root, "idhazh.json")
        app["collect"]["tier_weights"] = {
            "institution": 0.9,
            "trade_press": 0.6,
            "community": 0.3,
        }
        write(root, "idhazh.json", app)
    elif change == "obsolete-feed-floor":
        app = read(root, "idhazh.json")
        app["collect"]["vertical_feed_floors"] = {"ai": 1}
        write(root, "idhazh.json", app)
    write(root, "taxonomy.json", taxonomy)
    expected_error = {
        "missing-weight": "weight",
        "duplicate-tier": "source tier ids",
        "unknown-tier": f"tier {source_tier_id}",
        "default-tier": "default_entity_tier",
        "nonfinite-weight": "finite",
        "invalid-property": "invented_rule",
        "conflicting-legacy-weight": "conflicts",
        "obsolete-feed-floor": "collect.vertical_feed_floors",
    }[change]
    with pytest.raises((ValueError, ValidationError), match=expected_error):
        load(root)


def test_old_catalog_keeps_the_retired_identity_and_endpoint() -> None:
    sources = Sources.model_validate({
        "version": "2026-12-03",
        "feeds": [],
        "salience": [],
        "retired": [{
            "id": "saved-wire", "url": "https://example.test/feed", "title": "Saved wire",
            "status": "retired", "retired_on": "2026-12-01", "tier": 2, "vertical": "ai",
        }],
    })
    [feed] = sources.known_feeds()
    assert (feed.id, feed.url, feed.tier, feed.retired_on) == (
        "saved-wire", "https://example.test/feed", 2, "2026-12-01",
    )
    assert not sources.feeds
    assert Sources.from_json(sources.to_json()).retired == [feed]


def test_configured_defaults_apply_only_to_authored_config(tmp_path: Path) -> None:
    root = extended_config(tmp_path)
    taxonomy = read(root, "taxonomy.json")
    default_tier = taxonomy["source_tiers"][-1]["id"]
    explicit_tier = next(
        tier["id"]
        for tier in taxonomy["source_tiers"]
        if tier["id"] != default_tier and tier["status"] == "active"
    )
    taxonomy["default_entity_tier"] = default_tier
    write(root, "taxonomy.json", taxonomy)
    watchlist = read(root, "watchlist.json")
    watchlist["entities"][0]["feeds"] = [
        {
            "id": "entity-review-default",
            "title": "Entity review default",
            "url": "https://example.test/feed",
        },
        {
            "id": "entity-review-explicit",
            "title": "Entity review explicit",
            "url": "https://example.test/second-feed",
            "tier": explicit_tier,
        },
    ]
    write(root, "watchlist.json", watchlist)
    settings = load(root)
    assert settings.watchlist.entities[0].feeds[0].tier == default_tier
    assert settings.watchlist.entities[0].feeds[1].tier == explicit_tier
