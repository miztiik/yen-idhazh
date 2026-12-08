"""Validate live source references and apply the registry's configured defaults."""

from __future__ import annotations

from idhazh.contracts.knobs.collect import CollectConfig
from idhazh.contracts.sources import Sources
from idhazh.contracts.taxonomy import LifecycleStatus, Taxonomy
from idhazh.contracts.watchlist import Watchlist


def bind_source_classification(
    *, taxonomy: Taxonomy, sources: Sources, watchlist: Watchlist, collect: CollectConfig
) -> None:
    """Refuse broken references before a run can fetch or rank a source."""
    tiers = {entry.id: entry for entry in taxonomy.source_tiers}
    default_tier = taxonomy.entity_tier_default()
    if default_tier not in tiers:
        raise ValueError("taxonomy.default_entity_tier must name a registered source tier")
    if tiers[default_tier].status is not LifecycleStatus.ACTIVE:
        raise ValueError("taxonomy.default_entity_tier must name an active source tier")
    for feed in sources.known_feeds():
        live = feed.status is not LifecycleStatus.RETIRED
        if live and (
            feed.tier not in tiers or tiers[feed.tier].status is not LifecycleStatus.ACTIVE
        ):
            raise ValueError(f"source {feed.id} tier {feed.tier} is not active and registered")
    for entity in watchlist.entities:
        for entity_feed in entity.feeds:
            if "tier" not in entity_feed.model_fields_set:
                entity_feed.tier = default_tier
            if (
                entity.status is not LifecycleStatus.RETIRED
                and entity_feed.status is not LifecycleStatus.RETIRED
                and (
                    entity_feed.tier not in tiers
                    or tiers[entity_feed.tier].status is not LifecycleStatus.ACTIVE
                )
            ):
                raise ValueError(
                    f"entity {entity.id} feed {entity_feed.id} tier {entity_feed.tier} "
                    "is not active and registered"
                )
    collect.bind_source_tiers(taxonomy.source_tiers)
