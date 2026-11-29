"""How does bound advice compare with saved live decisions on exact Council attempts?"""

from __future__ import annotations

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from itertools import pairwise
from pathlib import Path

from idhazh import ledger
from idhazh.contracts.base import RUN_ID_PATTERN
from idhazh.contracts.knobs.content_similarity_judge import ContentSimilarityJudgeConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_similarity_pair_verdict import (
    RECOMPUTED_TOLERANCE,
    StorySimilarityPairVerdict,
)
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
    ThresholdHoldReason,
)
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.similarity.threshold_advice import (
    AdviceReview,
    BoundAdvice,
    ThresholdAdvice,
    advise_thresholds,
)
from idhazh.similarity.threshold_evidence import Side, evidence_days
from idhazh.similarity.thresholds_in_force import council_run_order, lookback_days

type _Pair = StorySimilarityPairVerdict
type _History = StorySimilarityThresholdHistoryRow


@dataclass(frozen=True, slots=True)
class ReplayAttempt:
    date: str
    run_id: str
    attempt: int

    def __post_init__(self) -> None:
        if date.fromisoformat(self.date).isoformat() != self.date:
            raise ValueError("the reviewed digest date must be YYYY-MM-DD UTC")
        if not re.fullmatch(RUN_ID_PATTERN, self.run_id):
            raise ValueError("a Council run ID must be YYYY-MM-DD-number")
        opened, _ = council_run_order(self.run_id)
        if date.fromisoformat(opened).isoformat() != opened or opened < self.date:
            raise ValueError("a Council run cannot open before the UTC digest it reviews")
        if self.attempt < 1:
            raise ValueError("an attempt must be positive")


@dataclass(frozen=True, slots=True)
class _AttemptRows[C: _Pair | _History]:
    rows: tuple[C, ...]
    written_at_ms: int | None = None


def _read_attempts[C: _Pair | _History](
    state_dir: Path, which: LedgerName, attempts: Sequence[ReplayAttempt], *, model: type[C],
) -> dict[ReplayAttempt, _AttemptRows[C]]:
    """Read only the named UTC days, selecting exact raw identities before settlement.

    Settled rows alone could hide a superseded attempt. Use the compact door
    only for named attempts not in raw and do not infer missing attempt IDs.
    """
    wanted = {(key.date, key.run_id, key.attempt): key for key in attempts}
    loaded: dict[ReplayAttempt, _AttemptRows[C]] = {}
    for day in sorted({key.date for key in attempts}):
        raw: dict[ReplayAttempt, list[ledger.RawFile]] = {}
        for held in ledger.read_day_files(state_dir, which, day):
            identity = held.envelope.identity
            key = wanted.get((day, identity.run_id, identity.attempt))
            if key is not None:
                raw.setdefault(key, []).append(held)
        for key, files in raw.items():
            batches = [ledger.load_stored([held.path], model=model) for held in files]
            for batch in batches:
                if any(
                    (entry.day, entry.identity.run_id, entry.identity.attempt)
                    != (key.date, key.run_id, key.attempt) or entry.identity.ledger != which
                    for entry in batch
                ):
                    raise ValueError(
                        f"{which.value} row identity differs from its raw attempt: {key}"
                    )
            settled = ledger.settle_rows(batches, ledger.door_key(which))
            loaded[key] = _AttemptRows(
                tuple(entry.row for entry in settled), files[-1].envelope.written_at_ms,
            )
    remaining = set(attempts) - loaded.keys()
    if not remaining:
        return loaded
    status = LedgerReadStatus()
    packed: dict[ReplayAttempt, list[C]] = {}
    for entry in ledger.load_stored_days(
        state_dir, which, {key.date for key in remaining}, model=model, packed_only=True,
        read_status=status,
    ):
        key = wanted.get((entry.day, entry.identity.run_id, entry.identity.attempt))
        if key is not None and key in remaining and isinstance(entry.row, model):
            packed.setdefault(key, []).append(entry.row)
    if not status.complete:
        raise ValueError(f"{which.value} has unreadable or lost required partitions")
    loaded.update({key: _AttemptRows(tuple(rows)) for key, rows in packed.items()})
    return loaded


