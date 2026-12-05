"""Where do tonight's slices of the score range sit, and which slice holds a given score?

A slice is a range of scores with its own sampling chance. The lower band sits on the
fixed score grid. The upper band uses the Assembly floor as its origin, which can be
between grid points. The middle fills the space between them, and each end keeps at
least one thin slice. A band that cannot fit is refused, not moved. Legacy draws used
two fixed-grid thresholds and clamped their outer edges instead.

Multi-slice buckets widen their step if they cannot fund finer slices at
`min_pairs_per_slice`. A band keeps its center on an edge when it can fund two slices.

Nothing here reads a file, a config file or a clock.
"""

from __future__ import annotations

import bisect
from dataclasses import dataclass, field
from fractions import Fraction
from math import ceil

from idhazh.contracts.knobs.content_similarity_judge import DrawConfig, threshold_ticks
from idhazh.contracts.story_similarity_pair_verdict import PairBucket

type _Tick = int | Fraction
type _Cut = tuple[PairBucket, _Tick, _Tick]


class SamplingGeometryError(ValueError):
    """The sampling bands cannot fit between the two required tails."""


@dataclass(frozen=True, slots=True)
class Slice:
    """One range of scores, from `low` up to but not including `high`.

    The top slice includes 1.0, because a shared headline scores exactly 1.0.
    """

    bucket: PairBucket
    low: float
    high: float


@dataclass(frozen=True, slots=True)
class SliceGrid:
    """The slices of -1 to 1 and the realized center of each thin band."""

    slices: tuple[Slice, ...]
    lower_anchor: float
    upper_anchor: float
    _lows: tuple[float, ...] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "_lows", tuple(one.low for one in self.slices))

    def index_of(self, score: float) -> int:
        """Which slice holds this score. A score on an edge belongs to the slice above it.

        A caller clamps a score to -1 to 1 first, so the first and last slices take whatever
        is beyond them rather than refusing it.
        """
        return max(bisect.bisect_right(self._lows, score) - 1, 0)


def _cut_ticks(
    bucket: PairBucket, start_tick: _Tick, end_tick: _Tick, *, step: int
) -> list[_Cut]:
    """Partition `[start_tick, end_tick)` into contiguous slices of width at most `step`."""
    cuts: list[_Cut] = []
    tick = start_tick
    while tick < end_tick:
        top = min(tick + step, end_tick)
        cuts.append((bucket, tick, top))
        tick = top
    return cuts


