"""What each threshold was, what the night's evidence proposed for it, and what the run applied.

One row a run, written on the nights a threshold moved AND on the nights it held: a
threshold that follows the evidence has to leave a record on the nights it stayed put, or a
reader cannot tell a held night from a night nothing ran. The row is for two thresholds at
once - the lower bound below which pairs are fully dissimilar and the upper bound above which
they are fully similar - so every per-threshold column appears twice, once under `lower_` and
once under `upper_`.

Every number the move came from is a column of its own: the thresholds before and after, the
evidence the curve read, the curve itself and the pull on it, the estimate and its gap from
the threshold, how many nights the gap has stood, and what limited or held the move. The
night's own totals sit beside them: how many pairs each lightly sampled end of the range held
and how many were usable, how many pairs the reporting runners were dealt and how each ended,
the rates over those counts, the clocks, and the answers to the known-answer pairs. Those
known-answer pairs are judged on top of the draw and are in no count or clock of the funnel.

Nothing here decides what publishes. The thresholds record where the judge's own answers say
the same-story share crosses two levels, and the next night's draw follows them.

Three words this row uses. A **gap** is the fitted curve's estimate minus the threshold the
night started from. The **ignore range** is how small a gap may be before the night does not
act on it. **Widening** moves a threshold out, the lower one down and the upper one up, so
the ambiguous range between them grows; **narrowing** moves it in.

The ledger door files it under
`state/raw/content-similarity-judge/threshold-history/<YYYY>/<MM>/<DD>/`, and the gardener
packs it under `state/compact/content-similarity-judge/threshold-history/`. The folder is
spelled in `idhazh.ledger`, which is where a path belongs and which this module may not import
(CLAUDE.md section 4).
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date as calendar_date
from enum import StrEnum
from types import MappingProxyType
from typing import Annotated, Any, ClassVar, Final, Self

from pydantic import (
    AfterValidator,
    ConfigDict,
    Field,
    ValidationInfo,
    field_validator,
    model_validator,
)

from idhazh.contracts.base import (
    SLUG_PATTERN,
    ChangelogEntry,
    Contract,
    DateStamp,
    RunId,
)
from idhazh.contracts.file_envelope import FileEnvelope, RowIdentity, WriterIdentity
from idhazh.contracts.story_similarity_diagnostics import (
    CanaryExpectations,
    DecisionStrataOutcomes,
    DiagnosticCount,
    DiagnosticShare,
    JudgeProbabilityEvidence,
    JudgeProbabilityStatus,
    SampleStatus,
    ScoreCutoff,
    ScoreDriftBaseline,
    ScoreDriftStatus,
    ScorePoolHistogram,
    SliceOutcomes,
    UpperFitEvidence,
    read_diagnostic_text,
)
from idhazh.contracts.story_similarity_draw_sampling import (
    ContentSimilarityDrawSampling,
    MergeFloorSupport,
)
from idhazh.contracts.story_similarity_judge_feedback import JudgeFeedback
from idhazh.contracts.story_similarity_pair_verdict import (
    RECOMPUTED_TOLERANCE,
    ConfigVersionsText,
    JudgeModelId,
    SameStoryVerdict,
    ScorerModelId,
    canonical_compact_object,
)
from idhazh.contracts.story_similarity_reasons import (
    CanaryReasonsText,
    canary_reasons_match_answers,
)

LOG: Final = logging.getLogger("idhazh")


def _stored_attempt(info: ValidationInfo) -> tuple[str, str, int] | None:
    stored = info.context
    if isinstance(stored, FileEnvelope):
        return stored.covers, stored.identity.run_id, stored.identity.attempt
    if isinstance(stored, RowIdentity):
        return stored.covers, stored.run_id, stored.attempt
    return None


class ThresholdMoveLimit(StrEnum):
    """What cut a threshold's move short, in one word. `NONE` means nothing did.

    The step limits are the largest move a night may make: outward is fast and inward is
    slow, and a gap beyond the far-gap line takes a larger step either way. The three
    bounds are where the threshold came to rest against a limit of the range itself.
    """

    NONE = "none"
    WIDENING_STEP = "widening_step"
    NARROWING_STEP = "narrowing_step"
    FAR_GAP_STEP = "far_gap_step"
    LOWEST_ALLOWED = "lowest_allowed"
    HIGHEST_ALLOWED = "highest_allowed"
    SMALLEST_GAP = "smallest_gap"


class ThresholdHoldReason(StrEnum):
    """Why a threshold did not move tonight, in one word. `NONE` means it moved.

    Written in the order the reasons are tried: too little evidence first, then a fit that
    failed, then a gap too small to act on, then a gap that has not yet stood long enough.
    """

    NONE = "none"
    NOT_ENOUGH_EVIDENCE = "not_enough_evidence"
    FIT_FAILED = "fit_failed"
    WITHIN_IGNORE_RANGE = "within_ignore_range"
    WAITING_FOR_SECOND_NIGHT = "waiting_for_second_night"


#: The reasons that come from a fitted curve's gap: the move was made, or withheld because
#: the gap was small or had not stood long enough. Each carries the curve, the estimate and
#: the gap. A hold for thin evidence is not here, because the fit may not have run, and a
#: failed fit is the one hold that has no estimate to carry.
_REASONS_THAT_READ_A_GAP: Final = frozenset(
    {
        ThresholdHoldReason.NONE,
        ThresholdHoldReason.WITHIN_IGNORE_RANGE,
        ThresholdHoldReason.WAITING_FOR_SECOND_NIGHT,
    }
)

#: What each per-threshold column means, once, because the row carries every one of them for
#: each bound. `{side}` is `lower` or `upper`.
_MEANING: Final[Mapping[str, str]] = MappingProxyType(
    {
        "threshold_before": (
            "The learned {side} bound the night started from: the threshold_after of the "
            "newest row dated before the night, or the configured start when none is recent "
            "enough. On rows without a draw declaration it also identifies the draw reference."
        ),
        "share_level": (
            "The same-story share that defines the {side} bound: the threshold is the score "
            "where the fitted curve reaches it."
        ),
        "nights_used": (
            "How many distinct nights of evidence the {side} estimate read, starting from the "
            "minimum window and expanding up to the configured maximum when short of usable "
            "pairs, or fewer when a change of judge, scorer or settings restarted it."
        ),
        "usable_pairs_used": (
            "How many usable pairs near the {side} threshold the estimate read, over those "
            "nights."
        ),
        "window_first_date": (
            "The first UTC day of the evidence the {side} estimate read. Empty exactly when "
            "no night and no pair was read."
        ),
        "curve_intercept": (
            "The fitted curve's intercept, a, in P(same story) = 1 / (1 + exp(-(a + b * "
            "score))) for the {side} bound. Empty, with the steepness, the estimate and the "
            "gap, when no curve was fitted or it could not give an estimate."
        ),
        "curve_steepness": (
            "The fitted curve's steepness, b, in the same formula. Always above zero when "
            "present: a curve that does not rise is not stored."
        ),
        "pull_centre": (
            "The steepness the {side} fit was pulled towards: the median of recent nights' "
            "steepness, or the starting steepness until enough nights exist."
        ),
        "pull_spread": (
            "How loose that pull was: the standard deviation of the pull on the {side} "
            "fit's steepness. A smaller spread pulls harder."
        ),
        "estimate": (
            "The score where the {side} curve reaches its share level. Empty when no curve "
            "was stored."
        ),
        "gap": (
            "The {side} estimate minus the threshold before. Empty when there is no "
            "estimate."
        ),
        "nights_beyond_ignore_range": (
            "How many nights in a row, tonight included, the {side} gap has been beyond the "
            "ignore range with the same sign. Zero when there is no gap or it is within the "
            "range."
        ),
        "move": (
            "The {side} threshold after minus the threshold before, signed. Zero when the "
            "threshold was held, and zero when a limit cut the move to nothing."
        ),
        "move_limited_by": "What cut the {side} move short, or none.",
        "held_because": "Why the {side} threshold did not move tonight, or none when it did.",
        "threshold_after": (
            "The learned {side} bound at the end of the review. Equal to the threshold "
            "before when the threshold was held; not a publication floor."
        ),
    }
)


def _threshold_column(side: str, name: str, **constraints: Any) -> Any:
    """One per-threshold column's declaration, its meaning read from the table above."""
    return Field(description=_MEANING[name].format(side=side), **constraints)