@dataclass(frozen=True, slots=True)
class SavedReview:
    attempt: ReplayAttempt
    history: _History
    returned: tuple[_Pair, ...]
    lower_reference: float


def _check_order(attempts: Sequence[ReplayAttempt]) -> None:
    if not attempts or len(set(attempts)) != len(attempts):
        raise ValueError("name at least one exact attempt and do not repeat it")
    for first, later in pairwise(attempts):
        if first.date > later.date or (
            council_run_order(first.run_id), first.attempt
        ) > (council_run_order(later.run_id), later.attempt):
            raise ValueError("attempts must be in UTC digest and Council run order")


def read_saved_reviews(
    state_dir: Path, attempts: Sequence[ReplayAttempt],
) -> tuple[SavedReview, ...]:
    """Read a frozen state root, refusing missing or substituted exact evidence."""
    _check_order(attempts)
    if not state_dir.is_dir():
        raise ValueError("the named frozen state root is not a directory")
    histories = _read_attempts(
        state_dir, LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY, attempts,
        model=StorySimilarityThresholdHistoryRow,
    )
    verdicts = _read_attempts(
        state_dir, LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS, attempts,
        model=StorySimilarityPairVerdict,
    )
    reviews: list[SavedReview] = []
    last_written = 0
    for key in attempts:
        saved = histories.get(key)
        if saved is None or len(saved.rows) != 1:
            raise ValueError(f"expected one exact saved threshold-history row: {key}")
        history = saved.rows[0]
        if (history.date, history.run_id) != (key.date, key.run_id):
            raise ValueError(f"threshold-history payload does not name its attempt: {key}")
        pairs = verdicts.get(key)
        rows = () if pairs is None else pairs.rows
        if saved.written_at_ms is not None:
            if saved.written_at_ms < last_written:
                raise ValueError(f"raw settlements are out of UTC write order: {key}")
            if pairs is not None and pairs.written_at_ms is not None and (
                pairs.written_at_ms > saved.written_at_ms
            ):
                raise ValueError(f"pair verdicts were written after the selected settlement: {key}")
            last_written = saved.written_at_ms
        if (history.pairs_returned is not None and history.pairs_returned != len(rows)) or (
            not rows and history.pairs_returned != 0
        ):
            raise ValueError(f"exact saved pair verdicts are missing or incomplete: {key}")
        lower = rows[0].lower_threshold_in_force if rows else history.lower_threshold_before
        if any(row.lower_threshold_in_force != lower for row in rows) or not math.isclose(
            lower, history.lower_threshold_before, rel_tol=0.0, abs_tol=RECOMPUTED_TOLERANCE,
        ):
            raise ValueError(f"lower sampling references disagree on the exact attempt: {key}")
        reviews.append(SavedReview(key, history, rows, lower))
    return tuple(reviews)


@dataclass(frozen=True, slots=True)
class LiveDecision:
    before: float
    after: float
    target_yes_share: float
    usable_pairs: int
    first_evidence_date: str | None
    estimate: float | None
    held_because: ThresholdHoldReason


def _saved_live_decision(row: _History, side: Side) -> LiveDecision:
    return LiveDecision(
        before=getattr(row, f"{side}_threshold_before"),
        after=getattr(row, f"{side}_threshold_after"),
        target_yes_share=getattr(row, f"{side}_share_level"),
        usable_pairs=getattr(row, f"{side}_usable_pairs_used"),
        first_evidence_date=getattr(row, f"{side}_window_first_date"),
        estimate=getattr(row, f"{side}_estimate"),
        held_because=getattr(row, f"{side}_held_because"),
    )