def _partition_bucket(
    bucket: PairBucket,
    start_tick: int,
    end_tick: _Tick,
    *,
    base_step: int,
    budget: int,
    min_pairs_per_slice: int,
) -> list[_Cut]:
    """Cut `[start_tick, end_tick)` into ticks that `budget` can fund without starving a slice."""
    span_ticks = end_tick - start_tick
    if span_ticks == 0:
        return []
    if budget == 0:
        return [(bucket, start_tick, end_tick)]
    max_slices = max(1, budget // min_pairs_per_slice)
    effective_step = max(base_step, ceil(Fraction(span_ticks, max_slices)))
    return _cut_ticks(bucket, start_tick, end_tick, step=effective_step)


def _straddling_step(
    below_ticks: int, above_ticks: int, *, half_ticks: int, max_slices: int
) -> int:
    """Smallest positive step (preferring divisors of `half_ticks`) fitting `max_slices`."""
    for step in range(1, half_ticks + 1):
        if half_ticks % step != 0:
            continue
        slices = (below_ticks + step - 1) // step + (above_ticks + step - 1) // step
        if slices <= max_slices:
            return step
    return half_ticks


def _partition_straddling_bucket(
    bucket: PairBucket,
    start_tick: _Tick,
    threshold_tick: _Tick,
    end_tick: _Tick,
    *,
    half_ticks: int,
    budget: int,
    min_pairs_per_slice: int,
) -> list[_Cut]:
    """Cut `[start_tick, end_tick)` around `threshold_tick`, keeping the threshold on an edge."""
    if start_tick == end_tick:
        return []
    if budget == 0:
        return [(bucket, start_tick, end_tick)]
    max_slices = max(1, budget // min_pairs_per_slice)
    if max_slices == 1:
        return [(bucket, start_tick, end_tick)]
    step = _straddling_step(
        int(threshold_tick - start_tick),
        int(end_tick - threshold_tick),
        half_ticks=half_ticks,
        max_slices=max_slices,
    )
    return _cut_ticks(bucket, start_tick, threshold_tick, step=step) + _cut_ticks(
        bucket, threshold_tick, end_tick, step=step
    )


def slice_grid(lower: float, upper: float, *, draw: DrawConfig) -> SliceGrid:
    """The historical grid: round both learned thresholds and clamp the outer edges."""
    per_unit = round(1.0 / draw.slice_width)
    half_ticks = round(draw.thin_band_half_width / draw.slice_width)
    lower_tick, upper_tick = threshold_ticks(lower, upper, slice_width=draw.slice_width)
    if lower_tick <= -per_unit:
        raise ValueError(f"the lower threshold {lower} leaves no room below it for a slice")
    if upper_tick >= per_unit:
        raise ValueError(f"the upper threshold {upper} leaves no room above it for a slice")
    return _build_grid(
        lower_tick, upper_tick,
        lower_band_start=max(-per_unit + 1, lower_tick - half_ticks),
        upper_band_end=min(per_unit - 1, upper_tick + half_ticks),
        per_unit=per_unit, half_ticks=half_ticks, draw=draw,
    )


def merge_floor_grid(lower: float, merge_floor: float, *, draw: DrawConfig) -> SliceGrid:
    """Keep the lower grid and center the upper band on the exact prepared floor."""
    if lower >= merge_floor:
        raise SamplingGeometryError(
            f"the Assembly merge floor {merge_floor} is not above the lower threshold {lower}"
        )
    per_unit = round(1.0 / draw.slice_width)
    half_ticks = round(draw.thin_band_half_width / draw.slice_width)
    # Work in exact ticks so touching bands and a tail exactly one slice wide are legal.
    lower_tick, _ = threshold_ticks(lower, merge_floor, slice_width=draw.slice_width)
    upper_tick = Fraction(str(merge_floor)) * per_unit
    lower_band_start = lower_tick - half_ticks
    upper_band_end = upper_tick + half_ticks
    if lower_band_start < -per_unit + 1:
        raise SamplingGeometryError(
            f"the lower threshold {lower} leaves the fully dissimilar tail "
            f"under one slice wide ({draw.slice_width})"
        )
    if upper_band_end > per_unit - 1:
        raise SamplingGeometryError(
            f"the Assembly merge floor {merge_floor} leaves the fully similar tail "
            f"under one slice wide ({draw.slice_width})"
        )
    return _build_grid(
        lower_tick, upper_tick, lower_band_start=lower_band_start, upper_band_end=upper_band_end,
        per_unit=per_unit, half_ticks=half_ticks, draw=draw,
    )


def _build_grid(
    lower_tick: int,
    upper_tick: _Tick,
    *,
    lower_band_start: int,
    upper_band_end: _Tick,
    per_unit: int,
    half_ticks: int,
    draw: DrawConfig,
) -> SliceGrid:
    lower_band_end = lower_tick + half_ticks
    upper_band_start = upper_tick - half_ticks
    if lower_band_end > upper_band_start:
        raise SamplingGeometryError(
            f"the lower anchor {lower_tick / per_unit} and upper center "
            f"{float(upper_tick / per_unit)} are too close: "
            f"the thin bands of half-width {draw.thin_band_half_width} overlap"
        )

    budgets = draw.bucket_budgets()
    cuts: list[_Cut] = [(PairBucket.FULLY_DISSIMILAR, -per_unit, lower_band_start)]
    cuts += _partition_straddling_bucket(
        PairBucket.LOWER_THIN,
        lower_band_start,
        lower_tick,
        lower_band_end,
        half_ticks=half_ticks,
        budget=budgets[PairBucket.LOWER_THIN],
        min_pairs_per_slice=draw.min_pairs_per_slice,
    )
    cuts += _partition_bucket(
        PairBucket.MIDDLE_COARSE,
        lower_band_end,
        upper_band_start,
        base_step=round(draw.coarse_slice_width / draw.slice_width),
        budget=budgets[PairBucket.MIDDLE_COARSE],
        min_pairs_per_slice=draw.min_pairs_per_slice,
    )
    cuts += _partition_straddling_bucket(
        PairBucket.UPPER_THIN,
        upper_band_start,
        upper_tick,
        upper_band_end,
        half_ticks=half_ticks,
        budget=budgets[PairBucket.UPPER_THIN],
        min_pairs_per_slice=draw.min_pairs_per_slice,
    )
    cuts.append((PairBucket.FULLY_SIMILAR, upper_band_end, per_unit))
    return SliceGrid(
        slices=tuple(
            Slice(bucket, float(low / per_unit), float(high / per_unit))
            for bucket, low, high in cuts
        ),
        lower_anchor=lower_tick / per_unit,
        upper_anchor=float(upper_tick / per_unit),
    )
