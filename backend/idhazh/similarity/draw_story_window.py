"""Which canonical scored pairs does the existing bounded nightly draw select?"""

import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from idhazh.contracts.digest_day import DigestEmbeddings, DigestItem
from idhazh.contracts.knobs.content_similarity_judge import DrawConfig
from idhazh.contracts.knobs.placement import SameStoryConfig
from idhazh.contracts.story_similarity_diagnostics import ScorePoolHistogram
from idhazh.similarity import selection
from idhazh.similarity.draw_allocation import FeedbackGap
from idhazh.similarity.group_story_window import EarlierDay, cross_source_pairs
from idhazh.similarity.score_pool_drift import score_pool_histogram
from idhazh.similarity.slices import SliceGrid
from idhazh.similarity.stamps import ScorerStamp


@dataclass(frozen=True, slots=True)
class WindowDraw:
    draw: selection.Draw
    histogram: ScorePoolHistogram | None


def draw_story_window(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    earlier: Sequence[EarlierDay],
    same_story: SameStoryConfig,
    group_identical_titles: bool,
    window_hours: float,
    address_of: Mapping[str, str],
    grid: SliceGrid,
    draw: DrawConfig,
    date: str,
    stamp: ScorerStamp,
    gaps: Sequence[FeedbackGap],
    histogram_bins: int | None,
    histogram_stamp: str,
    full_vectors: Mapping[str, Sequence[float]] | None = None,
    deadline: float | None = None,
) -> WindowDraw:
    pool = selection.one_pair_a_key(
        cross_source_pairs(
            items,
            embeddings,
            same_story=same_story,
            group_identical_titles=group_identical_titles,
            window_hours=window_hours,
            earlier=earlier,
            full_vectors=full_vectors,
            deadline=deadline,
        ),
        address_of=address_of,
        own={item.item_id for item in items},
    )
    histogram = (
        score_pool_histogram(
            (max(-1.0, min(1.0, pair.score)) for pair in pool),
            bins=histogram_bins,
            stamp=histogram_stamp,
        )
        if histogram_bins is not None
        else None
    )
    result = WindowDraw(
        draw=selection.select(pool, grid=grid, draw=draw, date=date, stamp=stamp, gaps=gaps),
        histogram=histogram,
    )
    if deadline is not None and time.monotonic() >= deadline:
        raise TimeoutError("Story draw exceeded its configured deadline")
    return result
