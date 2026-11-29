"""What Judge feedback can this exact settlement safely leave for a future draw?"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import asdict, dataclass, replace
from decimal import Decimal
from itertools import pairwise
from pathlib import Path

from pydantic import ValidationError

from idhazh import ledger
from idhazh.content_similarity_judge.exact_attempts import (
    AttemptKey,
    invocation_order,
    stored_attempt,
)
from idhazh.content_similarity_judge.feedback_evidence import (
    EvidenceUnavailableError,
    ProposalEvidence,
    VerdictBatch,
    advice_review,
    fit_pull,
    verify_proposal,
)
from idhazh.content_similarity_judge.ledger_reads import ReviewDays
from idhazh.contracts.knobs.content_similarity_judge import ContentSimilarityJudgeConfig
from idhazh.contracts.story_similarity_diagnostics import UpperFitMeaningStamp, read_diagnostic_text
from idhazh.contracts.story_similarity_draw_sampling import (
    ContentSimilarityDrawSampling,
    DrawSlice,
    ScoreInterval,
)
from idhazh.contracts.story_similarity_judge_feedback import (
    BoundChecking,
    BoundHold,
    BoundRecommendation,
    BoundResult,
    FrozenBoundProposal,
    JudgeFeedback,
)
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.similarity.threshold_advice import (
    AdviceInputs,
    BoundDecision,
    ScoreGap,
    advice_inputs,
    advise_bound,
    bound_at,
    compatible_bounds,
)
from idhazh.similarity.threshold_evidence import Side, evidence_days

LOG = logging.getLogger("idhazh")

type _Pair = StorySimilarityPairVerdict
type _History = StorySimilarityThresholdHistoryRow


def _prior_batches(
    rows: Sequence[ledger.StoredRow[_Pair]], *, current: VerdictBatch,
) -> tuple[VerdictBatch, ...]:
    grouped: dict[AttemptKey, list[_Pair]] = {}
    for held in rows:
        if held.day < current.attempt.date:
            grouped.setdefault(stored_attempt(held), []).append(held.row)
    try:
        return tuple(VerdictBatch.of(key, batch) for key, batch in grouped.items())
    except ValueError as error:
        raise EvidenceUnavailableError("feedback_evidence_unavailable") from error


def _gap_in_draw(gap: ScoreGap | None, sampling: ContentSimilarityDrawSampling) -> DrawSlice | None:
    if gap is None or not -1 <= gap.low < gap.high <= 1:
        return None
    centre = (Decimal(str(gap.low)) + Decimal(str(gap.high))) / 2
    bucket = next(
        one.bucket for one in sampling.slices
        if Decimal(str(one.low)) <= centre < Decimal(str(one.high))
    )
    return DrawSlice(bucket=bucket, low=gap.low, high=gap.high)


@dataclass(frozen=True, slots=True)
class _BoundCheck:
    decision: BoundDecision
    batches: tuple[VerdictBatch, ...]
    evidence: ProposalEvidence | None = None

    def receipt(
        self, decision: BoundDecision, *, sampling: ContentSimilarityDrawSampling,
        stamp: UpperFitMeaningStamp | None, temperature: float | None,
        config: ContentSimilarityJudgeConfig,
    ) -> BoundResult:
        advice = decision.advice
        gap = _gap_in_draw(advice.gap, sampling)
        if decision.frozen is None:
            assert advice.reason is not None
            return BoundHold(
                status="hold", reference=advice.reference, target_yes_share=advice.target_yes_share,
                unresolved_interval=gap, reason=advice.reason,
                evidence_attempts=tuple(batch.attempt for batch in self.batches),
            )
        frozen = decision.frozen
        assert self.evidence is not None and stamp is not None and temperature is not None
        assert advice.candidate is not None
        intervals = tuple(sorted(frozen.intervals))
        proposal = FrozenBoundProposal(
            candidate=advice.candidate,
            affected_intervals=tuple(ScoreInterval(low=low, high=high) for low, high in intervals),
            discovery_attempts=tuple(batch.attempt for batch in self.evidence.discovery),
            proposal_attempt=self.evidence.discovery[-1].attempt,
            confirmation_attempts=tuple(batch.attempt for batch in self.evidence.confirmations),
            evidence_sha256=self.evidence.digest(
                side=advice.side, bound=advice, intervals=intervals,
                stamp=stamp, temperature=temperature, config=config,
            ),
        )
        if advice.status == "recommend":
            return BoundRecommendation(
                status="recommend", reference=advice.reference,
                target_yes_share=advice.target_yes_share,
                proposal=proposal,
            )
        return BoundChecking(
            status="checking", reference=advice.reference, target_yes_share=advice.target_yes_share,
            proposal=proposal,
        )


@dataclass(frozen=True, slots=True)
class _FeedbackReview:
    state_dir: Path
    days: ReviewDays
    row: _History
    sampling: ContentSimilarityDrawSampling
    current: VerdictBatch
    config: ContentSimilarityJudgeConfig
    inputs: AdviceInputs
    prior: tuple[VerdictBatch, ...]
    stamp: UpperFitMeaningStamp | None
    temperature: float | None

    def hold(self, side: Side, reason: str) -> _BoundCheck:
        bound = bound_at(side, self.inputs.review, config=self.config)
        return _BoundCheck(BoundDecision(replace(bound, reason=reason)), (self.current,))

    def check(
        self, side: Side, previous: JudgeFeedback | None, *, same_digest: bool,
    ) -> _BoundCheck:
        if previous is not None:
            saved = previous.lower if side == "lower" else previous.upper
            if saved.status == "checking" or (saved.status == "recommend" and same_digest):
                return self._check_frozen(side, saved, previous)
        return self._discover(side)

    def _discover(self, side: Side) -> _BoundCheck:
        if self.stamp is None:
            reason = (
                "incomplete_reading_identity" if self.inputs.reading is not None
                else self.inputs.missing_reading_reason
            )
            return self.hold(side, reason)
        pull = fit_pull(self.row, side)
        decision = advise_bound(side, self.inputs, config=self.config, pull=pull)
        measured = decision.advice.evidence
        assert measured is not None
        first = evidence_days(self.current.attempt.date, window_nights=measured.window_nights)[0]
        batches = (*(batch for batch in self.prior if batch.attempt.date >= first), self.current)
        if any(
            left.attempt.date > right.attempt.date
            or invocation_order(left.attempt.key()) > invocation_order(right.attempt.key())
            for left, right in pairwise(batches)
        ):
            return self.hold(side, "feedback_attempt_order_unavailable")
        return _BoundCheck(decision, batches, ProposalEvidence(batches, (), self.sampling, pull))

    def _check_frozen(
        self, side: Side, saved: BoundChecking | BoundRecommendation, previous: JudgeFeedback,
    ) -> _BoundCheck:
        bound = bound_at(side, self.inputs.review, config=self.config)
        if saved.reference != bound.reference:
            return self.hold(side, "confirmation_reference_changed")
        if saved.target_yes_share != bound.target_yes_share:
            return self.hold(side, "confirmation_target_changed")
        if self.stamp is None or self.temperature is None or (
            self.stamp, self.temperature
        ) != (previous.meaning_stamp, previous.judge_temperature):
            return self.hold(side, "confirmation_reading_changed")

        try:
            evidence, restored = verify_proposal(
                self.state_dir, saved, days=self.days.pair_verdicts, current=self.current,
                current_row=self.row, current_sampling=self.sampling, bound=bound,
                stamp=self.stamp, temperature=self.temperature, config=self.config,
            )
        except EvidenceUnavailableError as error:
            return self.hold(side, str(error))
        prior = (*evidence.discovery, *evidence.confirmations)
        if self.current.attempt.date == restored.advice.supported_dates[-1]:
            # A different attempt of the same digest cannot replace or count as that confirmation.
            decision = BoundDecision(replace(restored.advice, status=saved.status), restored)
            return _BoundCheck(decision, prior, evidence)
        decision = advise_bound(
            side,
            advice_inputs(advice_review(self.sampling, self.current, prior), config=self.config),
            config=self.config, previous=restored,
        )
        if decision.frozen is None:
            if decision.advice.reason != "confirmation_unsupported_slice":
                # The engine can name a synthetic gap on an expired chain. It did not measure one.
                decision = BoundDecision(replace(decision.advice, gap=None))
            return _BoundCheck(decision, (*prior, self.current))
        updated = evidence.append(self.current)
        return _BoundCheck(decision, (*prior, self.current), updated)


def settle_feedback(
    state_dir: Path, *, days: ReviewDays, sampling: ContentSimilarityDrawSampling,
    row: _History, returned: tuple[_Pair, ...] | None,
    pair_rows: Sequence[ledger.StoredRow[_Pair]], history: Sequence[ledger.StoredRow[_History]],
    complete: bool, config: ContentSimilarityJudgeConfig,
) -> JudgeFeedback:
    """Write holds or frozen advice from this attempt; never borrow this digest's prior returns."""
    current = VerdictBatch.of(sampling.key(), returned or ())
    # Name the newest settled source, even if it has no usable hint. A same-digest receipt
    # takes precedence over yesterday's so a retry cannot re-open a completed check.
    latest = history[-1] if history else None
    previous = None
    same_digest = False
    reason = (
        "exact_returns_unavailable" if returned is None
        else "feedback_window_unavailable" if not complete else None
    )
    if latest is not None and reason is None:
        key = stored_attempt(latest)
        if invocation_order(key) > invocation_order(current.attempt.key()):
            reason = "feedback_source_future"
        elif latest.row.judge_feedback is not None:
            previous = read_diagnostic_text(
                latest.row.judge_feedback, column="judge_feedback", model=JudgeFeedback,
            )
            same_digest = key[0] == sampling.date

    prior: tuple[VerdictBatch, ...] = ()
    if reason is None:
        try:
            prior = _prior_batches(pair_rows, current=current)
        except EvidenceUnavailableError as error:
            reason = str(error)
    inputs = advice_inputs(advice_review(sampling, current, prior), config=config)
    stamp, temperature = None, None
    if inputs.reading is not None:
        try:
            stamp = UpperFitMeaningStamp.model_validate(asdict(inputs.reading[0]))
        except ValidationError:
            pass  # The bound records incomplete_reading_identity instead of a partial stamp.
        else:
            temperature = inputs.reading[1]
    review = _FeedbackReview(
        state_dir, days, row, sampling, current, config, inputs, prior, stamp, temperature,
    )
    if reason is None:
        lower = review.check("lower", previous, same_digest=same_digest)
        upper = review.check("upper", previous, same_digest=same_digest)
    else:
        lower, upper = review.hold("lower", reason), review.hold("upper", reason)
    checked = compatible_bounds(inputs.review, lower.decision, upper.decision, config=config)
    feedback = JudgeFeedback(
        version=JudgeFeedback.schema_version(), meaning_stamp=stamp, judge_temperature=temperature,
        lower=lower.receipt(
            checked.lower, sampling=sampling, stamp=stamp, temperature=temperature, config=config,
        ),
        upper=upper.receipt(
            checked.upper, sampling=sampling, stamp=stamp, temperature=temperature, config=config,
        ),
    )
    LOG.info(
        "review-thresholds Judge feedback date=%s run=%s attempt=%s lower=%s upper=%s",
        *sampling.key(),
        feedback.lower.reason if feedback.lower.status == "hold" else feedback.lower.status,
        feedback.upper.reason if feedback.upper.status == "hold" else feedback.upper.status,
    )
    return feedback