def _is_a_whole_number(cell: object) -> bool:
    """A JSON count: an integer, which is not a boolean and is not below zero."""
    return isinstance(cell, int) and not isinstance(cell, bool) and cell >= 0


def _is_a_margin(cell: object) -> bool:
    """A JSON number between 0 and 1, which is not a boolean."""
    return isinstance(cell, int | float) and not isinstance(cell, bool) and 0 <= cell <= 1


def _checked_canary_answers(text: str) -> str:
    """The known-answer pairs' answers, keyed by canary id, six cells each.

    An id that is absent was never judged, and a cell that is null is a reading that was
    refused or missing, so neither is dropped or turned into a guess. Only the runner that
    judged the pair is always known. The cells are positional, so a seventh would need a new
    version of this row that reads six cells or seven.
    """
    held = canonical_compact_object(text, column="canary_answers")
    if not held:
        raise ValueError("canary_answers names at least one canary pair, or is left empty")
    for canary_id, answer in held.items():
        if not re.fullmatch(SLUG_PATTERN, canary_id):
            raise ValueError(f"canary_answers names {canary_id!r}, which is not a slug")
        if not isinstance(answer, list) or len(answer) != 6:
            raise ValueError(
                f"canary_answers gives {canary_id} {answer!r}, and an answer is six cells: "
                "the answer in file order, the answer swapped, the two first-token margins, "
                "the file-order call's prompt tokens and the runner index"
            )
        words, margins, tokens, runner = answer[:2], answer[2:4], answer[4], answer[5]
        if any(word is not None and word not in SameStoryVerdict for word in words):
            raise ValueError(f"canary_answers gives {canary_id} an answer that is not a verdict")
        if not all(margin is None or _is_a_margin(margin) for margin in margins):
            raise ValueError(f"canary_answers gives {canary_id} a margin outside 0 to 1")
        if not (tokens is None or _is_a_whole_number(tokens)):
            raise ValueError(f"canary_answers gives {canary_id} a prompt count that is not whole")
        if not _is_a_whole_number(runner):
            raise ValueError(f"canary_answers gives {canary_id} no whole-number runner index")
    return text


#: The known-answer pairs' answers as one compact JSON object, empty before any were judged.
CanaryAnswersText = Annotated[str, AfterValidator(_checked_canary_answers)]


