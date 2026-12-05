"""How many pairs does each slice give, for a budget and what each slice held?

Unit tier: exact arithmetic over named pools. Every expected number below is worked by
hand from the committed settings (150 pairs split proportionally across all five buckets
at weights 5, 20, 10, 60 and 5), so a changed rule shows as a changed number a person can
follow.
"""

from __future__ import annotations

import pytest
from support.paths import CONFIG_DIR

from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.contracts.knobs.content_similarity_judge import DrawBucketWeights
from idhazh.contracts.story_similarity_draw_sampling import DrawSlice
from idhazh.contracts.story_similarity_pair_verdict import PairBucket
from idhazh.similarity.draw_allocation import allocate, per_slice_cap, share_out, steer_allocation
from idhazh.similarity.slices import Slice, merge_floor_grid, slice_grid

DRAW = judge_settings.load(CONFIG_DIR).draw

#: The 23 slices at the committed starts: the end below 0.64, six straddling 0.02 slices
#: around 0.70, three coarse slices across the middle, twelve straddling 0.01 slices around
#: 0.93, and the end above 0.99.
GRID = slice_grid(0.70, 0.93, draw=DRAW)
SLICES = GRID.slices

PLENTY = 10_000


def pools_of(
    *,
    slices: tuple[Slice, ...] = SLICES,
    dissimilar: int = PLENTY,
    lower: int = PLENTY,
    middle: int = PLENTY,
    upper: int = PLENTY,
    similar: int = PLENTY,
) -> list[int]:
    """Every slice of a bucket holding the same number of pairs."""
    held = {
        PairBucket.FULLY_DISSIMILAR: dissimilar,
        PairBucket.LOWER_THIN: lower,
        PairBucket.MIDDLE_COARSE: middle,
        PairBucket.UPPER_THIN: upper,
        PairBucket.FULLY_SIMILAR: similar,
    }
    return [held[one.bucket] for one in slices]


def takes_by_bucket(
    takes: tuple[int, ...], *, slices: tuple[Slice, ...] = SLICES
) -> dict[str, int]:
    totals: dict[str, int] = {}
    for one, count in zip(slices, takes, strict=True):
        totals[one.bucket.value] = totals.get(one.bucket.value, 0) + count
    return totals


def test_a_night_with_pairs_everywhere_spends_the_budget_by_the_weights() -> None:
    """150 pairs split by unified weights 5, 20, 10, 60 and 5 give 8, 30, 15, 90 and 7."""
    takes = allocate(GRID, pools_of(), draw=DRAW)

    assert takes_by_bucket(takes) == {
        "fully_dissimilar": 8,
        "lower_thin": 30,
        "middle_coarse": 15,
        "upper_thin": 90,
        "fully_similar": 7,
    }
    assert takes == (
        8,
        3, 5, 7, 7, 5, 3,
        5, 5, 5,
        8, 8, 8, 8, 8, 8, 7, 7, 7, 7, 7, 7,
        7,
    )
    assert sum(takes) == DRAW.pair_budget


def test_a_slice_that_holds_less_than_its_share_takes_all_and_the_others_split_the_rest() -> None:
    """Lower thin: a budget of 62 over slices holding 3, then plenty, is 3, 12, 12, 12, 12, 11."""
    assert share_out(62, [3, 100, 100, 100, 100, 100]) == [3, 12, 12, 12, 12, 11]


def test_the_taper_uses_actual_width_and_the_span_on_each_side_of_the_anchor() -> None:
    draw = DRAW.model_copy(update={"min_pairs_per_slice": 5})
    # The historical grid clips this shifted band at -0.99, leaving one shorter
    # slice and a span of 0.03 below the realized anchor, versus 0.06 above it.
    grid = slice_grid(-0.955, 0.93, draw=draw)
    takes = allocate(grid, pools_of(slices=grid.slices), draw=draw)

    assert [
        (one.low, one.high, count)
        for one, count in zip(grid.slices, takes, strict=True)
        if one.bucket is PairBucket.LOWER_THIN
    ] == [
        (-0.99, -0.97, 5), (-0.97, -0.96, 5),
        (-0.96, -0.94, 9), (-0.94, -0.92, 7), (-0.92, -0.90, 4),
    ]


