"""How many pairs does each slice give tonight's budget?

Exact arithmetic over the slice grid and how many pairs each slice held. Nothing here sees
a pair or a file, so the same grid, pools and settings always give the same takes.

**Every bucket has a strict planned ceiling.** `draw.bucket_budgets()` splits `pair_budget`
across all five buckets by largest remainder. A bucket that holds fewer pairs than its
ceiling leaves the unspent pairs unused rather than padding other buckets, so sparse nights
cleanly draw fewer than `pair_budget` pairs.

**Inside a bucket, slices share the ceiling up to a relative per-slice cap.** Before sharing
a bucket's ceiling `B` across its `k` slices, each slice pool is capped at
`ceil((B / k) * slice_overflow_factor)`. Slices share evenly except when a configured taper
gives more of a thin band's ceiling to slices near its center. A tapered upper band first
reserves up to `min_pairs_per_slice` draws per populated slice; feedback cannot donate these.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from fractions import Fraction

from idhazh.contracts.knobs.content_similarity_judge import DrawConfig
from idhazh.contracts.story_similarity_draw_sampling import DrawSlice
from idhazh.contracts.story_similarity_pair_verdict import PairBucket
from idhazh.similarity.slices import Slice, SliceGrid

type FeedbackGap = tuple[DrawSlice, float]


def per_slice_cap(budget: int, slice_count: int, *, overflow_factor: float) -> int:
    """Maximum pairs one slice may take in a bucket of `slice_count` slices and ceiling `budget`."""
    if budget <= 0 or slice_count <= 0:
        return 0
    return math.ceil(Fraction(budget, slice_count) * Fraction(str(overflow_factor)))


def allocate(grid: SliceGrid, pools: Sequence[int], *, draw: DrawConfig) -> tuple[int, ...]:
    """How many pairs to take from each slice, one number per slice in score order.

    `pools` is how many pairs each slice held tonight. An unfunded bucket (`budget == 0`)
    takes zero pairs. A funded bucket refuses a slice list whose non-empty slices exceed its
    ceiling, because a slice that quietly took zero would be filed under no chance; grids
    built by `slice_grid(..., draw=draw)` auto-coarsen so that refusal cannot occur.
    """
    slices = grid.slices
    if len(slices) != len(pools):
        raise ValueError("one pool is needed for each slice")
    members = {
        bucket: [index for index, one in enumerate(slices) if one.bucket is bucket]
        for bucket in PairBucket
    }
    budgets = draw.bucket_budgets()
    tapers = {
        bucket: (anchor, edge_ratio)
        for bucket, anchor, edge_ratio in (
            (PairBucket.LOWER_THIN, grid.lower_anchor, draw.lower_slice_edge_ratio),
            (PairBucket.UPPER_THIN, grid.upper_anchor, draw.upper_slice_edge_ratio),
        )
        if edge_ratio is not None
    }
    takes = [0] * len(slices)

    for bucket in PairBucket:
        indices = members[bucket]
        if not indices:
            continue
        budget = budgets[bucket]
        if budget == 0:
            continue
        bucket_pools = [pools[index] for index in indices]
        holding = sum(1 for pool in bucket_pools if pool)
        if budget < holding:
            raise ValueError(
                f"pair_budget {draw.pair_budget} leaves {budget} pairs for the "
                f"{bucket.value} slices, and {holding} of them hold a pair tonight; raise "
                "pair_budget"
            )
        cap = per_slice_cap(budget, len(indices), overflow_factor=draw.slice_overflow_factor)
        effective_pools = [min(pool, cap) for pool in bucket_pools]
        if taper := tapers.get(bucket):
            anchor, edge_ratio = taper
            weights = _linear_slice_weights(
                [slices[index] for index in indices],
                anchor=anchor, slice_width=draw.slice_width, edge_ratio=edge_ratio,
            )
            reserve = _slice_reserve(budget, holding, bucket=bucket, draw=draw)
            bucket_takes = _share_weighted(budget, effective_pools, weights, reserve=reserve)
        else:
            bucket_takes = share_out(budget, effective_pools)
        for index, count in zip(indices, bucket_takes, strict=True):
            takes[index] = count
    return tuple(takes)


def steer_allocation(
    grid: SliceGrid, pools: Sequence[int], takes: tuple[int, ...], *,
    draw: DrawConfig, gaps: Sequence[FeedbackGap],
) -> tuple[tuple[int, ...], tuple[str, ...]]:
    """Spend existing draws on legal gap slices without moving a bucket's budget."""
    budgets = draw.bucket_budgets()
    indices = {
        bucket: [index for index, one in enumerate(grid.slices) if one.bucket is bucket]
        for bucket in PairBucket
    }

    def distance(index: int, reference: float) -> Fraction:
        one = grid.slices[index]
        midpoint = (Fraction(str(one.low)) + Fraction(str(one.high))) / 2
        return abs(midpoint - Fraction(str(reference)))

    def target_for(gap: DrawSlice, reference: float) -> int | None:
        candidates = [
            index for index in indices[gap.bucket]
            if budgets[gap.bucket] and pools[index]
            and max(gap.low, grid.slices[index].low) < min(gap.high, grid.slices[index].high)
        ]
        return min(candidates, key=lambda index: (distance(index, reference), index), default=None)

    targets = [target_for(gap, reference) for gap, reference in gaps]
    reserved_targets = set(targets)
    adjusted = list(takes)
    outcomes = []
    for (gap, reference), target in zip(gaps, targets, strict=True):
        if target is None:
            outcomes.append("no_eligible_target")
            continue
        siblings = indices[gap.bucket]
        cap = per_slice_cap(
            budgets[gap.bucket], len(siblings), overflow_factor=draw.slice_overflow_factor,
        )
        reserve = _slice_reserve(
            budgets[gap.bucket], sum(1 for index in siblings if pools[index]),
            bucket=gap.bucket, draw=draw,
        )
        room = min(pools[target], cap) - adjusted[target]
        # A slice whose effective pool is smaller than the reserve has nothing to spare.
        donors = sorted(
            (
                index for index in siblings
                if index not in reserved_targets and adjusted[index] > reserve
            ),
            key=lambda index: (-distance(index, reference), index),
        )
        moved = 0
        for donor in donors:
            if moved == room:
                break
            transfer = min(room - moved, adjusted[donor] - reserve)
            adjusted[donor] -= transfer
            moved += transfer
        adjusted[target] += moved
        outcomes.append("applied" if moved else "no_movable_slots")
    return tuple(adjusted), tuple(outcomes)


