"""Which stories does the local Top stories service select for one day?

One synchronous loopback POST of the day's placed candidates, cluster signals,
watchlist and selection policy to the owned TypeScript assembly service
(`services/top-stories`). The listener address comes strictly from committed
`config/hono-server.json` (`listeners.assembly`, Guardrail #11); an explicit
loopback `origin` argument is accepted only for isolated test listeners on
ephemeral ports, and an environment variable can never redirect the call.

The caller fails fast on transport errors, non-200 responses, oversized bodies,
schema mismatches, date mismatches or unknown/folded item identifiers.
"""

from __future__ import annotations

import http.client
import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Annotated, Any, Final, Literal, Self
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from idhazh import config
from idhazh.assemble import StoryClusterSummary
from idhazh.contracts.base import DateStamp, Slug
from idhazh.contracts.digest_day import DigestItem, DigestLead
from idhazh.contracts.knobs.placement import PlacementConfig, TopStoriesApiConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.recorded_instant import RecordedInstant
from idhazh.contracts.selected_top_story_row import TopStoryReasonKind
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.contracts.watchlist import Watchlist

#: Protocol constants pinned to `services/top-stories/src/declare-api-paths.ts`
#: and `declare-selection-contracts.ts`, enforced by `test_top_stories_binding.py`.
TOP_STORIES_CONTRACT_VERSION: Final = "2026-12-08"
TOP_STORIES_ALGORITHM: Final = "centroid-cluster-and-watchlist"
SELECT_TOP_STORIES_PATH: Final = f"/api/{TOP_STORIES_CONTRACT_VERSION}/select-top-stories"

#: Environment variable injected by `run-top-stories-task.ts`. Checked against
#: committed `config/hono-server.json`; never trusted as a destination override.
ORIGIN_ENV: Final = "IDHAZH_TOP_STORIES_API_ORIGIN"
HONO_SERVER_CONFIG: Final = "hono-server.json"
_LOOPBACK_HOSTS: Final = frozenset({"127.0.0.1", "::1"})

NonEmptyStr = Annotated[str, Field(min_length=1)]
NonNegativeInt = Annotated[int, Field(ge=0)]
PositiveInt = Annotated[int, Field(ge=1)]
FiniteFloat = Annotated[float, Field(allow_inf_nan=False)]
NonNegativeFloat = Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
CosineFloat = Annotated[float, Field(ge=-1.001, le=1.001, allow_inf_nan=False)]
UnitFloat = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]

LeadTimeSource = Literal["feed", "first_seen", "unknown"]
LeadConfidenceBand = Literal["high", "medium", "low"]
LeadReasonKind = TopStoryReasonKind


class TopStoriesApiError(RuntimeError):
    """The local Top stories selection service did not return a valid answer."""


class _ApiModel(BaseModel):
    """Strict boundary payload matching `services/top-stories` Zod contracts."""

    model_config = ConfigDict(extra="forbid", strict=True, validate_default=True)


class TopStoryCandidatePayload(_ApiModel):
    item_id: NonEmptyStr
    section_id: Slug | None
    title: str
    summary_has_readable_text: bool
    source_id: NonEmptyStr
    source_name: NonEmptyStr
    published_at: RecordedInstant | None
    time_source: LeadTimeSource | None
    band: LeadConfidenceBand
    truncated: bool
    rank_score: FiniteFloat | None
    carried_by: NonNegativeInt | None
    same_story_as: NonEmptyStr | None


