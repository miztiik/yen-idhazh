# Source classification

**Last Updated**: 2026-12-11

How source authority tiers are configured, and what historical digests retain.
[Classification](../../concepts/classification.md) owns article labels.

## Recorded identifiers

A source tier identifies its authority weight. It does not assign an article's
section, tags, kind or event.

Recorded tiers are strict positive integers, including in Parquet. A historical
payload does not need membership in the current registry, and its recorded
score is not recalculated. An omitted tier on an old entity feed still reads
as `1`; live configuration uses the configured default instead.

`DigestItem` accepts old `source_kind` slugs in raw days and run fragments so
those files remain readable. The value is inert provenance: it is not used for
lead selection, stance gating or card labels. New items omit it, and the reader
view strips it from all items. No archived day or fragment is backfilled.

## Design rationale

An active feed must use a tier that is active in the taxonomy, because its
weight is part of source ranking. A new tier therefore needs a registered
active ID and numeric weight before any active feed can use it; configuration
loading refuses an unregistered tier instead of guessing.

A feed can carry several article kinds. Removing its kind keeps editorial
judgment on the piece instead of asking the catalog to make it in advance.

## Live configuration

`config/taxonomy.json` owns `source_tiers` and `default_entity_tier`. Tier
entries declare a display name, lifecycle and a finite weight from zero to one.
Stable IDs are retired, never reused. IDs are not ordinal; IDs 1, 2 and 3
currently have weights 1.0, 0.6 and 0.3 respectively.

The loader checks unique IDs and registered tiers for live sources. An obsolete
vertical on a dated older catalog can be read and discarded; the current
catalog has no source-to-section assignment in either list. It retains the feed
ID, endpoint, publisher, tier, weight and lifecycle, including retired feed IDs
needed to read older editions. Omitted entity-feed tiers still use the configured
default. Contract modules never open configuration files.

The feed planner reads each feed's configured tier from the same source file
and writes it unchanged onto every article of the digest input
([the private digest input](feed-harvesting.md#the-private-digest-input)). It
does not check the tier against the registry and never uses it to select.

Current configuration has no `collect.tier_weights`. The explicit historical
reader retains the old named weight block and its omitted-field defaults, but
refuses a conflict with a supplied registry. Those fixed defaults describe
historical input only. It never writes that legacy block back. Missing live
weights fail by tier ID. The feed probe uses configured defaults for an
unregistered address; corpus reconstruction resolves retired feed IDs too and
uses the lowest configured active weight only for an unknown historical feed.

## Verification

`backend/tests/contracts/test_source_classification_history.py` reads named
historical payload fixtures and checks the recorded identifier shapes.

`test_source_classification_binding.py` checks tier changes through planning and
publication, configured defaults and named configuration refusals.

## See also

- [../contracts/schemas.md](../contracts/schemas.md)
- [../../concepts/taxonomy.md](../../concepts/taxonomy.md)