def _slice_reserve(budget: int, holding: int, *, bucket: PairBucket, draw: DrawConfig) -> int:
    """Only a tapered upper band protects more than one draw per populated slice."""
    if bucket is PairBucket.UPPER_THIN and draw.upper_slice_edge_ratio is not None:
        return min(draw.min_pairs_per_slice, max(1, budget // max(1, holding)))
    return 1


def _linear_slice_weights(
    slices: Sequence[Slice], *, anchor: float, slice_width: float, edge_ratio: float,
) -> list[Fraction]:
    """Weight each width by the linear taper at its midpoint on that side of the anchor."""
    # Recover ticks relative to the band's anchor, which may be off the fixed grid.
    # This keeps mirror slices tied even when their edges are repeating fractions.
    per_unit = round(1.0 / slice_width)
    edges = [
        (round((one.low - anchor) * per_unit), round((one.high - anchor) * per_unit))
        for one in slices
    ]
    below_span, above_span = -edges[0][0], edges[-1][1]
    fade = 1 - Fraction(str(edge_ratio))
    weights = []
    for low, high in edges:
        twice_offset = low + high
        span = below_span if twice_offset < 0 else above_span
        distance = Fraction(abs(twice_offset), 2 * span)
        weights.append((high - low) * (1 - fade * distance))
    return weights


def _share_weighted(
    budget: int, pools: Sequence[int], weights: Sequence[Fraction], *, reserve: int,
) -> list[int]:
    """Set aside draws up to the reserve, then split by largest remainder within capacity."""
    takes = [min(pool, reserve) for pool in pools]
    remaining = min(budget, sum(pools)) - sum(takes)
    while remaining:
        open_slices = [index for index, pool in enumerate(pools) if takes[index] < pool]
        weight_sum = sum(weights[index] for index in open_slices)
        quotas = {index: remaining * weights[index] / weight_sum for index in open_slices}
        shares = {index: math.floor(quota) for index, quota in quotas.items()}
        by_remainder = sorted(open_slices, key=lambda index: (shares[index] - quotas[index], index))
        for index in by_remainder[:remaining - sum(shares.values())]:
            shares[index] += 1

        remaining = 0
        for index, share in shares.items():
            taken = min(share, pools[index] - takes[index])
            takes[index] += taken
            remaining += share - taken
    return takes


def share_out(budget: int, pools: Sequence[int]) -> list[int]:
    """Split `budget` over slices as evenly as the pools allow.

    Every slice gets the same number, no slice more than it holds, and a slice that cannot
    take its share leaves the rest to the others. When the budget does not divide, the slices
    that still have room take one more each, lowest score first. Whatever no slice can hold
    is left unspent, and the caller decides where it goes.
    """
    level = 0
    biggest = max(pools, default=0)
    while level < biggest and sum(min(pool, level + 1) for pool in pools) <= budget:
        level += 1
    takes = [min(pool, level) for pool in pools]
    spare = budget - sum(takes)
    for index, pool in enumerate(pools):
        if not spare:
            break
        if pool > level:
            takes[index] += 1
            spare -= 1
    return takes