class StoryClusterPayload(_ApiModel):
    anchor_item_id: NonEmptyStr
    member_item_ids: list[NonEmptyStr] = Field(min_length=1)
    faithful_outlets_today: PositiveInt
    total_outlets_today: PositiveInt
    earlier_outlets_36h: NonNegativeInt
    centroid_mean_cosine: CosineFloat | None
    centroid_min_cosine: CosineFloat | None
    unique_summary_count: PositiveInt
    median_summary_words: NonNegativeInt

    @model_validator(mode="after")
    def _cluster_counts_and_anchor_are_consistent(self) -> Self:
        if self.faithful_outlets_today > self.total_outlets_today:
            raise ValueError("faithful_outlets_today cannot exceed total_outlets_today")
        if len(set(self.member_item_ids)) != len(self.member_item_ids):
            raise ValueError("member_item_ids must not repeat an item")
        if self.anchor_item_id not in self.member_item_ids:
            raise ValueError("anchor_item_id must belong to member_item_ids")
        return self


class WatchlistEntryPayload(_ApiModel):
    id: NonEmptyStr
    display_name: NonEmptyStr
    terms: list[str]


class TopStoriesPolicyPayload(_ApiModel):
    leading_stories: int = Field(ge=1)
    leading_per_desk: int = Field(ge=1)
    leading_min: int = Field(ge=1)
    lead_cluster_floor: int = Field(ge=2)
    lead_shared_subject_weight: float = Field(ge=0.0, allow_inf_nan=False)
    lead_max_yesterday: int = Field(ge=0)
    lead_rank_weight: float = Field(ge=0.0, allow_inf_nan=False)
    lead_multi_outlet_floor: int = Field(ge=2)
    lead_multi_outlet_weight: float = Field(ge=0.0, allow_inf_nan=False)
    lead_multi_outlet_cap: float = Field(ge=0.0, allow_inf_nan=False)
    lead_cluster_min_summary_words: int = Field(ge=0)
    freshness_offset_hours: float = Field(ge=0.0, allow_inf_nan=False)
    freshness_scale_hours: float = Field(gt=0.0, allow_inf_nan=False)
    freshness_decay_at_scale: float = Field(gt=0.0, le=1.0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _caps_fit_within_block(self) -> Self:
        if self.leading_min > self.leading_stories:
            raise ValueError("leading_min cannot exceed leading_stories")
        if self.leading_per_desk > self.leading_stories:
            raise ValueError("leading_per_desk cannot exceed leading_stories")
        return self


class SelectTopStoriesRequestPayload(_ApiModel):
    date: DateStamp
    now: RecordedInstant
    items: list[TopStoryCandidatePayload]
    story_clusters: list[StoryClusterPayload]
    watchlist: list[WatchlistEntryPayload]
    desk_names: dict[NonEmptyStr, NonEmptyStr]
    policy: TopStoriesPolicyPayload

    @model_validator(mode="after")
    def _identities_are_unique(self) -> Self:
        item_ids = [item.item_id for item in self.items]
        if len(set(item_ids)) != len(item_ids):
            raise ValueError("items must not repeat item_id")
        anchor_ids = [cluster.anchor_item_id for cluster in self.story_clusters]
        if len(set(anchor_ids)) != len(anchor_ids):
            raise ValueError("story_clusters must not repeat anchor_item_id")
        entity_ids = [entry.id for entry in self.watchlist]
        if len(set(entity_ids)) != len(entity_ids):
            raise ValueError("watchlist must not repeat entity id")
        return self


class SelectedTopStory(_ApiModel):
    position: PositiveInt
    item_id: NonEmptyStr
    reason: NonEmptyStr
    reason_kind: LeadReasonKind
    section_id: Slug | None
    source_id: NonEmptyStr
    score: FiniteFloat
    rank_score: FiniteFloat | None
    rank_term: FiniteFloat
    shared_subject_term: NonNegativeFloat
    multi_outlet_term: NonNegativeFloat
    also_covered_by: NonNegativeInt | None
    faithful_outlets_today: PositiveInt
    age_hours: NonNegativeFloat | None
    freshness: UnitFloat
    from_yesterday: bool
    from_desk_fallback: bool
    cluster_anchor_item_id: NonEmptyStr
    primary_subject_id: NonEmptyStr | None
    matched_subjects: list[NonEmptyStr]


class OmittedTopStory(_ApiModel):
    item_id: NonEmptyStr
    refusal: NonEmptyStr


class TopStoriesStats(_ApiModel):
    items_in: NonNegativeInt
    eligible_items: NonNegativeInt
    candidate_count: NonNegativeInt
    selected_count: NonNegativeInt
    real_reason_count: NonNegativeInt
    from_yesterday_count: NonNegativeInt
    yesterday_overflow_count: NonNegativeInt
    under_leading_min: bool
    eligible_multi_outlet_clusters: NonNegativeInt
    selected_multi_outlet_clusters: NonNegativeInt
    omitted_band_low: NonNegativeInt
    omitted_truncated: NonNegativeInt
    omitted_clock_not_feed: NonNegativeInt
    omitted_folded_into_cluster: NonNegativeInt
    omitted_degenerate_text: NonNegativeInt
    omitted_boilerplate_cluster: NonNegativeInt
    omitted_no_reason: NonNegativeInt
    omitted_desk_full: NonNegativeInt
    omitted_source_cap: NonNegativeInt
    omitted_cluster_cap: NonNegativeInt
    omitted_subject_cap: NonNegativeInt
    omitted_block_full: NonNegativeInt
    cutoff_score: FiniteFloat | None
    best_uncapped_omitted_score: FiniteFloat | None
    capped_above_cutoff_count: NonNegativeInt
    best_capped_score: FiniteFloat | None

    @model_validator(mode="after")
    def _counts_and_boundaries_are_consistent(self) -> Self:
        eligibility_omitted = (
            self.omitted_band_low
            + self.omitted_truncated
            + self.omitted_clock_not_feed
            + self.omitted_folded_into_cluster
            + self.omitted_degenerate_text
            + self.omitted_boilerplate_cluster
        )
        if self.items_in != self.eligible_items + eligibility_omitted:
            raise ValueError(
                "items_in must equal eligible_items plus all eligibility omission counts"
            )
        if self.eligible_items != self.candidate_count + self.omitted_no_reason:
            raise ValueError("eligible_items must equal candidate_count plus omitted_no_reason")
        if self.selected_multi_outlet_clusters > self.eligible_multi_outlet_clusters:
            raise ValueError(
                "selected_multi_outlet_clusters cannot exceed eligible_multi_outlet_clusters"
            )
        if self.selected_multi_outlet_clusters > self.selected_count:
            raise ValueError("selected_multi_outlet_clusters cannot exceed selected_count")
        if self.yesterday_overflow_count > self.from_yesterday_count:
            raise ValueError("yesterday_overflow_count cannot exceed from_yesterday_count")
        if self.from_yesterday_count > self.selected_count:
            raise ValueError("from_yesterday_count cannot exceed selected_count")
        if self.real_reason_count > self.selected_count:
            raise ValueError("real_reason_count cannot exceed selected_count")
        if self.under_leading_min and self.selected_count != 0:
            raise ValueError("selected_count must be 0 when under_leading_min is true")
        if self.under_leading_min and self.omitted_block_full != 0:
            raise ValueError("omitted_block_full must be 0 when under_leading_min is true")
        diversity_omitted = (
            self.omitted_desk_full
            + self.omitted_source_cap
            + self.omitted_cluster_cap
            + self.omitted_subject_cap
        )
        cap_omitted = diversity_omitted + self.omitted_block_full
        if not self.under_leading_min and self.candidate_count != self.selected_count + cap_omitted:
            raise ValueError(
                "candidate_count must equal selected_count plus all cap omission counts "
                "when under_leading_min is false"
            )
        if self.under_leading_min and cap_omitted > self.candidate_count:
            raise ValueError("cap omission counts cannot exceed candidate_count")
        if self.capped_above_cutoff_count > diversity_omitted:
            raise ValueError(
                "capped_above_cutoff_count cannot exceed diversity cap omission counts"
            )
        if self.selected_count == 0:
            if self.cutoff_score is not None:
                raise ValueError("cutoff_score must be null when selected_count is 0")
            if self.best_uncapped_omitted_score is not None:
                raise ValueError(
                    "best_uncapped_omitted_score must be null when selected_count is 0"
                )
            if self.capped_above_cutoff_count != 0:
                raise ValueError(
                    "capped_above_cutoff_count must be 0 when selected_count is 0"
                )
            if self.best_capped_score is not None:
                raise ValueError("best_capped_score must be null when selected_count is 0")
        elif self.cutoff_score is None:
            raise ValueError("cutoff_score cannot be null when selected_count is positive")
        if self.omitted_block_full == 0 and self.best_uncapped_omitted_score is not None:
            raise ValueError(
                "best_uncapped_omitted_score must be null when omitted_block_full is 0"
            )
        if self.omitted_block_full > 0 and self.best_uncapped_omitted_score is None:
            raise ValueError(
                "best_uncapped_omitted_score cannot be null when omitted_block_full is positive"
            )
        if self.capped_above_cutoff_count == 0:
            if self.best_capped_score is not None:
                raise ValueError(
                    "best_capped_score must be null when capped_above_cutoff_count is 0"
                )
        elif (
            self.best_capped_score is None
            or self.cutoff_score is None
            or self.best_capped_score <= self.cutoff_score
        ):
            raise ValueError(
                "best_capped_score must exceed cutoff_score when capped_above_cutoff_count "
                "is positive"
            )
        return self


class TopStoriesSelectionResult(_ApiModel):
    """Validated response returned by the current select-top-stories operation."""

    version: Literal["2026-12-08"]
    algorithm: Literal["centroid-cluster-and-watchlist"]
    algorithm_version: Literal["2026-12-08"]
    date: DateStamp
    leads: list[SelectedTopStory]
    omitted: list[OmittedTopStory]
    stats: TopStoriesStats

    @model_validator(mode="after")
    def _stats_match_selected_leads(self) -> Self:
        if self.stats.selected_count != len(self.leads):
            raise ValueError("stats.selected_count must match leads length")
        real_count = sum(1 for lead in self.leads if not lead.from_desk_fallback)
        if self.stats.real_reason_count != real_count:
            raise ValueError("stats.real_reason_count must match non-fallback leads")
        yesterday_count = sum(1 for lead in self.leads if lead.from_yesterday)
        if self.stats.from_yesterday_count != yesterday_count:
            raise ValueError("stats.from_yesterday_count must match yesterday leads")
        if self.leads and self.stats.cutoff_score != self.leads[-1].score:
            raise ValueError("stats.cutoff_score must match the last selected lead score")
        return self

    def to_digest_leads(self) -> list[DigestLead]:
        return [DigestLead(item_id=lead.item_id, reason=lead.reason) for lead in self.leads]


def _parse_loopback_origin(origin: str) -> tuple[str, int]:
    try:
        parsed = urlsplit(origin)
        port = parsed.port
    except ValueError as error:
        raise TopStoriesApiError("invalid loopback Top stories listener origin") from error
    hostname = parsed.hostname
    if (
        parsed.scheme != "http"
        or hostname not in _LOOPBACK_HOSTS
        or port is None
        or not (1 <= port <= 65535)
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path != ""
        or parsed.query != ""
        or parsed.fragment != ""
    ):
        raise TopStoriesApiError("Top stories listener origin must be bare http loopback host:port")
    return hostname, port


def _format_origin(hostname: str, port: int) -> str:
    host = f"[{hostname}]" if ":" in hostname else hostname
    return f"http://{host}:{port}"


def committed_assembly_origin(config_dir: Path = config.DEFAULT_CONFIG_DIR) -> str:
    """Read and validate `listeners.assembly` from committed `config/hono-server.json`."""
    path = config_dir / HONO_SERVER_CONFIG
    try:
        raw: Any = json.loads(path.read_text(encoding="utf-8"))
        assembly = raw["listeners"]["assembly"]
        hostname = assembly["hostname"]
        port = assembly["port"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise TopStoriesApiError(
            f"cannot read listeners.assembly from {HONO_SERVER_CONFIG}"
        ) from error
    if (
        not isinstance(hostname, str)
        or hostname not in _LOOPBACK_HOSTS
        or not isinstance(port, int)
        or isinstance(port, bool)
        or not (1 <= port <= 65535)
    ):
        raise TopStoriesApiError("listeners.assembly must declare a loopback hostname and port")
    return _format_origin(hostname, port)


def resolve_assembly_address(
    *,
    config_dir: Path = config.DEFAULT_CONFIG_DIR,
    origin: str | None = None,
) -> tuple[str, int]:
    """Resolve the loopback `(hostname, port)` for the assembly listener.

    Production always uses committed `config/hono-server.json`. If
    `IDHAZH_TOP_STORIES_API_ORIGIN` is present, it must match that committed
    origin. An explicit `origin` argument is accepted only for isolated
    loopback test listeners.
    """
    if origin is not None:
        return _parse_loopback_origin(origin)
    expected = committed_assembly_origin(config_dir)
    expected_addr = _parse_loopback_origin(expected)
    env_origin = os.environ.get(ORIGIN_ENV)
    if env_origin is not None and _parse_loopback_origin(env_origin) != expected_addr:
        raise TopStoriesApiError(
            f"{ORIGIN_ENV} does not match committed {HONO_SERVER_CONFIG} listeners.assembly"
        )
    return expected_addr


def build_selection_request(
    *,
    date: str,
    now: str,
    items: Sequence[DigestItem],
    story_clusters: Sequence[StoryClusterSummary],
    watchlist: Watchlist,
    desk_names: Mapping[str, str],
    ui: UiConfig,
    placement: PlacementConfig,
) -> SelectTopStoriesRequestPayload:
    """Build the strict JSON request payload expected by `services/top-stories`."""
    candidate_items = [
        TopStoryCandidatePayload(
            item_id=item.item_id,
            section_id=item.section_id if item.has_content_labels else item.desk or item.vertical,
            title=item.title,
            summary_has_readable_text=any(character.isalnum() for character in item.summary),
            source_id=item.source_id,
            source_name=item.source_name,
            published_at=item.published_at,
            time_source=item.time_source.value if item.time_source is not None else None,
            band=item.band.value,
            truncated=item.truncated,
            rank_score=item.rank_score,
            carried_by=item.carried_by,
            same_story_as=item.same_story_as,
        )
        for item in items
    ]
    cluster_signals = [
        StoryClusterPayload(
            anchor_item_id=cluster.anchor_item_id,
            member_item_ids=list(cluster.member_item_ids),
            faithful_outlets_today=cluster.faithful_outlets_today,
            total_outlets_today=cluster.total_outlets_today,
            earlier_outlets_36h=cluster.earlier_outlets_36h,
            centroid_mean_cosine=cluster.centroid_mean_cosine,
            centroid_min_cosine=cluster.centroid_min_cosine,
            unique_summary_count=cluster.unique_summary_count,
            median_summary_words=cluster.median_summary_words,
        )
        for cluster in story_clusters
        if cluster.faithful_outlets_today >= 1
    ]
    watchlist_entries = [
        WatchlistEntryPayload(
            id=entity.id,
            display_name=entity.display_name,
            terms=list(entity.aliases),
        )
        for entity in watchlist.entities
        if entity.status is not LifecycleStatus.RETIRED
    ]
    policy = TopStoriesPolicyPayload(
        leading_stories=ui.leading_stories,
        leading_per_desk=ui.leading_per_desk,
        leading_min=ui.leading_min,
        lead_cluster_floor=ui.lead_cluster_floor,
        lead_shared_subject_weight=ui.lead_shared_subject_weight,
        lead_max_yesterday=ui.lead_max_yesterday,
        lead_rank_weight=ui.lead_rank_weight,
        lead_multi_outlet_floor=ui.lead_multi_outlet_floor,
        lead_multi_outlet_weight=ui.lead_multi_outlet_weight,
        lead_multi_outlet_cap=ui.lead_multi_outlet_cap,
        lead_cluster_min_summary_words=ui.lead_cluster_min_summary_words,
        freshness_offset_hours=placement.freshness_offset_hours,
        freshness_scale_hours=placement.freshness_scale_hours,
        freshness_decay_at_scale=placement.freshness_decay_at_scale,
    )
    return SelectTopStoriesRequestPayload(
        date=date,
        now=now,
        items=candidate_items,
        story_clusters=cluster_signals,
        watchlist=watchlist_entries,
        desk_names=dict(desk_names),
        policy=policy,
    )


def _post_selection(
    hostname: str,
    port: int,
    body: bytes,
    *,
    timeout_seconds: float,
    max_response_bytes: int,
) -> bytes:
    connection = http.client.HTTPConnection(hostname, port, timeout=timeout_seconds)
    try:
        connection.request(
            "POST",
            SELECT_TOP_STORIES_PATH,
            body=body,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
        with connection.getresponse() as response:
            if response.status != 200:
                raise TopStoriesApiError(f"select-top-stories returned HTTP {response.status}")
            raw = response.read(max_response_bytes + 1)
    except TopStoriesApiError:
        raise
    except (OSError, TimeoutError, http.client.HTTPException) as error:
        raise TopStoriesApiError(
            f"select-top-stories request failed: {type(error).__name__}"
        ) from error
    finally:
        connection.close()
    if len(raw) > max_response_bytes:
        raise TopStoriesApiError("select-top-stories response exceeded max_response_bytes")
    return raw


def select_top_stories(
    *,
    date: str,
    now: str,
    items: Sequence[DigestItem],
    story_clusters: Sequence[StoryClusterSummary],
    watchlist: Watchlist,
    desk_names: Mapping[str, str],
    ui: UiConfig,
    placement: PlacementConfig,
    api: TopStoriesApiConfig,
    config_dir: Path = config.DEFAULT_CONFIG_DIR,
    origin: str | None = None,
) -> TopStoriesSelectionResult:
    """Ask the local Top stories service for the day's leads and verify the answer."""
    try:
        request = build_selection_request(
            date=date,
            now=now,
            items=items,
            story_clusters=story_clusters,
            watchlist=watchlist,
            desk_names=desk_names,
            ui=ui,
            placement=placement,
        )
    except ValidationError as error:
        raise TopStoriesApiError(f"invalid Top stories request payload: {error}") from error

    hostname, port = resolve_assembly_address(config_dir=config_dir, origin=origin)
    raw = _post_selection(
        hostname,
        port,
        request.model_dump_json().encode("utf-8"),
        timeout_seconds=api.request_timeout_seconds,
        max_response_bytes=api.max_response_bytes,
    )
    try:
        result = TopStoriesSelectionResult.model_validate_json(raw)
    except ValidationError as error:
        raise TopStoriesApiError(f"malformed Top stories response: {error}") from error

    if result.date != date:
        raise TopStoriesApiError(
            f"select-top-stories returned date {result.date!r}, expected {date!r}"
        )
    if result.stats.selected_count != len(result.leads):
        raise TopStoriesApiError("select-top-stories stats.selected_count disagrees with leads")

    unfolded = {item.item_id for item in items if item.same_story_as is None}
    seen_ids: set[str] = set()
    for expected_position, lead in enumerate(result.leads, start=1):
        if lead.position != expected_position:
            raise TopStoriesApiError("select-top-stories lead positions are not sequential")
        if lead.item_id in seen_ids:
            raise TopStoriesApiError(f"select-top-stories repeated lead item_id {lead.item_id!r}")
        if lead.item_id not in unfolded:
            raise TopStoriesApiError(
                f"select-top-stories named unknown or folded item_id {lead.item_id!r}"
            )
        seen_ids.add(lead.item_id)
    return result
