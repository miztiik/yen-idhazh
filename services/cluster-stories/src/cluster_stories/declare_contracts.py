"""Which native payloads must the Digest cluster client validate?"""

import re
from datetime import date, datetime, timedelta
from typing import Final, Literal, Self

from idhazh.contracts.base import ItemId, Slug, Timestamp, Url
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.content_similarity_judge import DrawConfig
from idhazh.contracts.knobs.placement import SameStoryConfig
from idhazh.contracts.story_cluster_identity import CandidateClusterIds, ResolveClusterIdsRequest
from local_api_host.contracts import HostSettings
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from cluster_stories.declare_encoder_client_contracts import (
    PRESET_FILE_PATTERN,
    EncoderIdentity,
    TextSkipCode,
)

# These exact routes identify the wire family, independently of a recipe or release.
API_PREFIX: Final = "/api/2026-12-06"
CLUSTER_PATH: Final = f"{API_PREFIX}/cluster-stories"
HEALTH_PATH: Final = f"{API_PREFIX}/get-cluster-stories-health"
SCHEMA_PATH: Final = f"{API_PREFIX}/get-cluster-stories-schema"
SCHEMA_VERSION: Final = "2026-12-06"
LEASE_HEADER: Final = "x-cluster-stories-lease"
_CONTENT_ID_PATTERN: Final = re.compile(r"article-[0-9a-hjkmnp-tv-z]{16}")


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class RecipeChange(Contract):
    version: Literal["2026-12-08", "2026-12-06"]
    change: str = Field(min_length=1)


class SettingsChange(Contract):
    version: Literal["2026-12-11", "2026-12-08", "2026-12-06"]
    change: str = Field(min_length=1)


class Policy(SameStoryConfig):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class DrawSettings(DrawConfig):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Recipe(Contract):
    version: Literal["2026-12-08"]
    changelog: tuple[RecipeChange, ...] = Field(min_length=1, max_length=5)
    representation: Literal["headline-summary"]
    vector_format: Literal["float"]
    encoder_preset_file: str = Field(pattern=PRESET_FILE_PATTERN)
    policy: Policy
    group_identical_titles: bool
    window_hours: float = Field(gt=0, allow_inf_nan=False)
    inactivity_hours: float = Field(gt=0, allow_inf_nan=False)
    time_weight: float = Field(ge=0, le=0, allow_inf_nan=False)
    draw: DrawSettings
    histogram_bins: int = Field(gt=0)

    @model_validator(mode="after")
    def bound_inactivity(self) -> Self:
        if self.inactivity_hours > self.window_hours:
            raise ValueError("Inactivity must not exceed the article window")
        return self


class Settings(Contract):
    version: Literal["2026-12-11"]
    changelog: tuple[SettingsChange, ...] = Field(min_length=1, max_length=5)
    host: HostSettings
    recipe_file: str = Field(pattern=r"^config/cluster-stories/presets/[a-z0-9-]+\.json$")
    max_articles: int = Field(gt=0)
    max_pairs: int = Field(gt=0)
    max_article_chars: int = Field(gt=0)
    max_work_texts: int = Field(gt=0)
    max_response_bytes: int = Field(gt=0)
    max_active_keys: int = Field(gt=0)
    max_lifecycle_entries: int = Field(gt=0)
    max_vector_cache_entries: int = Field(ge=0)
    startup_timeout_ms: int = Field(gt=0)
    force_shutdown_timeout_ms: int = Field(gt=0)
    request_timeout_ms: int = Field(gt=0)
    probe_interval_ms: int = Field(gt=0)
    lease_bytes: int = Field(ge=16)

    @model_validator(mode="after")
    def require_routes(self) -> Self:
        versions = [entry.version for entry in self.changelog]
        if versions[0] != "2026-12-11" or any(
            versions[index] >= versions[index - 1] for index in range(1, len(versions))
        ):
            raise ValueError("Settings changelog must list unique newest-first dates")
        if (
            self.host.health_path != HEALTH_PATH
            or self.host.schema_path != SCHEMA_PATH
            or self.host.schema_version != SCHEMA_VERSION
            or not self.host.propagate_trace_context
        ):
            raise ValueError("Cluster hosting must use native dated routes and traces")
        return self