def test_equal_remainders_on_a_shifted_grid_go_to_the_lower_score() -> None:
    draw = DRAW.model_copy(update={
        "pair_budget": 155, "slice_width": 1 / 30,
        "thin_band_half_width": 0.1, "coarse_slice_width": 0.1,
    })
    grid = merge_floor_grid(0.655, 0.855, draw=draw)
    takes = allocate(grid, pools_of(slices=grid.slices), draw=draw)

    # One more lower draw than at 150. The outer slices tie for it, even when
    # their edges are repeating fractions that round differently as floats.
    assert takes[1:7] == (4, 5, 7, 7, 5, 3)


def test_feedback_uses_the_nearest_overlapping_slice_and_only_unreserved_sibling_slots() -> None:
    pools = pools_of()
    baseline = allocate(GRID, pools, draw=DRAW)
    tied = DrawSlice(bucket=PairBucket.LOWER_THIN, low=0.69, high=0.71)
    touches_only = DrawSlice(bucket=PairBucket.MIDDLE_COARSE, low=0.70, high=0.76)
    full_tail = DrawSlice(bucket=PairBucket.FULLY_SIMILAR, low=0.99, high=1.0)
    steered, reasons = steer_allocation(
        GRID, pools, baseline, draw=DRAW, gaps=[(tied, 0.70), (touches_only, 0.70), (full_tail, 0.93)],
    )
    assert reasons == ("applied", "no_eligible_target", "no_movable_slots")
    assert steered[1:7] == (2, 5, 8, 7, 5, 3)
    assert takes_by_bucket(steered) == takes_by_bucket(baseline)

    edge = DrawSlice(bucket=PairBucket.LOWER_THIN, low=0.64, high=0.66)
    adjusted, _ = steer_allocation(GRID, pools, baseline, draw=DRAW, gaps=[(edge, 0.70)])
    assert adjusted[1:7] == (8, 2, 7, 7, 5, 1), "the farthest populated slice keeps its reserve"

    pools[3] = 3
    sparse = allocate(GRID, pools, draw=DRAW)
    adjusted, reasons = steer_allocation(GRID, pools, sparse, draw=DRAW, gaps=[(tied, 0.70)])
    assert (adjusted, reasons) == (sparse, ("no_movable_slots",))


def test_upper_feedback_keeps_the_taper_reserve_even_with_sparse_slices() -> None:
    draw = DRAW.model_copy(update={"upper_slice_edge_ratio": 0.25})
    grid = merge_floor_grid(0.70, 0.855, draw=draw)
    upper = [index for index, one in enumerate(grid.slices) if one.bucket is PairBucket.UPPER_THIN]
    pools = pools_of(slices=grid.slices)
    pools[upper[1]] = 0
    pools[upper[-2]] = 2
    baseline = allocate(grid, pools, draw=draw)
    edge = DrawSlice(bucket=PairBucket.UPPER_THIN, low=0.795, high=0.805)

    adjusted, reasons = steer_allocation(grid, pools, baseline, draw=draw, gaps=[(edge, 0.855)])

    assert reasons == ("applied",)
    assert adjusted[upper[0]] == 12, "the target stops at the upper per-slice cap"
    assert baseline[upper[-1]] > 3 and adjusted[upper[-1]] == 3
    assert adjusted[upper[1]] == 0 and adjusted[upper[-2]] == 2
    totals = takes_by_bucket(adjusted, slices=grid.slices)
    assert totals == takes_by_bucket(baseline, slices=grid.slices)
    assert totals["upper_thin"] == 90


def test_the_taper_reserves_a_draw_even_where_the_edge_weight_would_round_to_zero() -> None:
    draw = DRAW.model_copy(
        update={"pair_budget": 30, "min_pairs_per_slice": 1, "lower_slice_edge_ratio": 0.1}
    )
    grid = slice_grid(0.70, 0.93, draw=draw)

    assert allocate(grid, pools_of(slices=grid.slices), draw=draw)[1:7] == (1, 1, 1, 1, 1, 1)


def test_a_coarsened_upper_taper_reserves_only_what_its_budget_can_afford() -> None:
    draw = DRAW.model_copy(update={"pair_budget": 1, "upper_slice_edge_ratio": 0.25})
    grid = merge_floor_grid(0.70, 0.855, draw=draw)
    takes = allocate(grid, pools_of(slices=grid.slices), draw=draw)

    assert sum(takes) == 1
    assert [
        take for one, take in zip(grid.slices, takes, strict=True)
        if one.bucket is PairBucket.UPPER_THIN
    ] == [1]


