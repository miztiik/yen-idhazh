"""How does the API expose the existing nightly draw without returning its pool?"""

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.story_similarity_draw_sampling import (
    ContentSimilarityDrawSampling,
    DrawSlice,
)
from idhazh.similarity.draw_story_window import draw_story_window
from idhazh.similarity.slices import merge_floor_grid
from idhazh.similarity.stamps import ScorerStamp

from cluster_stories.cluster_window import split_window
from cluster_stories.declare_contracts import (
    DrawStoryPairsRequest,
    DrawStoryPairsResult,
    Pair,
    Recipe,
    RecipeIdentity,
)
from cluster_stories.represent_articles import RepresentedWindow


def draw_story_pairs(
    request: DrawStoryPairsRequest,
    represented: RepresentedWindow,
    recipe: Recipe,
    identity: RecipeIdentity,
    *,
    deadline: float | None = None,
) -> DrawStoryPairsResult:
    today, earlier = split_window(request, represented)
    grid = merge_floor_grid(request.lower_threshold, recipe.policy.floor_min, draw=recipe.draw)
    sampling = ContentSimilarityDrawSampling(
        version=ContentSimilarityDrawSampling.schema_version(),
        date=request.date.isoformat(),
        run_id=request.run_id,
        attempt=request.attempt,
        merge_floor=recipe.policy.floor_min,
        lower_threshold=max(request.lower_threshold, grid.lower_anchor),
        lower_anchor=grid.lower_anchor,
        half_width=recipe.draw.thin_band_half_width,
        pair_budget=recipe.draw.pair_budget,
        slices=tuple(
            DrawSlice(bucket=one.bucket, low=one.low, high=one.high) for one in grid.slices
        ),
    )
    drawn = draw_story_window(
        today,
        None,
        earlier=earlier,
        same_story=recipe.policy,
        group_identical_titles=recipe.group_identical_titles,
        window_hours=recipe.window_hours,
        address_of={
            one.article.item_id: derive_url_key(one.article.source_url)
            for one in represented.articles
        },
        grid=grid,
        draw=recipe.draw,
        date=request.date.isoformat(),
        stamp=ScorerStamp(
            scorer_model=identity.encoder.model_id, cosine_weight=recipe.policy.cosine_weight
        ),
        gaps=tuple((one.interval, one.reference) for one in request.gaps),
        histogram_bins=recipe.histogram_bins,
        histogram_stamp=identity.recipe_sha256,
        full_vectors=represented.full_vectors,
        deadline=deadline,
    )
    assert drawn.histogram is not None
    return DrawStoryPairsResult(
        recipe=identity,
        histogram=drawn.histogram,
        sampling=sampling,
        feedback_outcomes=drawn.draw.feedback_outcomes,
        skips=represented.skips,
        pairs=tuple(
            Pair(
                left=one.pair.left,
                right=one.pair.right,
                cosine=one.pair.cosine,
                headline=one.pair.headline,
                score=one.pair.score,
                bucket=one.slice.bucket,
                slice_low=one.slice.low,
                slice_high=one.slice.high,
                slice_pairs_available=one.slice_pairs_available,
                slice_pairs_judged=one.slice_pairs_judged,
                slice_rank=one.slice_rank,
                deal_index=one.deal_index,
            )
            for one in drawn.draw.taken
        ),
    )
