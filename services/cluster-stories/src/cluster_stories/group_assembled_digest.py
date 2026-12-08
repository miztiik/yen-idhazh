"""How does a digest job apply exactly one owned cluster response to its candidate?"""

import time
from collections.abc import Sequence
from datetime import date, datetime
from pathlib import Path

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.digest_day import DigestItem
from idhazh.contracts.story_cluster_identity import ResolveClusterIdsRequest
from idhazh.similarity.assemble_story_clusters import (
    AssemblyStoryBase,
    ClusteredStories,
    admitted_report_keys,
)
from idhazh.similarity.group_story_window import EarlierDay, StoryClusterSummary
from pydantic import ValidationError
from text_encoder.load_preset import load_settings as load_encoder_settings

from cluster_stories.declare_contracts import (
    Article,
    ArticleWindow,
    ClusterStoriesRequest,
    ClusterStoriesResult,
    Placement,
)
from cluster_stories.load_settings import (
    identify_recipe,
    load_recipe,
    load_settings,
    resolve_config,
)
from cluster_stories.own_services import ClusterClient, ClusterOwnershipError, own_services
from cluster_stories.represent_articles import article_skip


def article_window(
    day: date, cutoff: datetime, items: Sequence[DigestItem], earlier: Sequence[EarlierDay],
) -> ArticleWindow:
    """The digest retains every placement; the API sees only the newest copy of each ID."""
    articles: dict[str, Placement] = {}
    blocks = [(day, items), *((date.fromisoformat(i.date), i.items) for i in earlier)]
    for held_day, block in blocks:
        for item in block:
            if item.item_id not in articles:
                article = Article.model_validate_json(
                    item.model_dump_json(
                        include=set(Article.model_fields),
                        exclude={"carried_by"} if item.carried_by is None else None,
                    )
                )
                # Item IDs and the vertical in this route describe the placement;
                # desk labels can change without changing its address.
                articles[item.item_id] = Placement(day=held_day, article=article)
    return ArticleWindow(date=day, cutoff=cutoff, articles=tuple(articles.values()))


class DigestClusterService:
    """Load the job's immutable recipe; start children only when grouping is needed."""

    def __init__(self, root: Path, settings: Path, assets: Path) -> None:
        self.root, self.settings_file, self.assets = root, settings, assets
        self.settings = load_settings(settings)
        self.recipe = load_recipe(root, self.settings)
        self.expected = identify_recipe(root, self.recipe)
        self.encoder_settings = load_encoder_settings(
            resolve_config(root, self.settings.encoder_settings_file)
        )

    @property
    def window_hours(self) -> float:
        return self.recipe.window_hours

    @property
    def floor(self) -> float:
        return self.recipe.policy.floor_min

    @property
    def recipe_sha256(self) -> str:
        return self.expected.recipe_sha256

    @property
    def max_lifecycle_entries(self) -> int:
        return self.settings.max_lifecycle_entries

    def _query(
        self, client: ClusterClient, request: ClusterStoriesRequest, deadline: float | None,
    ) -> ClusterStoriesResult:
        timeout_ms = float(self.settings.request_timeout_ms)
        if deadline is not None:
            timeout_ms = min(timeout_ms, (deadline - time.monotonic()) * 1000)
        if timeout_ms <= 0:
            raise TimeoutError("No publication time remains for the cluster request")
        return client.cluster(request, timeout_ms=timeout_ms)

    def _exchange(
        self, request: ClusterStoriesRequest, deadline: float | None,
    ) -> ClusterStoriesResult:
        with own_services(self.root, self.settings_file, self.assets, deadline=deadline) as client:
            return self._query(client, request, deadline)

    def cluster(
        self,
        base: AssemblyStoryBase,
        source_delivery: str,
        items: Sequence[DigestItem],
        earlier: Sequence[EarlierDay],
        completed_ids: frozenset[str],
        *,
        deadline: float | None,
    ) -> ClusteredStories:
        try:
            window = article_window(base.date, base.cutoff, items, earlier)
            admissible = admitted_report_keys(base, items, completed_ids=completed_ids)
            fresh = {
                derive_url_key(one.article.source_url)
                for one in window.articles
                if one.day == base.date
                and one.article.item_id in completed_ids
                and article_skip(one.article, base.cutoff, self.recipe, self.settings) is None
            } & admissible
            request = ClusterStoriesRequest(
                date=window.date,
                cutoff=window.cutoff,
                articles=window.articles,
                uuid=ResolveClusterIdsRequest(
                    accepted_base=base.revision,
                    source_delivery=source_delivery,
                    cutoff=base.cutoff,
                    admitted_fresh_keys=tuple(sorted(fresh)),
                    accepted=base.active,
                ),
            )
            if deadline is not None:
                deadline -= (
                    self.settings.host.shutdown_timeout_ms
                    + self.settings.force_shutdown_timeout_ms
                    + self.encoder_settings.host.shutdown_timeout_ms
                    + self.encoder_settings.force_shutdown_timeout_ms
                ) / 1000
                if deadline <= time.monotonic():
                    raise TimeoutError("No publication time remains to start cluster services")
            result = self._exchange(request, deadline)
        except ValidationError:
            raise ClusterOwnershipError("Assembly received invalid cluster evidence") from None

        groups = tuple(
            StoryClusterSummary(
                anchor_item_id=group.anchor_item_id,
                member_item_ids=group.member_item_ids,
                full_member_item_ids=group.full_member_item_ids,
                faithful_outlets_today=group.faithful_outlets_today,
                total_outlets_today=group.total_outlets_today,
                earlier_outlets_36h=group.earlier_outlets_36h,
                centroid_mean_cosine=group.centroid_mean_cosine,
                centroid_min_cosine=group.centroid_min_cosine,
                unique_summary_count=group.unique_summary_count,
                median_summary_words=group.median_summary_words,
            )
            for group in result.clusters
        )
        assessed = {item for group in groups for item in group.member_item_ids}
        skipped = {skip.item_id for skip in result.skips if skip.role == "full"}
        today = {item.item_id for item in items}
        if assessed & skipped or today != assessed | (skipped & today):
            raise ClusterOwnershipError("Cluster result lost or duplicated article assessments")
        return ClusteredStories(groups=groups, candidate=result.candidate)