@pytest.mark.parametrize(
    ("lower_pools", "expected"),
    [
        ((PLENTY, 0, 2, PLENTY, PLENTY, PLENTY), (7, 0, 2, 8, 8, 5)),
        ((PLENTY, 0, 2, 0, PLENTY, 0), (8, 0, 2, 0, 8, 0)),
    ],
    ids=["reapportions-capped-shares", "leaves-unfillable-budget-unused"],
)
def test_only_lower_slices_with_room_can_take_capped_lower_draws(
    lower_pools: tuple[int, ...], expected: tuple[int, ...],
) -> None:
    pools = pools_of()
    pools[1:7] = lower_pools
    legacy = DRAW.model_copy(update={"lower_slice_edge_ratio": None})

    takes = allocate(GRID, pools, draw=DRAW)
    unweighted = allocate(GRID, pools, draw=legacy)

    assert takes[1:7] == expected
    assert takes[:1] + takes[7:] == unweighted[:1] + unweighted[7:]


def test_sparse_buckets_and_short_ends_do_not_pad_other_buckets() -> None:
    """Unspent pairs stay unspent so sparse nights draw fewer than pair_budget pairs."""
    sparse = allocate(GRID, pools_of(middle=2, upper=1, similar=2), draw=DRAW)

    assert takes_by_bucket(sparse) == {
        "fully_dissimilar": 8,
        "lower_thin": 30,
        "middle_coarse": 6,
        "upper_thin": 12,
        "fully_similar": 2,
    }
    assert sum(sparse) == 58 < DRAW.pair_budget

    empty_ends = allocate(GRID, pools_of(dissimilar=0, similar=0), draw=DRAW)

    assert takes_by_bucket(empty_ends) == {
        "fully_dissimilar": 0,
        "lower_thin": 30,
        "middle_coarse": 15,
        "upper_thin": 90,
        "fully_similar": 0,
    }
    assert sum(empty_ends) == 135 < DRAW.pair_budget


def test_slice_overflow_factor_scales_per_slice_cap_without_exceeding_bucket_ceiling() -> None:
    """Sibling slices absorb at most per_slice_cap and never push a bucket past its ceiling."""
    strict = DRAW.model_copy(update={"slice_overflow_factor": 1.0})
    pools = pools_of()
    pools[1] = 2  # first lower_thin slice is sparse
    strict_takes = allocate(GRID, pools, draw=strict)
    assert strict_takes[1:7] == (2, 5, 5, 5, 5, 5)
    assert sum(strict_takes[1:7]) == 27 < 30

    # Committed slice_overflow_factor=1.5 allows siblings to absorb up to ceil((B/k) * 1.5).
    assert per_slice_cap(90, 12, overflow_factor=1.5) == 12
    assert per_slice_cap(30, 6, overflow_factor=1.5) == 8

    one_upper = pools_of(upper=0)
    one_upper[10] = 100
    assert allocate(GRID, one_upper, draw=DRAW)[10:22] == (12, *([0] * 11))

    eight_upper = pools_of(upper=0)
    for index in range(10, 18):
        eight_upper[index] = 100
    eight_takes = allocate(GRID, eight_upper, draw=DRAW)[10:22]
    assert eight_takes == (12, 12, 11, 11, 11, 11, 11, 11, 0, 0, 0, 0)
    assert sum(eight_takes) == 90

    # Scaling pair_budget scales per_slice_cap linearly with bucket budget.
    doubled = DRAW.model_copy(update={"pair_budget": 300})
    assert per_slice_cap(
        doubled.bucket_budgets()[PairBucket.UPPER_THIN], 12, overflow_factor=1.5
    ) == 23
    base_200 = DRAW.model_copy(update={"pair_budget": 200})
    double_400 = DRAW.model_copy(update={"pair_budget": 400})
    assert per_slice_cap(
        double_400.bucket_budgets()[PairBucket.UPPER_THIN], 12, overflow_factor=1.5
    ) == 2 * per_slice_cap(
        base_200.bucket_budgets()[PairBucket.UPPER_THIN], 12, overflow_factor=1.5
    )


