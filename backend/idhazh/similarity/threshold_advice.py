"""Which score bounds do the Judge's answers support, including on a later digest?"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal
from typing import Literal

from idhazh.contracts.knobs.content_similarity_judge import (
    GRID_NOISE,
    ContentSimilarityJudgeConfig,
)
from idhazh.contracts.story_similarity_pair_verdict import (
    SameStoryVerdict,
    StorySimilarityPairVerdict,
)
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.similarity.slices import SamplingGeometryError, merge_floor_grid
from idhazh.similarity.threshold_curve import fit_pulled_curve, pull_centre, steepness_by_night
from idhazh.similarity.threshold_evidence import (
    MeaningStamp,
    Side,
    current_pairs,
    evidence_days,
    meaning_stamp,
)

type _Pair = StorySimilarityPairVerdict
type Reading = tuple[MeaningStamp, float]
type _Interval = tuple[float, float]
type _State = Literal["hold", "checking", "recommend"]

YES, NO = SameStoryVerdict.YES, SameStoryVerdict.NO


@dataclass(frozen=True, slots=True)
class AdviceReview:
    """One exact attempt and only the earlier evidence available to it."""

    date: str
    lower_reference: float
    upper_reference: float
    returned: Sequence[_Pair]
    prior_pairs: Sequence[_Pair] = ()
    prior_history: Sequence[StorySimilarityThresholdHistoryRow] = ()


@dataclass(frozen=True, slots=True)
class ScoreGap:
    """The nearest unsupported half-open interval and the definitive answers it held."""

    low: float
    high: float
    yes: int
    no: int
    reason: Literal["missing", "mixed", "opposite"]


@dataclass(frozen=True, slots=True)
class AdviceEvidence:
    window_nights: int
    dates: tuple[str, ...]
    yes: int
    no: int
    below_reference: int
    at_or_above_reference: int


@dataclass(frozen=True, slots=True)
class BoundAdvice:
    side: Side
    reference: float
    target_yes_share: float
    status: _State = "hold"
    reason: str | None = None
    evidence: AdviceEvidence | None = None
    fresh_evidence: AdviceEvidence | None = None
    full_fit_crossing: float | None = None
    crossing_range: _Interval | None = None
    gap: ScoreGap | None = None
    candidate: float | None = None
    next_step: float | None = None
    supported_dates: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class FrozenAdvice:
    advice: BoundAdvice
    intervals: tuple[_Interval, ...]
    expected: SameStoryVerdict
    reading: Reading
    used_articles: frozenset[str]


@dataclass(frozen=True, slots=True)
class BoundDecision:
    advice: BoundAdvice
    frozen: FrozenAdvice | None = None

    @property
    def pending(self) -> FrozenAdvice | None:
        return self.frozen if self.advice.status == "checking" else None


@dataclass(frozen=True, slots=True)
class ThresholdAdvice:
    lower: BoundDecision
    upper: BoundDecision


@dataclass(frozen=True, slots=True)
class _Grid:
    reference: float
    width: Decimal

    def edge(self, tick: int) -> float:
        return float(Decimal(str(self.reference)) + tick * self.width)

    def tick_for(self, side: Side, crossing: float) -> int:
        offset = (Decimal(str(crossing)) - Decimal(str(self.reference))) / self.width
        rounding = ROUND_CEILING if side == "upper" else ROUND_FLOOR
        return int(offset.to_integral_value(rounding=rounding))

    def interval(self, tick: int) -> _Interval:
        return self.edge(tick), self.edge(tick + 1)

    def towards(self, tick: int) -> tuple[_Interval, ...]:
        ticks = range(0, tick) if tick > 0 else range(-1, tick - 1, -1)
        return tuple(self.interval(index) for index in ticks)


def _article_keys(row: _Pair) -> tuple[str, str]:
    return row.left_url_key, row.right_url_key


def _groups(rows: Sequence[_Pair]) -> dict[str, str]:
    """A YES links articles for deletion checks; NO supplies no such link."""
    links: dict[str, set[str]] = {}
    for row in rows:
        left, right = _article_keys(row)
        links.setdefault(left, set())
        links.setdefault(right, set())
        if row.verdict is YES:
            links[left].add(right)
            links[right].add(left)
    groups: dict[str, str] = {}
    for root in links:
        if root in groups:
            continue
        groups[root] = root
        remaining = [root]
        while remaining:
            for other in links[remaining.pop()]:
                if other not in groups:
                    groups[other] = root
                    remaining.append(other)
    return groups


@dataclass(frozen=True, slots=True)
class _Window:
    nights: int
    near: tuple[_Pair, ...]
    groups: dict[str, str]
    touches: tuple[frozenset[str], ...]

    def uncovered_reference(self, grid: _Grid) -> ScoreGap | None:
        for below, tick in ((True, -1), (False, 0)):
            touches = [
                groups for row, groups in zip(self.near, self.touches, strict=True)
                if (row.similarity_score < grid.reference) == below
            ]
            if not touches or touches[0].intersection(*touches[1:]):
                low, high = grid.interval(tick)
                return ScoreGap(low, high, 0, 0, "missing")
        return None

    def omissions(self) -> Iterator[tuple[_Pair, ...]]:
        for omitted in sorted(set().union(*self.touches)):
            yield tuple(
                row for row, groups in zip(self.near, self.touches, strict=True)
                if omitted not in groups
            )

    def used_articles(self) -> frozenset[str]:
        used = set().union(*self.touches)
        return frozenset(key for key, group in self.groups.items() if group in used)


def _definitive(rows: Sequence[_Pair], reading: Reading) -> list[_Pair]:
    stamp, temperature = reading
    return sorted(
        (
            row for row in current_pairs(rows, stamp=stamp)
            if not row.headline and row.judge_temperature == temperature
            and row.verdict in (YES, NO)
        ),
        key=lambda row: (row.date, row.pair_key),
    )


def _select_window(
    rows: Sequence[_Pair], *, review: AdviceReview, grid: _Grid,
    config: ContentSimilarityJudgeConfig,
) -> tuple[_Window, ScoreGap | None]:
    rules = config.thresholds
    maximum = rules.effective_max_window_nights
    days = evidence_days(review.date, window_nights=maximum)
    for nights in range(rules.window_nights, maximum + 1):
        in_span = [row for row in rows if row.date >= days[-nights]]
        near = tuple(
            row for row in in_span
            if abs(row.similarity_score - grid.reference) <= rules.near_threshold_width
        )
        groups = _groups(in_span)
        touches = tuple(frozenset(groups[key] for key in _article_keys(row)) for row in near)
        window = _Window(nights, near, groups, touches)
        gap = window.uncovered_reference(grid)
        if gap is None or nights == maximum:
            return window, gap
    raise ValueError("the configured evidence window has no allowed size")


def _summarize(rows: Sequence[_Pair], *, nights: int, reference: float) -> AdviceEvidence:
    yes = sum(row.verdict is YES for row in rows)
    below = sum(row.similarity_score < reference for row in rows)
    return AdviceEvidence(
        nights, tuple(sorted({row.date for row in rows})), yes, len(rows) - yes,
        below, len(rows) - below,
    )


def _crossing(
    rows: Sequence[_Pair], *, target: float, centre: float, spread: float,
) -> tuple[float | None, str | None]:
    scores = tuple(row.similarity_score for row in rows)
    answers = tuple(int(row.verdict is YES) for row in rows)
    if not any(answers) or all(answers):
        return None, "both_verdicts_required"
    curve = fit_pulled_curve(scores, answers, centre=centre, spread=spread)
    crossing = None if curve is None else curve.score_at(target)
    if crossing is None:
        return None, "fit_failed"
    if not (
        any(score < crossing and not yes for score, yes in zip(scores, answers, strict=True))
        and any(score > crossing and yes for score, yes in zip(scores, answers, strict=True))
    ):
        return crossing, "crossing_not_bracketed"
    return crossing, None


def _slice_gap(
    intervals: Sequence[_Interval], rows: Sequence[_Pair], expected: SameStoryVerdict,
) -> ScoreGap | None:
    for low, high in intervals:
        verdicts = [row.verdict for row in rows if low <= row.similarity_score < high]
        yes, no = verdicts.count(YES), verdicts.count(NO)
        if not verdicts:
            return ScoreGap(low, high, yes, no, "missing")
        if yes and no:
            return ScoreGap(low, high, yes, no, "mixed")
        if expected not in verdicts:
            return ScoreGap(low, high, yes, no, "opposite")
    return None


def _direction(crossing: float, reference: float, ignore: float) -> int:
    if abs(Decimal(str(crossing)) - Decimal(str(reference))) <= Decimal(str(ignore)):
        return 0
    return 1 if crossing > reference else -1


def _drawable(lower: float, upper: float, config: ContentSimilarityJudgeConfig) -> bool:
    rules, draw = config.thresholds, config.draw
    if (
        lower < rules.lowest_lower_threshold
        or upper > rules.highest_upper_threshold
        or upper - lower + GRID_NOISE * draw.slice_width < rules.smallest_gap
    ):
        return False
    try:
        merge_floor_grid(lower, upper, draw=draw)
    except SamplingGeometryError:
        return False
    return True


def _legal_tick(
    side: Side, grid: _Grid, extreme: float, review: AdviceReview,
    config: ContentSimilarityJudgeConfig,
) -> int:
    gap = Decimal(str(config.thresholds.smallest_gap))
    if side == "upper":
        minimum = float(Decimal(str(review.lower_reference)) + gap)
        return grid.tick_for(side, max(extreme, minimum))
    maximum = float(Decimal(str(review.upper_reference)) - gap)
    return grid.tick_for(side, min(extreme, maximum))


def _next_step(
    side: Side, grid: _Grid, tick: int, extreme: float, review: AdviceReview,
    config: ContentSimilarityJudgeConfig,
) -> float | None:
    rules = config.thresholds
    outward = tick > 0 if side == "upper" else tick < 0
    if abs(tick) * grid.width > Decimal(str(rules.far_gap)):
        cap = rules.far_gap_step
    else:
        cap = rules.widening_step if outward else rules.narrowing_step
    steps = min(abs(tick), int(Decimal(str(cap)) / grid.width))
    if not steps:
        return None
    edge = grid.edge(steps if tick > 0 else -steps)
    # A shorter move reclassifies a subset of the checked slices, but may miss the fit.
    qualifies = edge >= extreme if side == "upper" else edge <= extreme
    lower = edge if side == "lower" else review.lower_reference
    upper = edge if side == "upper" else review.upper_reference
    return edge if qualifies and _drawable(lower, upper, config) else None


def _supported(
    proposal: FrozenAdvice, *, config: ContentSimilarityJudgeConfig,
) -> BoundDecision:
    reached = len(proposal.advice.supported_dates) >= config.thresholds.nights_running_required
    status: _State = "recommend" if reached else "checking"
    updated = replace(proposal.advice, status=status)
    return BoundDecision(updated, replace(proposal, advice=updated))


def _propose(
    advice: BoundAdvice, rows: Sequence[_Pair], *, review: AdviceReview, reading: Reading,
    config: ContentSimilarityJudgeConfig, pull: float | None,
) -> BoundDecision:
    rules = config.thresholds
    grid = _Grid(advice.reference, Decimal(str(config.draw.slice_width)))
    window, gap = _select_window(rows, review=review, grid=grid, config=config)
    advice = replace(
        advice, evidence=_summarize(window.near, nights=window.nights, reference=grid.reference),
    )
    if gap is not None:
        return BoundDecision(replace(advice, reason="reference_not_bracketed", gap=gap))
    centre = pull if pull is not None else pull_centre(
        steepness_by_night(
            review.prior_history, side=advice.side, night=review.date,
            window_nights=rules.pull_window_nights,
            judge_model=reading[0].judge_model,
            judge_policy_version=reading[0].judge_policy_version,
        ),
        minimum_nights=rules.pull_minimum_nights, start=rules.pull_start_steepness,
    )
    full, reason = _crossing(
        window.near, target=advice.target_yes_share, centre=centre, spread=rules.pull_spread,
    )
    advice = replace(advice, full_fit_crossing=full)
    if reason is not None or full is None:
        return BoundDecision(replace(advice, reason=reason))
    full_direction = _direction(full, grid.reference, rules.ignore_range)
    full_tick = grid.tick_for(advice.side, full)
    full_gap = _slice_gap(
        grid.towards(full_tick), window.near, YES if full_tick < 0 else NO,
    ) if full_direction else None
    crossings = [full]
    for remaining in window.omissions():
        crossing, reason = _crossing(
            remaining, target=advice.target_yes_share, centre=centre, spread=rules.pull_spread,
        )
        if reason is not None or crossing is None:
            return BoundDecision(replace(advice, reason=f"omission_{reason}", gap=full_gap))
        crossings.append(crossing)
    low, high = min(crossings), max(crossings)
    advice = replace(advice, crossing_range=(low, high))
    if any(
        _direction(value, grid.reference, rules.ignore_range) != full_direction
        for value in crossings
    ):
        return BoundDecision(replace(advice, reason="direction_unstable", gap=full_gap))
    if not full_direction:
        return BoundDecision(replace(advice, reason="within_ignore_range"))
    extreme = high if advice.side == "upper" else low
    tick = grid.tick_for(advice.side, extreme)
    if not tick:
        return BoundDecision(replace(advice, reason="no_grid_move"))
    tick = _legal_tick(advice.side, grid, extreme, review, config)
    score = grid.edge(tick)
    lower = score if advice.side == "lower" else review.lower_reference
    upper = score if advice.side == "upper" else review.upper_reference
    if not tick or (tick > 0) != (full_direction > 0) or not _drawable(lower, upper, config):
        return BoundDecision(replace(advice, reason="score_limits_or_band_spacing"))
    intervals = grid.towards(tick)
    expected = YES if tick < 0 else NO
    gap = _slice_gap(intervals, window.near, expected)
    slice_reason = "unsupported_slice"
    # Different omissions can empty different slices. Report the nearest to the reference.
    for remaining in window.omissions():
        missing = _slice_gap(intervals, remaining, expected)
        if missing is not None and (
            gap is None or abs(missing.low - grid.reference) < abs(gap.low - grid.reference)
        ):
            gap, slice_reason = missing, "omission_unsupported_slice"
    if gap is not None:
        return BoundDecision(replace(advice, reason=slice_reason, gap=gap))
    return _supported(
        FrozenAdvice(
            replace(
                advice,
                candidate=score,
                next_step=_next_step(advice.side, grid, tick, extreme, review, config),
                supported_dates=(review.date,),
            ),
            intervals, expected, reading, window.used_articles(),
        ),
        config=config,
    )


def _confirm(
    proposal: FrozenAdvice, current: BoundAdvice, *, review: AdviceReview, reading: Reading | None,
    rows: Sequence[_Pair], config: ContentSimilarityJudgeConfig,
) -> BoundDecision:
    frozen = proposal.advice
    if current.reference != frozen.reference:
        return BoundDecision(replace(current, reason="confirmation_reference_changed"))
    if current.target_yes_share != frozen.target_yes_share:
        return BoundDecision(replace(current, reason="confirmation_target_changed"))
    advice = replace(frozen, fresh_evidence=None)
    last = date.fromisoformat(advice.supported_dates[-1])
    today = date.fromisoformat(review.date)
    if today == last:
        return BoundDecision(
            replace(advice, status="checking", reason="retry_not_confirmation"), proposal,
        )
    reason = (
        "confirmation_not_consecutive" if today != last + timedelta(days=1)
        else "confirmation_reading_changed" if reading != proposal.reading
        else None
    )
    if reason is not None:
        return BoundDecision(replace(
            advice, status="hold", reason=reason, next_step=None,
            gap=_slice_gap(proposal.intervals, (), proposal.expected),
        ))
    groups = _groups(rows)
    excluded = {groups[key] for key in proposal.used_articles if key in groups}
    fresh = [
        row for row in rows
        if row.date == review.date
        and all(groups[key] not in excluded for key in _article_keys(row))
        and any(low <= row.similarity_score < high for low, high in proposal.intervals)
    ]
    measured = replace(
        advice, fresh_evidence=_summarize(fresh, nights=1, reference=advice.reference),
    )
    if (gap := _slice_gap(proposal.intervals, fresh, proposal.expected)) is not None:
        return BoundDecision(replace(
            measured, status="hold", reason="confirmation_unsupported_slice",
            gap=gap, next_step=None,
        ))
    used = {groups[key] for row in fresh for key in _article_keys(row)}
    used_articles = {key for key, group in groups.items() if group in used}
    return _supported(
        replace(
            proposal,
            advice=replace(measured, supported_dates=(*advice.supported_dates, review.date)),
            used_articles=proposal.used_articles | used_articles,
        ),
        config=config,
    )


@dataclass(frozen=True, slots=True)
class AdviceInputs:
    review: AdviceReview
    reading: Reading | None
    definitive: Sequence[_Pair]
    missing_reading_reason: str


def advice_inputs(review: AdviceReview, *, config: ContentSimilarityJudgeConfig) -> AdviceInputs:
    """Deduplicate before filtering, so the newest reading can also remove older evidence."""
    if any(row.date != review.date for row in review.returned):
        raise ValueError("advice requires one digest's exact returned pairs")
    identities = {
        (meaning_stamp(row), row.judge_temperature)
        for row in review.returned if row.judge_model is not None
    }
    identity = next(iter(identities)) if len(identities) == 1 else None
    reading = None if identity is None or identity[1] is None else (identity[0], identity[1])
    days = evidence_days(review.date, window_nights=config.thresholds.effective_max_window_nights)
    prior = sorted(
        (row for row in review.prior_pairs if days[0] <= row.date < review.date),
        key=lambda row: row.date,
    )
    rows = [] if reading is None else _definitive([*prior, *review.returned], reading)
    return AdviceInputs(
        review, reading, rows, "mixed_readings" if len(identities) > 1 else "no_reading_identity",
    )


def bound_at(
    side: Side, review: AdviceReview, *, config: ContentSimilarityJudgeConfig,
) -> BoundAdvice:
    if side == "lower":
        return BoundAdvice(side, review.lower_reference, config.thresholds.lower_share_level)
    return BoundAdvice(side, review.upper_reference, config.thresholds.upper_share_level)


def advise_bound(
    side: Side, inputs: AdviceInputs, *, config: ContentSimilarityJudgeConfig,
    previous: FrozenAdvice | None = None, pull: float | None = None,
) -> BoundDecision:
    advice = bound_at(side, inputs.review, config=config)
    if previous is not None:
        return _confirm(
            previous, advice, review=inputs.review, reading=inputs.reading, rows=inputs.definitive,
            config=config,
        )
    if inputs.reading is None:
        return BoundDecision(replace(advice, reason=inputs.missing_reading_reason))
    return _propose(
        advice, inputs.definitive, review=inputs.review, reading=inputs.reading, config=config,
        pull=pull,
    )


def restore_discovery(
    advice: BoundAdvice, intervals: tuple[_Interval, ...], inputs: AdviceInputs, *,
    config: ContentSimilarityJudgeConfig,
) -> FrozenAdvice | None:
    """After verifying the saved inputs, recover the original exclusions without refitting."""
    if inputs.reading is None or advice.candidate is None:
        return None
    grid = _Grid(advice.reference, Decimal(str(config.draw.slice_width)))
    window, gap = _select_window(inputs.definitive, review=inputs.review, grid=grid, config=config)
    if gap is not None:
        return None
    expected = YES if advice.candidate < advice.reference else NO
    return FrozenAdvice(
        replace(advice, supported_dates=(inputs.review.date,)), intervals,
        expected, inputs.reading, window.used_articles(),
    )


def compatible_bounds(
    review: AdviceReview, lower: BoundDecision, upper: BoundDecision, *,
    config: ContentSimilarityJudgeConfig,
) -> ThresholdAdvice:
    low = lower.advice.candidate if lower.advice.status != "hold" else None
    high = upper.advice.candidate if upper.advice.status != "hold" else None
    if (low is not None or high is not None) and not _drawable(
        review.lower_reference if low is None else low,
        review.upper_reference if high is None else high,
        config,
    ):
        def hold(decision: BoundDecision) -> BoundDecision:
            return BoundDecision(replace(
                decision.advice, status="hold", reason="score_limits_or_band_spacing",
                next_step=None,
            ))

        lower = hold(lower) if low is not None else lower
        upper = hold(upper) if high is not None else upper
    return ThresholdAdvice(lower, upper)


def advise_thresholds(
    review: AdviceReview, *, config: ContentSimilarityJudgeConfig,
    previous: ThresholdAdvice | None = None,
) -> ThresholdAdvice:
    """Propose or confirm bounds without adopting them, reading state or calling the Judge."""
    inputs = advice_inputs(review, config=config)
    lower = advise_bound(
        "lower", inputs, config=config,
        previous=None if previous is None else previous.lower.pending,
    )
    upper = advise_bound(
        "upper", inputs, config=config,
        previous=None if previous is None else previous.upper.pending,
    )
    return compatible_bounds(review, lower, upper, config=config)
