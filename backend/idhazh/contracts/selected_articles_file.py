"""The planner's selected-articles file, as the digest workers read it.

The planner (TypeScript, `services/feed-ingest-plan`) writes this file when a
run's selection is complete, and the workflow hands it unchanged to every digest
job. TypeScript owns the shape (`DigestSelectedArticlesArtifactSchema` in
`packages/common-contracts`). This is the small hand-written copy Python reads it
through: it names only the fields Python uses and ignores the rest, so a field
only the planner's own readers use is not copied here. Two tests hold the copy
in step, one over each field's name and requiredness and one over the closed
vocabularies and the version it reads
(`backend/tests/contracts/test_selected_articles_file.py`).

The file is a workflow artifact and is never committed.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from idhazh.contracts.base import CommitSha, DateStamp, ItemId, RunId, Sha256, Slug, Url, UrlKey
from idhazh.contracts.taxonomy import SourceTier

#: The one file version this copy reads. A planner that moves the file on has to
#: move this copy and its two tests in the same change.
SELECTED_ARTICLES_VERSION: Final = "2026-12-11"

#: A recorded UTC instant: a whole second or a millisecond, as the planner writes it.
Instant = Annotated[
    str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$")
]


class TimingBasis(StrEnum):
    """Which clock `timing_at` came from, in the planner's words."""

    PUBLISHED_AT = "published_at"
    FIRST_SEEN = "first_seen"
    UNAVAILABLE = "unavailable"


class _Read(BaseModel):
    """Read what is named and ignore the rest."""

    model_config = ConfigDict(extra="ignore", frozen=True)


class SelectedRatings(_Read):
    base_article_score: float = Field(allow_inf_nan=False)


class SelectedArticle(_Read):
    """One article the planner selected, with the text its worker reads."""

    item_id: ItemId
    url_key: UrlKey
    canonical_url: Url
    feed_id: Slug
    tier: SourceTier
    title: str = Field(min_length=1)
    timing_at: Instant | None
    timing_basis: TimingBasis
    ratings: SelectedRatings
    worker_assignment: int | None = Field(ge=0)
    fetched_at: Instant
    extractor_version: str = Field(min_length=1)
    sanitizer_version: str = Field(min_length=1)
    article_text: str = Field(min_length=1)


class SelectedArticlesFile(_Read):
    """The whole file: one run's selection, best article first."""

    schema_version: Literal["2026-12-11"]
    run_id: RunId
    attempt: int = Field(ge=1)
    date: DateStamp
    evaluated_at: Instant
    producer_sha: CommitSha
    config_sha256: Sha256
    rank_offset: float = Field(ge=0.0, allow_inf_nan=False)
    articles: list[SelectedArticle]