@pytest.mark.parametrize("pair_budget", [1, 7, 20, 60, 80, 150, 300])
def test_sweeping_pair_budget_auto_scales_slices_and_respects_all_caps(pair_budget: int) -> None:
    """Any pair_budget >= 1 produces a drawable grid that respects bucket and slice caps."""
    scaled = DRAW.model_copy(update={"pair_budget": pair_budget})
    grid = slice_grid(0.70, 0.93, draw=scaled)
    budgets = scaled.bucket_budgets()
    counts_by_bucket = {
        bucket: sum(1 for one in grid.slices if one.bucket is bucket) for bucket in PairBucket
    }

    for pools in (
        pools_of(slices=grid.slices),
        pools_of(slices=grid.slices, lower=2, middle=1, upper=3, similar=1, dissimilar=2),
        [index % 3 * 5 for index in range(len(grid.slices))],
    ):
        takes = allocate(grid, pools, draw=scaled)
        bucket_totals = takes_by_bucket(takes, slices=grid.slices)

        assert sum(takes) <= pair_budget
        for bucket in PairBucket:
            assert bucket_totals.get(bucket.value, 0) <= budgets[bucket]
        for one, pool, take in zip(grid.slices, pools, takes, strict=True):
            budget = budgets[one.bucket]
            cap = per_slice_cap(
                budget, counts_by_bucket[one.bucket], overflow_factor=scaled.slice_overflow_factor
            )
            assert 0 <= take <= min(pool, cap)
            if budget == 0 or pool == 0:
                assert take == 0
            else:
                assert take >= 1

    full_takes = allocate(grid, pools_of(slices=grid.slices), draw=scaled)
    assert sum(full_takes) == pair_budget


@pytest.mark.parametrize(
    "pools",
    [
        pools_of(),
        pools_of(lower=1, middle=1, upper=1),
        pools_of(lower=7, middle=3, upper=40, similar=5, dissimilar=2),
        [PLENTY, 0, 0, 0, 0, 0, 0, 2, 0, 9, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 1],
    ],
    ids=["plenty", "one each", "uneven", "mostly empty"],
)
def test_every_slice_that_holds_a_pair_gives_one_and_none_gives_more_than_it_holds(
    pools: list[int],
) -> None:
    takes = allocate(GRID, pools, draw=DRAW)

    assert all(1 <= count <= pool for count, pool in zip(takes, pools, strict=True) if pool)
    assert all(count == 0 for count, pool in zip(takes, pools, strict=True) if not pool)
    assert sum(takes) <= DRAW.pair_budget


def test_a_changed_weight_changes_the_allocation() -> None:
    """Equal weights across all five buckets split 152 as 31, 31, 30, 30 and 30 in score order."""
    equal = DRAW.model_copy(
        update={
            "pair_budget": 152,
            "bucket_weights": DrawBucketWeights(
                fully_dissimilar=1,
                lower_thin=1,
                middle_coarse=1,
                upper_thin=1,
                fully_similar=1,
            ),
        }
    )

    totals = takes_by_bucket(allocate(GRID, pools_of(), draw=equal))

    assert [totals[bucket.value] for bucket in PairBucket] == [31, 31, 30, 30, 30]


def test_a_budget_that_cannot_give_every_held_slice_a_pair_is_refused_by_name() -> None:
    """An uncoarsened slice list is refused; slice_grid coarsens the same budget cleanly."""
    small = DRAW.model_copy(update={"pair_budget": 14})

    with pytest.raises(ValueError, match="raise pair_budget"):
        allocate(GRID, pools_of(), draw=small)

    coarsened = slice_grid(0.70, 0.93, draw=small)
    assert sum(allocate(coarsened, pools_of(slices=coarsened.slices), draw=small)) == 14


def test_the_allocation_is_a_function_of_its_inputs() -> None:
    """The same pools and the same settings give the same takes, which is what a re-run needs."""
    pools = [4000, 3, 9, 1, 22, 40, 0, 12, 6, 2, 31, 7, 5, 8, 19, 40, 11, 6, 4, 9, 2, 15, 11]

    assert allocate(GRID, pools, draw=DRAW) == allocate(GRID, pools, draw=DRAW)


def test_a_pool_for_every_slice_is_required() -> None:
    with pytest.raises(ValueError, match="one pool"):
        allocate(GRID, [1, 2, 3], draw=DRAW)
