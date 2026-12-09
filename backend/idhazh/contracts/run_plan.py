"""The day's work list, decided before any weights load.

The plan job reads feeds, deduplicates and ranks - all deterministic
arithmetic, no model - then writes this. Workers read it and never re-decide
what to work on, which is what makes a shard replayable and a re-run cheap.

Ranking lives here rather than in a worker for a reason: how many of our feeds
carried one address is a fact only something holding the whole day can see, and
so is where a story sits against every other story of the day.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, ClassVar, Final, Self

from pydantic import (
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from idhazh.contracts.article import UntrustedLine
from idhazh.contracts.base import (
    ChangelogEntry,
    CommitSha,
    Contract,
    DateStamp,
    ItemId,
    Model,
    RunId,
    Sha256,
    Slug,
    Timestamp,
    Url,
    UrlKey,
    derive_url_key,
)
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.taxonomy import SourceTier

#: The day edges the already-published histogram is cut on, counted from the
#: date an address was first published to the date of the run that refused it.
#:
#: 0 to 1 is the guard's most frequent fire and the one no cover could ever
#: change: an earlier run of the same day published it. 90 is
#: `collect.seen_window_days`, and the config refuses any finite published cover
#: at or below that - so every band from 90 on is exactly what a finite cover
#: could forget, and the three of them say how much.
PUBLISHED_AGE_EDGES: Final[tuple[int, ...]] = (0, 1, 7, 30, 90, 180, 365)

#: The same edges as `[from, to)` pairs, oldest band open-ended.
PUBLISHED_AGE_BANDS: Final[tuple[tuple[int, int | None], ...]] = tuple(
    zip(PUBLISHED_AGE_EDGES, (*PUBLISHED_AGE_EDGES[1:], None), strict=True)
)


class PublishedAgeBand(Model):
    """How many refused addresses fall in one band of days since publication.

    A count on its own says the guard fired. It cannot say whether a cover of a
    given width would have let any of those addresses through, and that is what
    the width of the cover turns on - so the bands are recorded beside the count.

    Every declared band is written, including the empty ones. A band that is
    absent and a band holding nothing are different answers, and only one of
    them is a measurement.
    """

    from_days: int = Field(ge=0, description="Days since publication, inclusive.")
    to_days: int | None = Field(
        default=None,
        ge=1,
        description="Exclusive upper edge, in days. Null on the open-ended oldest band.",
    )
    addresses: int = Field(ge=0, description="Distinct addresses the guard refused in this band.")

    @model_validator(mode="after")
    def _a_band_has_width(self) -> Self:
        if self.to_days is not None and self.to_days <= self.from_days:
            raise ValueError("a band's upper edge must sit above its lower one")
        return self

    @classmethod
    def histogram(cls, ages: Iterable[int]) -> list[PublishedAgeBand]:
        """Cut ages in days into the declared bands, empty bands included."""
        counts = [0] * len(PUBLISHED_AGE_BANDS)
        for age in ages:
            for index, (low, high) in enumerate(PUBLISHED_AGE_BANDS):
                if low <= age and (high is None or age < high):
                    counts[index] += 1
                    break
        return [
            cls(from_days=low, to_days=high, addresses=count)
            for (low, high), count in zip(PUBLISHED_AGE_BANDS, counts, strict=True)
        ]


class PlannedItem(Model):
    """One URL that survived deduplication and was chosen for the day.

    `item_id` is derived from `url_key`, so the same article carries the same
    id on every run of every day. `published_at` is the time the run believes -
    the feed's own date, unless it claimed a future too far ahead to be true,
    in which case it is when we first saw the address. `time_source` says which
    of the two it is.

    `rank_score` is the number the day is ordered on, and the eight terms under
    it are what it was built from: `authority_score` plus `carriage_step` plus
    `watchlist_bonus` plus `lens_bonus` plus `recency_bonus` is `rank_score`,
    and `tier_score` times `feed_weight` times `feed_reliability` is
    `authority_score`. Every one of the thirteen score fields is null on a plan
    written before 2026-09-14 - unknown, and never a term worth nothing.
    """

    item_id: ItemId
    url_key: UrlKey
    source_url: Url | None = Field(default=None, description="The offered address, if recorded.")
    canonical_url: Url = Field(description="After canonicalisation. url_key derives from it.")
    source_id: Slug = Field(description="The feed that carried it first.")
    tier: SourceTier
    vertical: Slug | None = None
    title: UntrustedLine | None = None
    published_at: Timestamp | None = None
    time_source: TimeSource | None = Field(
        default=None,
        description=(
            "Which clock published_at came from. Null on a plan written before the "
            "field existed - unknown, and never a claim about a clock."
        ),
    )

    carried_by: int | None = Field(
        default=None, ge=1, description="Independent feeds that carried this story, if recorded."
    )
    watchlist_hit: bool | None = None
    on_front_page: bool | None = Field(
        default=None, description="Whether a salience feed voted for it, if observed."
    )
    rank_score: float = Field(ge=0.0, allow_inf_nan=False)

    authority_score: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "The best-trusted feed that carried this story, scored: its tier score "
            "times its own weight times its reliability. The largest term of the "
            "score, and the only one that is a product rather than a step."
        ),
    )
    tier_score: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "taxonomy.source_tiers for that feed's tier. From the same feed that won "
            "authority_score, never from another carrier of the story."
        ),
    )
    feed_weight: float | None = Field(
        default=None,
        ge=0.0,
        description="That feed's own weight from config/sources.json. Soft retirement.",
    )
    feed_reliability: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "That feed's factor from the trailing feed-health window, built once per "
            "run by telemetry.source_health.reliability. 1.0 means no recent evidence against it."
        ),
    )
    carriage_step: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "collect.carriage_step when more than one feed carried this address, and "
            "0.0 when one did. A flat step that fires once, never a count."
        ),
    )
    watchlist_bonus: float | None = Field(
        default=None,
        ge=0.0,
        description="collect.watchlist_bonus when watchlist_hit, and 0.0 when not.",
    )
    lens_bonus: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "The weight of the one lens this story earned most from, matched on the "
            "headline. Never the sum of several, and 0.0 when no lens matched."
        ),
    )
    recency_bonus: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "collect.recency_weight decayed by age at plan time. Orders what the age "
            "gate already admitted; it never admits anything itself."
        ),
    )

    label_confidence: float | None = Field(
        default=None,
        description=(
            "How sure the label call was of what this article is about. No producer "
            "yet - declared so the row shape stops moving, and null until the "
            "article-classification work writes it."
        ),
    )
    relationship_score: float | None = Field(
        default=None,
        description=(
            "How well the picture a run planned matches the relationship the article "
            "states. No producer yet - null until the visual planning work writes it."
        ),
    )
    fit_weight: float | None = Field(
        default=None,
        description=(
            "How well the chosen chart form fits the data it draws. No producer yet - "
            "null until the visual planning work writes it."
        ),
    )
    dual_score: float | None = Field(
        default=None,
        description=(
            "The pair of readings a two-axis story is scored on. No producer yet - "
            "null until the known-defects work writes it."
        ),
    )
    null_score: float | None = Field(
        default=None,
        description=(
            "What this story scores against the no-visual baseline. No producer yet - "
            "null until the known-defects work writes it."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _legacy_defaults(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("vertical") is not None:
            return {"carried_by": 1, "watchlist_hit": False, "on_front_page": False, **data}
        return data

    @model_validator(mode="after")
    def _identity_is_rebuilt_not_trusted(self) -> Self:
        if self.url_key != derive_url_key(self.canonical_url):
            raise ValueError("url_key must be the sha256 of canonical_url, recomputed on read")
        if self.vertical is None:
            if not self.item_id.startswith("article-") or any(
                value is not None for value in (
                    self.source_url, self.carried_by, self.watchlist_hit, self.on_front_page,
                    self.authority_score, self.tier_score, self.feed_weight, self.feed_reliability,
                    self.carriage_step, self.watchlist_bonus, self.lens_bonus, self.recency_bonus,
                )
            ):
                raise ValueError("selected articles require the current ID without legacy facts")
        elif not self.item_id.startswith(f"{self.vertical}-"):
            raise ValueError("item_id must be addressed <vertical>-<NN>")
        elif any(
            value is None
            for value in (self.source_url, self.carried_by, self.watchlist_hit, self.on_front_page)
        ):
            raise ValueError("legacy planned items require the offered address and rank facts")
        return self

    @model_validator(mode="after")
    def _the_clock_and_the_time_agree(self) -> Self:
        if self.time_source is not None and self.time_source.names_a_clock != (
            self.published_at is not None
        ):
            raise ValueError("time_source names a clock exactly when published_at carries a time")
        return self

    @model_serializer(mode="wrap")
    def _serialize_variant(self, serialize: SerializerFunctionWrapHandler) -> dict[str, Any]:
        data: dict[str, Any] = serialize(self)
        if self.vertical is None:
            for key in ("source_url", "vertical", "carried_by", "watchlist_hit", "on_front_page"):
                data.pop(key, None)
        return data


class VerticalPlan(Model):
    """Why a vertical contributed what it did, including when it contributed nothing."""

    id: Slug
    considered: int = Field(ge=0, description="Distinct URLs the feeds offered.")
    planned: int = Field(ge=0)
    eligible_feeds: int = Field(
        ge=0,
        description=(
            "Feeds on this desk whose configured address this run may lawfully ask: "
            "not a curated tombstone, not a retired endpoint, and not one robots.txt "
            "refused or left unknown. A resting or failing endpoint is counted, "
            "because the floor measures how many independent sources a desk has "
            "rather than how many answered today."
        ),
    )
    feed_floor: int | None = Field(
        default=None,
        ge=0,
        description=(
            "The vertical feed floor from collect.vertical_feed_floors this count "
            "was measured against, so a "
            "payload can be read without the config that produced it. Null on a plan "
            "written before the field existed - unknown, never a floor of zero."
        ),
    )
    below_feed_floor: bool = Field(
        default=False, description="Under its floor, so it is collected but never rendered."
    )
    too_old: int = Field(
        default=0,
        ge=0,
        description=(
            "Of those considered, how many were past collect.max_age_hours. A desk "
            "whose feeds serve a back catalogue thins for this reason and no other, "
            "and a thin desk that cannot say why reads as a broken run."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _the_old_name_still_reads(cls, data: Any) -> Any:
        """`live_feeds` was renamed on 2026-09-02. A plan spelling it still loads.

        The count changed meaning as well as name - it excluded a curated
        tombstone and nothing else - so the old value is carried across as the
        best answer that payload has, and `feed_floor` stays absent rather than
        being invented from today's config. The model forbids unknown keys, so
        without this a plan an earlier build wrote would be refused outright
        (section 11).

        Digest fragments embed this shape separately from the active run-plan
        layout. Those fragments still need their vertical counts read as written.
        """
        if isinstance(data, dict) and "live_feeds" in data and "eligible_feeds" not in data:
            migrated = dict(data)
            migrated["eligible_feeds"] = migrated.pop("live_feeds")
            return migrated
        return data

    @model_validator(mode="after")
    def _cannot_plan_more_than_it_saw(self) -> Self:
        if self.planned > self.considered:
            raise ValueError("a vertical cannot plan more items than it considered")
        if self.too_old > self.considered:
            raise ValueError("a vertical cannot drop more items than it considered")
        if self.below_feed_floor and self.planned:
            raise ValueError("a vertical under its feed floor plans nothing")
        return self


class SelectedInputBinding(Model):
    """Native proof of the one selection; the selection itself is owned by Zod."""

    producer_sha: CommitSha
    attempt: int = Field(ge=1, strict=True)
    artifact_sha256: Sha256
    config_sha256: Sha256
    rank_version: Slug


class RunPlan(Contract):
    """Which articles the plan job assigned to the native workers."""

    __schema_stem__: ClassVar[str] = "run-plan"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Historical plans retain their feed facts and order. Only named trials "
                "may record fixed_input; a production plan needs its selected input binding."
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-08",
            change="Bind selected digest inputs and distinguish named fixed-input trials.",
            why="Work and recovery must use the same selection without reopening offers.",
        ),
        ChangelogEntry(
            version="2026-12-03",
            change="Remove source_form from planned items.",
            why="Document form is not known before extraction.",
        ),
        ChangelogEntry(
            version="2026-10-20",
            change="Source classification accepts open kind and numeric tier identifiers.",
            why="Registry membership can change without invalidating recorded payloads.",
        ),
        ChangelogEntry(
            version="2026-10-12",
            change="A plan records the work shards its run dispatches.",
            why="Assembly recounted the shards and missed an operator's dispatch count.",
        ),
        ChangelogEntry(
            version="2026-09-14",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    date: DateStamp
    run_id: RunId
    generated_at: Timestamp
    stale: bool = Field(
        default=False,
        description="Discovery failed and an earlier list was reused. Never skip a day silently.",
    )
    feeds_read: int = Field(default=0, ge=0)
    feeds_failed: int = Field(default=0, ge=0)
    feeds_skipped: int = Field(
        default=0,
        ge=0,
        description=(
            "Never asked this run: resting out a quarantine, or configured at an "
            "address the retirement ledger holds. Neither read nor failed."
        ),
    )
    dropped_published: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Distinct addresses this run collected on a desk it plans and then "
            "refused, because the published ledger already holds them. Null on a "
            "plan written before the field existed - unknown, and never a run where "
            "the guard refused nothing."
        ),
    )
    dropped_published_ages: list[PublishedAgeBand] | None = Field(
        default=None,
        description=(
            "How old those addresses were, cut on PUBLISHED_AGE_BANDS. Every band is "
            "written, so a zero here is a measured zero. Null exactly when "
            "dropped_published is."
        ),
    )
    verticals: list[VerticalPlan] = Field(default_factory=list)
    items: list[PlannedItem] = Field(default_factory=list)
    selected_input: SelectedInputBinding | None = None
    fixed_input: bool | None = Field(
        default=None, strict=True, exclude_if=lambda value: value is None,
        description="True only for a private pipeline test plan drawn from named articles.",
    )
    shards: int | None = Field(
        default=None,
        ge=1,
        strict=True,
        description=(
            "Work shards this run dispatches, decided once when the plan is made: "
            "an operator's dispatch count when one was given, otherwise shard_count "
            "over this plan's items. Every later job reads it here. Null on a plan "
            "written before the count was recorded, which is unknown and never recomputed."
        ),
    )

    @model_validator(mode="after")
    def _the_guard_count_and_its_bands_agree(self) -> Self:
        """One number and its breakdown are recorded together, or neither is.

        A count with no bands cannot answer the question the bands exist for, and
        bands with no count are a breakdown of nothing. Either half on its own
        would read as a measurement while being unable to support one.
        """
        if (self.dropped_published is None) != (self.dropped_published_ages is None):
            raise ValueError("dropped_published and its age bands are recorded together")
        if self.dropped_published_ages is None:
            return self
        edges = [(band.from_days, band.to_days) for band in self.dropped_published_ages]
        if edges != list(PUBLISHED_AGE_BANDS):
            raise ValueError("the age bands must be every declared band, in order")
        if sum(band.addresses for band in self.dropped_published_ages) != self.dropped_published:
            raise ValueError("the age bands must account for every refused address")
        return self

    @model_validator(mode="after")
    def _the_list_is_ordered_and_distinct(self) -> Self:
        if len({item.url_key for item in self.items}) != len(self.items):
            raise ValueError("a planned list is deduplicated - url_key appears once")
        if len({item.item_id for item in self.items}) != len(self.items):
            raise ValueError("item ids must be distinct")

        if self.selected_input is not None or self.fixed_input:
            if (
                (self.fixed_input and self.selected_input is not None)
                or self.run_id[:10] != self.date
                or (self.selected_input is not None and self.shards is None)
                or self.stale or self.verticals
                or self.dropped_published is not None
                or (self.fixed_input and (
                    not self.items or self.feeds_read or self.feeds_failed or self.feeds_skipped
                ))
                or any(item.vertical is not None for item in self.items)
            ):
                raise ValueError("current plan requires its own UTC day and a single input variant")
            return self

        seen: dict[str, float] = {}
        counts: dict[str, int] = {}
        for item in self.items:
            if item.vertical is None:
                raise ValueError("a plan without selected input requires legacy items")
            previous = seen.get(item.vertical)
            if previous is not None and item.rank_score > previous:
                raise ValueError("within a vertical, rank_score may never increase down the list")
            seen[item.vertical] = item.rank_score
            counts[item.vertical] = counts.get(item.vertical, 0) + 1

        counted = {vertical.id: vertical.planned for vertical in self.verticals}
        for vertical_id, total in counts.items():
            if counted.get(vertical_id) != total:
                raise ValueError(f"vertical {vertical_id} counts disagree with its items")
        return self

    @model_serializer(mode="wrap")
    def _serialize_binding(self, serialize: SerializerFunctionWrapHandler) -> dict[str, Any]:
        data: dict[str, Any] = serialize(self)
        if self.selected_input is None:
            data.pop("selected_input", None)
        return data