@dataclass(frozen=True, slots=True)
class BoundComparison:
    advice: BoundAdvice
    live: LiveDecision


@dataclass(frozen=True, slots=True)
class ReviewedAttempt:
    attempt: ReplayAttempt
    returned_pairs: int
    lower: BoundComparison
    upper: BoundComparison


@dataclass(frozen=True, slots=True)
class MovementSummary:
    actions: int
    first_action: ReplayAttempt | None
    utc_days_from_first_review: int | None
    reversals: tuple[ReplayAttempt, ...]


def _movement_summary(
    changes: Sequence[tuple[ReplayAttempt, float]], *, first_review: str,
) -> MovementSummary:
    moves = [(key, gap) for key, gap in changes if gap != 0.0]
    first = moves[0][0] if moves else None
    start = date.fromisoformat(first_review)
    elapsed = None if first is None else (date.fromisoformat(first.date) - start).days
    return MovementSummary(
        len(moves), first, elapsed,
        tuple(later for (_, gap), (later, change) in pairwise(moves) if (gap > 0) != (change > 0)),
    )


def _compare_movement(reviews: Sequence[ReviewedAttempt], side: Side) -> dict[str, MovementSummary]:
    recorded: list[tuple[ReplayAttempt, float]] = []
    replayed: list[tuple[ReplayAttempt, float]] = []
    for review in reviews:
        bound: BoundComparison = getattr(review, side)
        recorded.append((review.attempt, bound.live.after - bound.live.before))
        candidate = bound.advice.candidate
        if bound.advice.status == "recommend" and candidate is not None:
            replayed.append((review.attempt, candidate - bound.advice.reference))
    first = reviews[0].attempt.date
    return {
        "confirmed_advice": _movement_summary(replayed, first_review=first),
        "recorded_live_moves": _movement_summary(recorded, first_review=first),
    }


@dataclass(frozen=True, slots=True)
class AdviceReplay:
    config_version: str
    upper_reference_source: str
    live_count_gate_under_selected_config: int
    consecutive_dates_required: int
    reviews: tuple[ReviewedAttempt, ...]
    movement: dict[Side, dict[str, MovementSummary]]


def replay_saved_reviews(
    saved: Sequence[SavedReview], *, config: ContentSimilarityJudgeConfig,
    legacy_upper_reference: float,
) -> AdviceReplay:
    """Use only the ordered prefix, never later repairs or a different attempt of today's digest."""
    _check_order([review.attempt for review in saved])
    if not -1.0 <= legacy_upper_reference <= 1.0:
        raise ValueError("the explicit legacy upper reference must be a finite score from -1 to 1")
    known: dict[str, SavedReview] = {}
    reviews: list[ReviewedAttempt] = []
    previous: ThresholdAdvice | None = None
    rules = config.thresholds
    for one in saved:
        day = one.attempt.date
        days = evidence_days(day, window_nights=rules.effective_max_window_nights)
        prior = tuple(row for key in days[:-1] if key in known for row in known[key].returned)
        history = tuple(
            known[key].history
            for key in lookback_days(day, within_days=rules.pull_window_nights) if key in known
        )
        previous = advise_thresholds(
            AdviceReview(
                day, one.lower_reference, legacy_upper_reference, one.returned, prior, history,
            ),
            config=config, previous=previous,
        )
        reviews.append(ReviewedAttempt(
            one.attempt, len(one.returned),
            BoundComparison(previous.lower.advice, _saved_live_decision(one.history, "lower")),
            BoundComparison(previous.upper.advice, _saved_live_decision(one.history, "upper")),
        ))
        known[day] = one
    return AdviceReplay(
        config.version, "explicit_legacy_reference", rules.minimum_usable_pairs,
        rules.nights_running_required, tuple(reviews),
        {
            "lower": _compare_movement(reviews, "lower"),
            "upper": _compare_movement(reviews, "upper"),
        },
    )