class Article(Contract):
    item_id: ItemId
    vertical: Slug | None = Field(default=None, exclude_if=lambda value: value is None)
    source_url: Url
    source_id: Slug
    source_name: str = Field(min_length=1)
    title: str
    summary: str
    published_at: Timestamp | None
    time_source: TimeSource | None
    band: ConfidenceBand
    truncated: bool
    rank_score: float | None = Field(allow_inf_nan=False)
    introduced_by_run: int = Field(ge=1)
    carried_by: int = Field(default=1, ge=1)

    @model_validator(mode="after")
    def require_addressed_id(self) -> Self:
        if self.vertical is None:
            if _CONTENT_ID_PATTERN.fullmatch(self.item_id) is None:
                raise ValueError("An article without a vertical requires a stable content ID")
        elif not self.item_id.startswith(f"{self.vertical}-"):
            raise ValueError("Placement IDs must be addressed by their vertical")
        return self

    @field_validator("title", "summary")
    @classmethod
    def require_utf8(cls, value: str) -> str:
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise ValueError("Article text must be valid UTF-8") from None
        return value


class Placement(Contract):
    day: date
    article: Article


class ArticleWindow(Contract):
    date: date
    cutoff: datetime = Field(description="Trusted Assembly cutoff instant in UTC.")
    articles: tuple[Placement, ...]

    @field_validator("cutoff")
    @classmethod
    def require_utc(cls, value: datetime) -> datetime:
        if value.utcoffset() != timedelta(0):
            raise ValueError("Cutoff must be aware UTC")
        return value

    @model_validator(mode="after")
    def unique_placements(self) -> Self:
        ids = [entry.article.item_id for entry in self.articles]
        if len(set(ids)) != len(ids):
            raise ValueError("The bounded window must contain unique placement IDs")
        if self.date != self.cutoff.date() or any(entry.day > self.date for entry in self.articles):
            raise ValueError("Placement days must not follow the trusted cutoff")
        return self


class RecipeIdentity(Contract):
    recipe_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    encoder: EncoderIdentity


class ClusterStoriesRequest(ArticleWindow):
    uuid: ResolveClusterIdsRequest

    @model_validator(mode="after")
    def require_one_cutoff(self) -> Self:
        if self.uuid.cutoff != self.cutoff:
            raise ValueError("Membership and candidate state must use one trusted cutoff")
        return self


class Cluster(Contract):
    anchor_item_id: str
    member_item_ids: tuple[str, ...]
    full_member_item_ids: tuple[str, ...]
    faithful_outlets_today: int = Field(ge=0)
    total_outlets_today: int = Field(ge=0)
    earlier_outlets_36h: int = Field(ge=0)
    centroid_mean_cosine: float | None = Field(ge=-1, le=1, allow_inf_nan=False)
    centroid_min_cosine: float | None = Field(ge=-1, le=1, allow_inf_nan=False)
    unique_summary_count: int = Field(ge=0)
    median_summary_words: int = Field(ge=0)


class Skip(Contract):
    item_id: str
    role: Literal["full", "title"] = "full"
    code: Literal[TextSkipCode, "OUT_OF_WINDOW", "MISSING_TIME"]


class MergesByTrigger(Contract):
    headline: int = Field(default=0, ge=0)
    singleton_cosine: int = Field(default=0, ge=0)
    centroid_guard: int = Field(default=0, ge=0)
    title_relax: int = Field(default=0, ge=0)


class ClusterTopology(Contract):
    silhouette_grouped: float | None = Field(default=None, ge=-1, le=1, allow_inf_nan=False)
    silhouette_all: float | None = Field(default=None, ge=-1, le=1, allow_inf_nan=False)
    davies_bouldin_index: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    calinski_harabasz_index: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    dbcv_index: float | None = Field(default=None, ge=-1, le=1, allow_inf_nan=False)
    hubness_skewness_k10: float | None = Field(default=None, allow_inf_nan=False)


class ClusterDiagnostics(Contract):
    encode_elapsed_ms: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    cluster_elapsed_ms: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    vector_cache_hits: int = Field(default=0, ge=0)
    merges_by_trigger: MergesByTrigger = Field(default_factory=MergesByTrigger)
    topology: ClusterTopology = Field(default_factory=ClusterTopology)


class ClusterStoriesResult(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    recipe: RecipeIdentity
    clusters: tuple[Cluster, ...]
    candidate: CandidateClusterIds
    skips: tuple[Skip, ...]
    diagnostics: ClusterDiagnostics = Field(default_factory=ClusterDiagnostics)


ErrorCode = Literal[
    "HOST_FORBIDDEN",
    "ORIGIN_FORBIDDEN",
    "LEASE_FORBIDDEN",
    "INVALID_REQUEST",
    "BODY_TOO_LARGE",
    "UNSUPPORTED_MEDIA",
    "INPUT_TIMEOUT",
    "NOT_FOUND",
    "METHOD_NOT_ALLOWED",
    "BUSY",
    "ENCODER_FAILED",
    "RESPONSE_TOO_LARGE",
    "WORK_LIMIT",
]


class Refusal(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    status: Literal["refused"] = "refused"
    code: ErrorCode


class Health(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    status: Literal["ready", "failed"]
    pid: int = Field(gt=0)
    recipe: RecipeIdentity
