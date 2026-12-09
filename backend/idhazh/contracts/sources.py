"""Which feed identities and endpoints the curated catalog records."""

from __future__ import annotations

from typing import Any, ClassVar, Self

from pydantic import ConfigDict, Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    Model,
    Slug,
    Url,
    records_json,
)
from idhazh.contracts.taxonomy import (
    Lifecycled,
    LifecycleStatus,
    SourceTier,
)


class FeedDef(Lifecycled):
    """One RSS/Atom feed and its editorial source identity."""

    id: Slug
    added_on: DateStamp | None = Field(
        default=None,
        description="UTC date the feed first entered the catalog; null means unknown.",
    )
    title: str = Field(min_length=1)
    url: Url
    tier: SourceTier
    publisher_id: Slug | None = None
    retirement_reason: str | None = Field(
        default=None,
        min_length=1,
        description="Open lowercase reason for retirement; null means unknown or not retired.",
    )
    weight: float = Field(
        default=1.0,
        ge=0.0,
        le=1.0,
        description="Soft retirement: drop the weight, observe, then retire.",
    )

    @model_validator(mode="after")
    def _retirement_metadata_matches_feed_lifecycle(self) -> Self:
        retired = self.status is LifecycleStatus.RETIRED
        if self.retirement_reason is not None and not retired:
            raise ValueError("retirement_reason is only meaningful on a retired feed")
        if retired and self.added_on is not None and self.retirement_reason is None:
            raise ValueError("a newly retired feed needs retirement_reason")
        if self.retirement_reason is not None and (
            not self.retirement_reason.strip()
            or self.retirement_reason != self.retirement_reason.lower()
        ):
            raise ValueError("feed retirement_reason must be nonempty lowercase text")
        if (
            self.retired_on is not None
            and self.added_on is not None
            and self.retired_on < self.added_on
        ):
            raise ValueError("retired_on cannot precede added_on")
        return self


class PublisherDef(Model):
    """One reviewed editorial publication reserved in the source catalog."""

    id: Slug
    display_name: str = Field(min_length=1)


class SalienceFeedDef(Lifecycled):
    """A published fact about a URL already in the pool. It never discovers.

    A vote sets `on_front_page` on the item, so the page can say another desk
    led with this story. It was also worth `collect.front_page_bonus` in the
    selection score until 2026-09-13, when the term was removed: it fired on 8
    of 5,682 published stories - 0.1 percent - while being worth more than the
    step between two source tiers, and a move nobody can attribute to a term is
    not a ranking term. The vote is still recorded, so restoring the term costs
    one weight once the signal is actually being supplied.

    There is no per-feed weight here and there never was a use for one. An
    aggregator has no subject taxonomy to be graded on.
    """

    id: Slug
    title: str = Field(min_length=1)
    url: Url


class Sources(Contract):
    """`config/sources.json` - what the Collect stage consults."""

    __schema_stem__: ClassVar[str] = "sources"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "Catalogs dated before 2026-12-08 may record an obsolete feed vertical; "
                "it is discarded. Source identities and lifecycle facts are retained."
            ),
        },
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-08",
            change="Remove the article subject assignment from active and retired feeds.",
            why="The article supplies the subject; the catalog supplies the source identity.",
        ),
        ChangelogEntry(
            version="2026-12-03",
            change="Remove feed-level form and kind from active and retired feeds.",
            why="The page supplies both observations; a feed identifies the source.",
        ),
        ChangelogEntry(
            version="2026-10-24T21:12:25",
            change="Keep publisher definitions to identity fields and add feed lifecycle metadata.",
            why="Publisher identity is stable; lifecycle belongs to each feed.",
        ),
        ChangelogEntry(
            version="2026-10-24T20:04",
            change="Add publisher definitions and nullable feed references.",
            why="New observations can retain reviewed identity while legacy values remain unknown.",
        ),
        ChangelogEntry(
            version="2026-08-21",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    feeds: list[FeedDef] = Field(
        description="The live list. Collect loops exactly this, so nothing retired belongs here.",
    )
    salience: list[SalienceFeedDef]
    retired: list[FeedDef] = Field(
        default_factory=list,
        description="Tombstones. Never fetched, never ranked, still able to name an id.",
    )
    publishers: list[PublisherDef] = Field(default_factory=list)

    def known_feeds(self) -> list[FeedDef]:
        """Every feed this project has ever read, live or retired.

        A published item carries a `source_id`, and that id has to resolve to a
        title and reviewed publisher long after the feed stopped being read -
        when an older run is re-assembled, or when a source is retired between
        planning and assembly of the same day.
        """
        return [*self.feeds, *self.retired]

    def to_json(self) -> str:
        """Keep each feed identity and its endpoint on one reviewable line."""
        return records_json(self.model_dump(mode="json"))

    @model_validator(mode="before")
    @classmethod
    def _discard_historical_assignment(cls, data: Any) -> Any:
        if not isinstance(data, dict) or not isinstance(version := data.get("version"), str):
            return data
        if version >= "2026-12-08":
            return data
        return {
            **data,
            **{
                name: [
                    {key: value for key, value in row.items() if key != "vertical"}
                    if isinstance(row, dict) else row
                    for row in data[name]
                ]
                for name in ("feeds", "retired") if isinstance(data.get(name), list)
            },
        }

    @model_validator(mode="after")
    def _each_list_holds_what_it_says(self) -> Self:
        for feed in self.feeds:
            if feed.status is LifecycleStatus.RETIRED:
                raise ValueError(f"retired feed {feed.id} belongs in `retired`, not `feeds`")
        for feed in self.retired:
            if feed.status is not LifecycleStatus.RETIRED:
                raise ValueError(f"feed {feed.id} sits in `retired` without a retired status")
        return self

    @model_validator(mode="after")
    def _ids_are_distinct(self) -> Self:
        known = self.known_feeds()
        ids = [feed.id for feed in known] + [feed.id for feed in self.salience]
        if len(set(ids)) != len(ids):
            raise ValueError("feed ids must be distinct across feeds, retired and salience")
        urls = [feed.url for feed in known]
        if len(set(urls)) != len(urls):
            raise ValueError("feed urls must be distinct across feeds and retired")
        publisher_ids = [publisher.id for publisher in self.publishers]
        if len(set(publisher_ids)) != len(publisher_ids):
            raise ValueError("publisher ids must be distinct")
        known_publishers = set(publisher_ids)
        if any(
            feed.publisher_id is not None and feed.publisher_id not in known_publishers
            for feed in known
        ):
            raise ValueError("feed publisher_id must reference a defined publisher")
        return self