def canary_answers_text(answers: Mapping[str, Sequence[object]]) -> str | None:
    """The known-answer pairs' answers as the one compact text the check above accepts.

    Sorted keys, no spaces and ASCII only, which is what `canonical_compact_object` insists on,
    so the same answers are always the same text. None for no answers and never an empty
    object: an empty object would read as canaries that ran and had nothing to say, and none ran.
    """
    if not answers:
        return None
    return json.dumps(answers, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


@dataclass(frozen=True, slots=True)
class _Reading:
    """One bound's columns, gathered so one check reads both bounds the same way."""

    before: float
    after: float
    move: float | None
    limited_by: ThresholdMoveLimit
    held_because: ThresholdHoldReason
    nights_used: int
    usable_pairs_used: int
    window_first_date: str | None
    intercept: float | None
    steepness: float | None
    estimate: float | None
    gap: float | None
    nights_beyond_ignore_range: int


def _the_bound_reads_coherently(side: str, reading: _Reading) -> None:
    """The move, the gap, the curve, the count of nights and the words say one thing.

    The words are what a reader scans and the numbers are what the next night reads, and a
    row where a `held_because` sits beside a moved threshold lies to one of them. Every
    clause here is a shape the night's computation cannot produce.
    """
    reason = reading.held_because
    move = reading.after - reading.before if reading.move is None else reading.move
    if (
        reading.move is not None
        and abs(reading.move - (reading.after - reading.before)) > RECOMPUTED_TOLERANCE
    ):
        raise ValueError(
            f"the {side} move is {reading.move}, and the threshold went from "
            f"{reading.before} to {reading.after}"
        )
    if reason is not ThresholdHoldReason.NONE:
        if move != 0.0 or reading.after != reading.before:
            raise ValueError(
                f"the {side} threshold was held ({reason.value}), so it stays at "
                f"{reading.before} and does not move, and this row takes it to {reading.after}"
            )
        if reading.limited_by is not ThresholdMoveLimit.NONE:
            raise ValueError(
                f"the {side} threshold was held, so no move was made for "
                f"{reading.limited_by.value} to cut short"
            )
    elif move == 0.0 and reading.limited_by is ThresholdMoveLimit.NONE:
        raise ValueError(
            f"the {side} threshold moved, so the row carries a move, or the limit that cut "
            "the move to nothing"
        )
    curve = (reading.intercept, reading.steepness, reading.estimate, reading.gap)
    if any(cell is None for cell in curve) and any(cell is not None for cell in curve):
        raise ValueError(
            f"the {side} curve's intercept, steepness, estimate and gap are all on the row "
            "or all absent"
        )
    fitted = reading.gap is not None
    if (
        reading.estimate is not None
        and reading.gap is not None
        and abs(reading.gap - (reading.estimate - reading.before)) > RECOMPUTED_TOLERANCE
    ):
        raise ValueError(
            f"the {side} gap is {reading.gap}, and the estimate {reading.estimate} less the "
            f"threshold before {reading.before} is {reading.estimate - reading.before}"
        )
    if reason in _REASONS_THAT_READ_A_GAP and not fitted:
        raise ValueError(
            f"the {side} threshold's hold or move ({reason.value}) comes from a gap, and "
            "this row has no fitted curve to give one"
        )
    if reason is ThresholdHoldReason.FIT_FAILED and fitted:
        raise ValueError(f"the {side} fit failed, so the row carries no curve from it")
    if (reading.window_first_date is None) != (
        reading.nights_used == 0 and reading.usable_pairs_used == 0
    ):
        raise ValueError(
            f"the {side} evidence window starts on a date exactly when a night or a pair "
            "was read"
        )
    if not fitted and reading.nights_beyond_ignore_range != 0:
        raise ValueError(f"the {side} threshold has no gap, so no night stands beyond the range")
    if reason is ThresholdHoldReason.WITHIN_IGNORE_RANGE and reading.nights_beyond_ignore_range:
        raise ValueError(f"the {side} gap is within the ignore range, so no night stands beyond it")
    if (
        reason in {ThresholdHoldReason.NONE, ThresholdHoldReason.WAITING_FOR_SECOND_NIGHT}
        and reading.nights_beyond_ignore_range < 1
    ):
        raise ValueError(
            f"the {side} threshold moved or waited on a gap beyond the ignore range, so at "
            "least tonight stands beyond it"
        )


def _the_end_totals_follow_its_counts(
    end: str, available: int | None, usable: int | None, estimated: float | None
) -> None:
    """A lightly sampled end holds its usable pairs, and its estimate follows from them.

    The estimated total is the sum of one over the chance of each usable pair that answered
    one way, and one slice stands for the whole end, so it cannot exceed the pairs the end
    held. With no usable pair there is nothing to weight, and an empty estimate says so where
    a zero would read as a night that measured everything and found none.
    """
    if available is None and usable is None and estimated is None:
        return
    if available is None or usable is None:
        raise ValueError(f"the counts {end} are both present unless the whole end is absent")
    if usable > available:
        raise ValueError(f"{usable} pairs {end} were usable, and only {available} were available")
    if (estimated is None) != (usable == 0):
        raise ValueError(
            f"the estimated total {end} is empty exactly when no pair there was usable"
        )
    if estimated is not None and estimated > available + RECOMPUTED_TOLERANCE:
        raise ValueError(
            f"the estimated total {end} is {estimated}, and only {available} pairs were "
            "available there"
        )


class StorySimilarityThresholdHistoryRow(Contract):
    """One run's evidence, fitted thresholds, moves and optional judge diagnostics."""

    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "readCompatibility": (
                "Absent diagnostics stay null. Stored draw_sampling must match the original "
                "writer date, run and attempt. Invalid or future-dated stored judge_feedback "
                "alone is ignored. Historical pairs_abandoned counts are read unchanged; "
                "an unrecorded split is null in pairs_timed_out. Historical slopes and gaps "
                "remain readable but are not comparable across judge models or policies."
            ),
        },
    )

    __schema_stem__: ClassVar[str] = "story-similarity-threshold-history-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-21",
            change="Accept nullable canary reasons and retired diagnostics; retain value checks.",
            why="Absent diagnostics default to null while historical rows remain readable.",
        ),
        ChangelogEntry(
            version="2026-12-11",
            change="Add nullable decision-strata outcomes and Horvitz-Thompson merge error rates.",
            why="Stratified draws estimate false-merge and missed-merge rates on one row.",
        ),
        ChangelogEntry(
            version="2026-12-10",
            change="Isolate derived slope and gap history by judge model and policy.",
            why="Chat estimates must not inherit native-policy fit or movement evidence.",
        ),
        ChangelogEntry(
            version="2026-11-30",
            change="Include timeouts in abandoned counts and clocks, and report their count.",
            why="A timed-out request leaves no verdict but the runner spent time waiting.",
        ),
        ChangelogEntry(
            version="2026-11-18",
            change="Earlier changes are in git.",
            why="The contract history retains earlier shapes.",
        ),
    )

    date: DateStamp = Field(description="The digest date, a UTC day, this night judged.")
    run_id: RunId = Field(
        description=(
            "The council run that filed this row. Two runs of one night keep their own rows."
        )
    )
    scorer_model: ScorerModelId = Field(
        description=(
            "Which encoder produced the scores the night's pairs were drawn by. A recorded "
            "slug, independent of the models currently configured."
        )
    )
    cosine_weight: float = Field(
        ge=0.0,
        le=1.0,
        description="What the cosine was worth in the scores the night's pairs were drawn by.",
    )
    judge_model: JudgeModelId | None = Field(
        default=None,
        description=(
            "Which model judged, as its recorded slug. Empty on a night nothing was judged."
        ),
    )
    judge_policy_version: DateStamp | None = Field(
        default=None,
        description=(
            "UTC date identifying how the judge's emitted evidence was read; empty on a "
            "night nothing was judged."
        ),
    )
    config_versions: ConfigVersionsText = Field(
        description=(
            "Every config file the night read and the version of each, as one compact JSON "
            "object keyed by path relative to config/."
        )
    )

    lower_threshold_before: float = _threshold_column(
        "lower", "threshold_before", ge=-1.0, le=1.0
    )
    lower_share_level: float = _threshold_column("lower", "share_level", gt=0.0, lt=1.0)
    lower_nights_used: int = _threshold_column("lower", "nights_used", ge=0)
    lower_usable_pairs_used: int = _threshold_column("lower", "usable_pairs_used", ge=0)
    lower_window_first_date: DateStamp | None = _threshold_column(
        "lower", "window_first_date", default=None
    )
    lower_curve_intercept: float | None = _threshold_column(
        "lower", "curve_intercept", default=None
    )
    lower_curve_steepness: float | None = _threshold_column(
        "lower", "curve_steepness", default=None, gt=0.0
    )
    lower_pull_centre: float = _threshold_column("lower", "pull_centre")
    lower_pull_spread: float | None = _threshold_column(
        "lower", "pull_spread", default=None, gt=0.0
    )
    lower_estimate: float | None = _threshold_column("lower", "estimate", default=None)
    lower_gap: float | None = _threshold_column("lower", "gap", default=None)
    lower_nights_beyond_ignore_range: int = _threshold_column(
        "lower", "nights_beyond_ignore_range", ge=0
    )
    lower_move: float | None = _threshold_column("lower", "move", default=None)
    lower_move_limited_by: ThresholdMoveLimit = _threshold_column("lower", "move_limited_by")
    lower_held_because: ThresholdHoldReason = _threshold_column("lower", "held_because")
    lower_threshold_after: float = _threshold_column(
        "lower", "threshold_after", ge=-1.0, le=1.0
    )

    upper_threshold_before: float = _threshold_column(
        "upper", "threshold_before", ge=-1.0, le=1.0
    )
    upper_share_level: float = _threshold_column("upper", "share_level", gt=0.0, lt=1.0)
    upper_nights_used: int = _threshold_column("upper", "nights_used", ge=0)
    upper_usable_pairs_used: int = _threshold_column("upper", "usable_pairs_used", ge=0)
    upper_window_first_date: DateStamp | None = _threshold_column(
        "upper", "window_first_date", default=None
    )
    upper_curve_intercept: float | None = _threshold_column(
        "upper", "curve_intercept", default=None
    )
    upper_curve_steepness: float | None = _threshold_column(
        "upper", "curve_steepness", default=None, gt=0.0
    )
    upper_pull_centre: float = _threshold_column("upper", "pull_centre")
    upper_pull_spread: float | None = _threshold_column(
        "upper", "pull_spread", default=None, gt=0.0
    )
    upper_estimate: float | None = _threshold_column("upper", "estimate", default=None)
    upper_gap: float | None = _threshold_column("upper", "gap", default=None)
    upper_nights_beyond_ignore_range: int = _threshold_column(
        "upper", "nights_beyond_ignore_range", ge=0
    )
    upper_move: float | None = _threshold_column("upper", "move", default=None)
    upper_move_limited_by: ThresholdMoveLimit = _threshold_column("upper", "move_limited_by")
    upper_held_because: ThresholdHoldReason = _threshold_column("upper", "held_because")
    upper_threshold_after: float = _threshold_column(
        "upper", "threshold_after", ge=-1.0, le=1.0
    )

    above_upper_pairs_available: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many pairs of the night the draw found in the single-slice fully similar "
            "bucket (above the upper straddling thin band), the pool its lightly sampled end "
            "drew from."
        ),
    )
    above_upper_pairs_usable: int | None = Field(
        default=None,
        ge=0,
        description="How many of those had two agreeing readings.",
    )
    above_upper_same_story_estimated: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "How many of the pairs in the single-slice fully similar bucket (above the upper "
            "straddling thin band) the judge would have called the same story, estimated by "
            "weighting each usable pair by one over its sampling chance. Empty when no pair "
            "there was usable. With a handful of pairs a night this is an alarm and never "
            "moves a threshold."
        ),
    )
    below_lower_pairs_available: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many pairs of the night the draw found in the single-slice fully dissimilar "
            "bucket (below the lower straddling thin band), the pool its lightly sampled end "
            "drew from."
        ),
    )
    below_lower_pairs_usable: int | None = Field(
        default=None,
        ge=0,
        description="How many of those had two agreeing readings.",
    )
    below_lower_different_story_estimated: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "How many of the pairs in the single-slice fully dissimilar bucket (below the "
            "lower straddling thin band) the judge would have called different stories, "
            "estimated the same way. Empty when no pair there was usable. An alarm, like its "
            "twin above."
        ),
    )
    runners_expected: int = Field(
        ge=0, description="How many runners the night was dealt over."
    )
    runners_reported: int = Field(
        ge=0,
        description="How many of those shipped a reading, so a lost runner shows as a gap.",
    )
    pairs_dealt: int = Field(
        ge=0,
        description=(
            "How many pairs the runners that reported were dealt, added up. A runner that "
            "never reported is not in it, so the four endings below still add up to this on "
            "a night that lost one."
        ),
    )
    pairs_valid: int = Field(
        ge=0, description="How many completed pairs had two valid readings."
    )
    pairs_agreed: int = Field(
        ge=0,
        description=(
            "How many valid pairs answered the same way in both orders. A subset of the "
            "valid pairs, never of the pairs dealt."
        ),
    )
    pairs_unreadable: int = Field(
        ge=0,
        description=(
            "How many pairs the window no longer reaches, because the day either item was "
            "published on has aged out."
        ),
    )
    pairs_refused: int = Field(
        ge=0,
        description="How many completed pairs had at least one refused reading.",
    )
    pairs_abandoned: int = Field(
        ge=0,
        description=(
            "How many pairs the reporting runners lost to an inference timeout or did "
            "not start before their shard deadline."
        ),
    )
    pairs_timed_out: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many abandoned pairs had an inference POST timeout. Empty when no runner "
            "reported or a reporting runner did not record the split."
        ),
    )
    disagreement_rate: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description=(
            "What share of the valid pairs answered differently in the two orders. Empty "
            "when no pair had two valid readings, because a rate over no rows is not zero."
        ),
    )
    unclear_rate: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description=(
            "What share of the agreed pairs answered UNCLEAR. Empty when no pair agreed, "
            "for the same reason."
        ),
    )
    decode_seconds_total: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "How long the runners' calls on the drawn pairs took, including waits that "
            "timed out, added up in seconds. Empty where no call was made."
        ),
    )
    decode_seconds_slowest_runner: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "How long the slowest runner's calls on the drawn pairs took, in seconds. A "
            "night with an ordinary total and one slow runner is the one that runs out of "
            "clock next, and the total alone hides it."
        ),
    )
    canary_answers: CanaryAnswersText | None = Field(
        default=None,
        description=(
            "What the judge answered on the known-answer pairs, as one compact JSON object "
            "keyed by canary id. Each value lists the answer in file order, the answer "
            "swapped, the two first-token margins, the file-order call's prompt tokens and "
            "the runner index, with null for a reading that was refused or missing. An id "
            "that is absent was never judged. Empty when no known-answer pair was judged."
        ),
    )
    canary_reasons: CanaryReasonsText | None = Field(
        default=None,
        description="Compact JSON of unchecked forward and swapped model notes by canary ID.",
    )

    @model_validator(mode="after")
    def _reasons_match_canary_readings(self) -> Self:
        if not canary_reasons_match_answers(self.canary_reasons, self.canary_answers):
            raise ValueError("Canary reasons need matching NO or UNCLEAR readings")
        return self

    pairs_drawn: DiagnosticCount | None = None
    pairs_returned: DiagnosticCount | None = None
    sample_status: SampleStatus | None = None
    slice_outcomes: str | None = Field(default=None, description="Compact JSON of drawn slices.")
    draw_sampling: str | None = Field(
        default=None, description="Compact prepared draw declaration for this exact attempt."
    )
    merge_floor_support: str | None = Field(
        default=None, description="Compact counts near this draw's recorded merge floor."
    )
    judge_feedback: str | None = Field(
        default=None, description="Compact Judge advice, not applied settings."
    )
    evaluated_cutoff: ScoreCutoff | None = Field(
        default=None, description="The score cutoff evaluated against the judge, not publication."
    )
    sample_tp: DiagnosticCount | None = None
    sample_fp: DiagnosticCount | None = None
    sample_fn: DiagnosticCount | None = None
    sample_tn: DiagnosticCount | None = None
    sample_precision: DiagnosticShare | None = None
    sample_recall: DiagnosticShare | None = None
    upper_cutoff_false_match_share: DiagnosticShare | None = None
    upper_cutoff_sample_size: DiagnosticCount | None = None
    upper_cutoff_brier_score: DiagnosticShare | None = Field(
        default=None, description="Hard-decision disagreement at upper_threshold_before."
    )
    cutoff_brier_score: DiagnosticShare | None = Field(
        default=None, description="Hard-decision disagreement at evaluated_cutoff."
    )
    sample_f0_5: DiagnosticShare | None = None
    sample_average_precision: DiagnosticShare | None = None
    sample_precision_at_recall_90: DiagnosticShare | None = None
    sample_recall_90_cutoff: ScoreCutoff | None = None
    sample_recall_at_recall_90_cutoff: DiagnosticShare | None = None

    score_pool_histogram: str | None = Field(
        default=None, description="Compact JSON of the full eligible score pool under one recipe."
    )
    score_drift_baseline: str | None = Field(
        default=None, description="Compact JSON of the earlier histograms and baseline settings."
    )
    score_drift_status: ScoreDriftStatus | None = None
    score_psi: float | None = Field(default=None, strict=True, ge=0.0)
    score_wasserstein_distance: float | None = Field(default=None, strict=True, ge=0.0, le=2.0)
    score_ks_distance: DiagnosticShare | None = None

    upper_fit_evidence: str | None = Field(
        default=None, description="Compact JSON of the retained upper fit's training membership."
    )
    judge_probability_evidence: str | None = Field(
        default=None, description="Compact JSON of the earlier fit and the evaluation cohort."
    )
    judge_probability_status: JudgeProbabilityStatus | None = None
    judge_probability_brier_score: DiagnosticShare | None = None
    judge_probability_baseline_brier_score: DiagnosticShare | None = None
    judge_probability_ece: DiagnosticShare | None = None

    canary_expectations: str | None = Field(
        default=None, description="Compact JSON of the expected answer by stable canary ID."
    )
    canary_kappa: ScoreCutoff | None = None
    canary_kappa_pairs: DiagnosticCount | None = None

    decision_strata_outcomes: str | None = Field(
        default=None,
        description="Compact JSON of per-stratum denominators, outcomes, and HT YES rates.",
    )
    estimated_false_merge_rate: DiagnosticShare | None = Field(
        default=None,
        description="Inverse-probability-weighted false-merge rate across merged strata.",
    )
    estimated_missed_merge_rate: DiagnosticShare | None = Field(
        default=None,
        description="Inverse-probability-weighted missed-merge rate across candidate strata.",
    )

    @model_validator(mode="after")
    def _each_bound_reads_coherently(self) -> Self:
        """Both bounds are held to the same rules, each named in its refusal."""
        for side in ("lower", "upper"):
            _the_bound_reads_coherently(
                side,
                _Reading(
                    before=getattr(self, f"{side}_threshold_before"),
                    after=getattr(self, f"{side}_threshold_after"),
                    move=getattr(self, f"{side}_move"),
                    limited_by=getattr(self, f"{side}_move_limited_by"),
                    held_because=getattr(self, f"{side}_held_because"),
                    nights_used=getattr(self, f"{side}_nights_used"),
                    usable_pairs_used=getattr(self, f"{side}_usable_pairs_used"),
                    window_first_date=getattr(self, f"{side}_window_first_date"),
                    intercept=getattr(self, f"{side}_curve_intercept"),
                    steepness=getattr(self, f"{side}_curve_steepness"),
                    estimate=getattr(self, f"{side}_estimate"),
                    gap=getattr(self, f"{side}_gap"),
                    nights_beyond_ignore_range=getattr(
                        self, f"{side}_nights_beyond_ignore_range"
                    ),
                ),
            )
        return self

    @model_validator(mode="after")
    def _the_lower_bound_stays_below_the_upper_one(self) -> Self:
        """A lower column above its upper twin is two sets of columns filed the wrong way round."""
        for what, lower, upper in (
            ("threshold before", self.lower_threshold_before, self.upper_threshold_before),
            ("threshold after", self.lower_threshold_after, self.upper_threshold_after),
            ("share level", self.lower_share_level, self.upper_share_level),
        ):
            if lower >= upper:
                raise ValueError(
                    f"the lower bound's {what} {lower} is not below the upper bound's {upper}"
                )
        return self

    @model_validator(mode="after")
    def _the_two_ends_of_the_range_keep_their_pairs_in_order(self) -> Self:
        """Each lightly sampled end holds its usable pairs, and its estimate follows."""
        _the_end_totals_follow_its_counts(
            "above the upper threshold",
            self.above_upper_pairs_available,
            self.above_upper_pairs_usable,
            self.above_upper_same_story_estimated,
        )
        _the_end_totals_follow_its_counts(
            "below the lower threshold",
            self.below_lower_pairs_available,
            self.below_lower_pairs_usable,
            self.below_lower_different_story_estimated,
        )
        return self

    @model_validator(mode="after")
    def _the_funnel_closes_and_its_rates_follow_its_counts(self) -> Self:
        """Every pair dealt had exactly one ending, and the rates are those counts' ratios.

        The four endings are one funnel written in four columns, and a row where they do not
        add up to what the reporting runners were dealt is a row whose arithmetic nobody can
        reproduce - every rate read off it would be a share of a denominator that means
        nothing. A rate over no rows is empty rather than zero.
        """
        accounted = (
            self.pairs_valid + self.pairs_refused + self.pairs_unreadable + self.pairs_abandoned
        )
        if accounted != self.pairs_dealt:
            raise ValueError(
                f"pairs_dealt is {self.pairs_dealt} and the runners account for {accounted} "
                "(valid, refused, unreadable, abandoned). Every pair dealt has exactly one "
                "of those four endings."
            )
        if self.pairs_timed_out is not None and self.pairs_timed_out > self.pairs_abandoned:
            raise ValueError("pairs_timed_out cannot exceed pairs_abandoned")
        if self.pairs_agreed > self.pairs_valid:
            raise ValueError(
                f"pairs_agreed is {self.pairs_agreed} over {self.pairs_valid} valid. A pair "
                "agrees only if both of its readings arrived."
            )
        if self.runners_reported > self.runners_expected:
            raise ValueError(
                f"{self.runners_reported} runners reported of {self.runners_expected} expected"
            )
        disagreed = (
            (self.pairs_valid - self.pairs_agreed) / self.pairs_valid if self.pairs_valid else None
        )
        if (self.disagreement_rate is None) != (disagreed is None) or (
            disagreed is not None
            and abs((self.disagreement_rate or 0.0) - disagreed) > RECOMPUTED_TOLERANCE
        ):
            raise ValueError(
                "disagreement_rate is the share of valid pairs that answered differently, "
                "and is empty exactly when no pair had two valid readings"
            )
        if (self.unclear_rate is None) != (self.pairs_agreed == 0):
            raise ValueError("unclear_rate is empty exactly when no pair agreed")
        return self

    @model_validator(mode="after")
    def _a_known_answer_names_a_runner_the_night_expected(self) -> Self:
        """A known-answer pair is dealt to one of the runners the night had, never past them."""
        if self.canary_answers is None:
            return self
        for canary_id, answer in json.loads(self.canary_answers).items():
            if answer[5] >= self.runners_expected:
                raise ValueError(
                    f"canary_answers puts {canary_id} on runner {answer[5]}, and the night "
                    f"expected {self.runners_expected} runners"
                )
        return self

    @field_validator("judge_feedback", mode="before")
    @classmethod
    def _read_feedback_without_losing_history(cls, value: object, info: ValidationInfo) -> object:
        if value is None:
            return None
        stored = _stored_attempt(info)
        try:
            if not isinstance(value, str):
                raise ValueError("judge_feedback must be compact JSON text")
            hint = read_diagnostic_text(value, column="judge_feedback", model=JudgeFeedback)
            cells = info.data or {}
            day, run_id = cells.get("date"), cells.get("run_id")
            if not isinstance(day, str) or not isinstance(run_id, str):
                raise ValueError("judge_feedback needs the enclosing history date and run")
            attempt = None
            writer = info.context
            if stored is not None:
                if (day, run_id) != stored[:2]:
                    raise ValueError("judge_feedback needs the matching stored date and run")
                attempt = stored[2]
            elif isinstance(writer, WriterIdentity):
                if run_id != writer.run_id:
                    raise ValueError("judge_feedback needs the matching writer run")
                attempt = writer.attempt
            hint.check_evidence_through(date=day, run_id=run_id, attempt=attempt)
        except ValueError:
            if stored is None:
                raise
            LOG.warning(
                "threshold-history ignored invalid judge_feedback date=%s run=%s attempt=%s",
                *stored,
            )
            return None
        return value

    def _checked_draw_sampling(self, info: ValidationInfo) -> ContentSimilarityDrawSampling | None:
        draw = None if self.draw_sampling is None else read_diagnostic_text(
            self.draw_sampling, column="draw_sampling", model=ContentSimilarityDrawSampling
        )
        if draw is not None:
            if (draw.date, draw.run_id) != (self.date, self.run_id):
                raise ValueError("draw_sampling date and run_id must match threshold-history")
            matches = _stored_attempt(info)
            if matches is not None and draw.key() != matches:
                raise ValueError("draw_sampling must match the stored date, run and attempt")
            if self.pairs_drawn is not None and self.pairs_drawn > draw.pair_budget:
                raise ValueError("pairs_drawn cannot exceed the declared pair_budget")
        if self.merge_floor_support is not None:
            if draw is None:
                raise ValueError("merge_floor_support requires matching draw_sampling")
            support = read_diagnostic_text(
                self.merge_floor_support, column="merge_floor_support", model=MergeFloorSupport
            )
            if support.first_date is not None:
                span = (
                    calendar_date.fromisoformat(self.date)
                    - calendar_date.fromisoformat(support.first_date)
                )
                if support.nights_used > span.days + 1:
                    raise ValueError("merge_floor_support nights must fit its UTC date span")
        return draw

    @model_validator(mode="after")
    def _sample_readings_match_the_draw_and_returns(self, info: ValidationInfo) -> Self:
        draw = self._checked_draw_sampling(info)
        at_recall_90 = (
            self.sample_precision_at_recall_90,
            self.sample_recall_90_cutoff,
            self.sample_recall_at_recall_90_cutoff,
        )
        tp, fp, fn, tn = self.sample_tp, self.sample_fp, self.sample_fn, self.sample_tn
        if self.sample_status is not SampleStatus.MEASURED:
            dependent = (
                self.pairs_returned,
                self.slice_outcomes,
                self.evaluated_cutoff,
                tp,
                fp,
                fn,
                tn,
                self.sample_precision,
                self.sample_recall,
                self.upper_cutoff_false_match_share,
                self.upper_cutoff_sample_size,
                self.upper_cutoff_brier_score,
                self.cutoff_brier_score,
                self.sample_f0_5,
                self.sample_average_precision,
                *at_recall_90,
            )
            if any(value is not None for value in dependent) or (
                self.pairs_drawn is not None and self.sample_status is None
            ):
                raise ValueError(
                    "sample_status must match the evidence; only measured joins "
                    "carry returned counts, outcomes or scores"
                )
            return self
        if self.pairs_drawn is None or self.pairs_returned is None or self.slice_outcomes is None:
            raise ValueError("measured sample_status requires drawn and returned counts and slices")
        if self.evaluated_cutoff is None or tp is None or fp is None or fn is None or tn is None:
            raise ValueError("a measured sample needs the cutoff and all four confusion counts")
        slices = read_diagnostic_text(
            self.slice_outcomes, column="slice_outcomes", model=SliceOutcomes
        ).slices
        if (
            self.pairs_returned > self.pairs_drawn
            or self.pairs_drawn != sum(section.drawn for section in slices)
            or self.pairs_returned != sum(section.returned for section in slices)
        ):
            raise ValueError("slice_outcomes must account for the drawn and returned totals")
        if draw is not None:
            declared = {(section.bucket, section.low, section.high) for section in draw.slices}
            if any((part.bucket, part.low, part.high) not in declared for part in slices):
                raise ValueError("every drawn slice must match the declared draw_sampling grid")
        if tp + fn != sum(section.yes for section in slices) or (
            fp + tn != sum(section.no for section in slices)
        ):
            raise ValueError("sample confusion counts must exhaust the slices' YES and NO totals")
        if sum(value is not None for value in at_recall_90) not in (0, len(at_recall_90)):
            raise ValueError("precision at 90% recall needs its cutoff and achieved recall")
        upper_size = self.upper_cutoff_sample_size
        if upper_size is not None and upper_size > tp + fp + fn + tn:
            raise ValueError("upper_cutoff_sample_size cannot exceed the binary sample")
        for support, readings in (
            (tp + fp, (self.sample_precision,)),
            (tp + fn, (self.sample_recall, self.sample_average_precision, *at_recall_90)),
            (tp + fp + fn, (self.sample_f0_5,)),
            (tp + fp + fn + tn, (self.cutoff_brier_score, self.upper_cutoff_brier_score)),
            (upper_size, (self.upper_cutoff_false_match_share,)),
        ):
            if not support and any(value is not None for value in readings):
                raise ValueError("sample scores without supporting pairs must be null")
        return self

    @model_validator(mode="after")
    def _drift_readings_match_the_pool_and_baseline(self) -> Self:
        status = self.score_drift_status
        distances = (self.score_psi, self.score_wasserstein_distance, self.score_ks_distance)
        if status is None or status is ScoreDriftStatus.NO_HISTOGRAM:
            if self.score_pool_histogram is not None or self.score_drift_baseline is not None:
                raise ValueError("score_drift_status needs a pool status when evidence is present")
        elif self.score_pool_histogram is None:
            raise ValueError("this score_drift_status requires a score_pool_histogram")
        else:
            pool = read_diagnostic_text(
                self.score_pool_histogram, column="score_pool_histogram", model=ScorePoolHistogram
            )
            if (status is ScoreDriftStatus.EMPTY_POOL) != (not any(pool.counts)):
                raise ValueError("empty_pool must match the histogram's total")
            if self.score_drift_baseline is not None:
                baseline = read_diagnostic_text(
                    self.score_drift_baseline,
                    column="score_drift_baseline",
                    model=ScoreDriftBaseline,
                )
                if any(source.date >= self.date for source in baseline.sources):
                    raise ValueError("score drift baseline sources must precede the digest date")
                if baseline.share_floor >= 1 / len(pool.counts):
                    raise ValueError("baseline share_floor must be below one bin's uniform share")
                ready = len(baseline.sources) == baseline.required_days
                if (status is ScoreDriftStatus.MEASURED and not ready) or (
                    status is ScoreDriftStatus.INSUFFICIENT_BASELINE and ready
                ):
                    raise ValueError("score_drift_status must match baseline source coverage")
            elif status is not ScoreDriftStatus.EMPTY_POOL:
                raise ValueError("score_drift_status needs baseline evidence for a nonempty pool")
        measured = status is ScoreDriftStatus.MEASURED
        if any((value is not None) != measured for value in distances):
            raise ValueError("all three drift distances are present exactly for measured drift")
        return self

    @model_validator(mode="after")
    def _calibration_readings_name_their_fit_and_cohort(self) -> Self:
        if self.upper_fit_evidence is not None:
            fit = read_diagnostic_text(
                self.upper_fit_evidence, column="upper_fit_evidence", model=UpperFitEvidence
            )
            if self.upper_curve_intercept is None or (
                len(fit.pair_keys) != self.upper_usable_pairs_used
            ):
                raise ValueError("upper_fit_evidence must match the curve and its usable pairs")

        status = self.judge_probability_status
        has_source = status in {
            JudgeProbabilityStatus.MEASURED,
            JudgeProbabilityStatus.NO_ELIGIBLE_PAIRS,
        }
        if (self.judge_probability_evidence is not None) != has_source:
            raise ValueError("judge_probability_evidence needs a status with a reference fit")
        measured = status is JudgeProbabilityStatus.MEASURED
        if self.judge_probability_evidence is not None:
            reference = read_diagnostic_text(
                self.judge_probability_evidence,
                column="judge_probability_evidence",
                model=JudgeProbabilityEvidence,
            )
            if reference.source_date >= self.date or reference.source_run_id == self.run_id:
                raise ValueError("the reference fit needs an earlier digest and another run")
            if (reference.pairs > 0) != measured:
                raise ValueError("judge_probability_status must match the evaluation pair count")
        scores = (
            self.judge_probability_brier_score,
            self.judge_probability_baseline_brier_score,
            self.judge_probability_ece,
        )
        if any((score is not None) != measured for score in scores):
            raise ValueError("both Brier scores and ECE are present only for measured probability")
        return self

    @model_validator(mode="after")
    def _canary_readings_match_the_expected_pairs(self) -> Self:
        if self.canary_expectations is None:
            if self.canary_kappa_pairs is not None or self.canary_kappa is not None:
                raise ValueError("canary kappa readings need canary_expectations")
            return self
        expected = read_diagnostic_text(
            self.canary_expectations, column="canary_expectations", model=CanaryExpectations
        ).root
        answers = json.loads(self.canary_answers) if self.canary_answers is not None else {}
        agreed = [
            answers[key][0]
            for key in expected
            if key in answers and answers[key][0] is not None and answers[key][0] == answers[key][1]
        ]
        if self.canary_kappa_pairs != len(agreed):
            raise ValueError("canary_kappa_pairs must count expected pairs with agreeing answers")
        if self.canary_kappa is not None and (
            len(agreed) != len(expected) or len(set(agreed).union(expected.values())) == 1
        ):
            raise ValueError("canary_kappa needs complete agreeing answers and nonzero denominator")
        return self

    @model_validator(mode="after")
    def _decision_strata_readings_match_their_evidence(self) -> Self:
        if self.decision_strata_outcomes is None:
            if (
                self.estimated_false_merge_rate is not None
                or self.estimated_missed_merge_rate is not None
            ):
                raise ValueError(
                    "estimated merge error rates require decision_strata_outcomes evidence"
                )
            return self
        read_diagnostic_text(
            self.decision_strata_outcomes,
            column="decision_strata_outcomes",
            model=DecisionStrataOutcomes,
        )
        return self
