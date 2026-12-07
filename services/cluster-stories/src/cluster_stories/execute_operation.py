"""Which real operation does one admitted native request execute?"""

import time
from collections.abc import Callable

from text_encoder.own_encoder import EncoderClient

from cluster_stories.cluster_window import cluster_window
from cluster_stories.declare_contracts import (
    ClusterStoriesRequest,
    ClusterStoriesResult,
    DrawStoryPairsRequest,
    DrawStoryPairsResult,
    Recipe,
    RecipeIdentity,
    Settings,
)
from cluster_stories.declare_representation_contracts import RepresentationAccounting
from cluster_stories.draw_story_pairs import draw_story_pairs
from cluster_stories.propose_cluster_state import propose_cluster_state
from cluster_stories.read_sentence_evidence import SpacySentenceReader
from cluster_stories.represent_articles import represent_articles


def execute_operation(
    request: ClusterStoriesRequest | DrawStoryPairsRequest,
    recipe: Recipe,
    identity: RecipeIdentity,
    settings: Settings,
    encoder: EncoderClient,
    *,
    observe_representation: Callable[[RepresentationAccounting], None] | None = None,
) -> ClusterStoriesResult | DrawStoryPairsResult:
    deadline = time.monotonic() + settings.request_timeout_ms / 1000
    represented = represent_articles(
        request,
        recipe,
        settings,
        encoder,
        deadline=deadline,
        sentence_reader=SpacySentenceReader(recipe.sentences, encoder.operation),
    )
    if observe_representation is not None and represented.accounting is not None:
        observe_representation(represented.accounting)
    if isinstance(request, DrawStoryPairsRequest):
        return draw_story_pairs(request, represented, recipe, identity, deadline=deadline)
    groups = cluster_window(request, represented, recipe, deadline=deadline)
    candidate = propose_cluster_state(request, groups, recipe, settings)
    return ClusterStoriesResult(
        recipe=identity, clusters=groups, candidate=candidate, skips=represented.skips
    )
