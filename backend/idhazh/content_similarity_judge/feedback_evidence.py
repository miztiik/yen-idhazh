"""What exact replay inputs prove a frozen Judge proposal can be checked again?"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh.content_similarity_judge.exact_attempts import AttemptKey, read_attempts
from idhazh.contracts.base import StalePayloadError, canonical_json, derive_text_digest
from idhazh.contracts.knobs.content_similarity_judge import ContentSimilarityJudgeConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_similarity_diagnostics import UpperFitMeaningStamp, read_diagnostic_text
from idhazh.contracts.story_similarity_draw_sampling import (
    ContentSimilarityDrawSampling,
    DrawAttempt,
)
from idhazh.contracts.story_similarity_judge_feedback import (
    BoundChecking,
    BoundRecommendation,
    FrozenBoundProposal,
    JudgeFeedback,
)
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.similarity.draw_verification import index_rows
from idhazh.similarity.threshold_advice import (
    AdviceReview,
    BoundAdvice,
    FrozenAdvice,
    advice_inputs,
    advise_bound,
    restore_discovery,
)
from idhazh.similarity.threshold_evidence import Side

type _Pair = StorySimilarityPairVerdict
type _History = StorySimilarityThresholdHistoryRow
type _FrozenResult = BoundChecking | BoundRecommendation

# These are pair identities, the inputs to deduplication, grouping and the fit,
# and both returned verdicts. Unused token diagnostics and Parquet layout are not evidence.
_PAIR_CELLS: Final = {
    "date", "run_id", "work_part_index", "pair_key", "left_url_key", "right_url_key",
    "similarity_score", "headline", "verdict", "verdict_swapped", "readings_agree",
    "judge_model", "prompt_digest", "grammar_digest", "scorer_model",
    "cosine_weight", "judge_policy_version", "judge_temperature",
}


class EvidenceUnavailableError(ValueError):
    """A frozen check cannot proceed; the message is a closed hold reason."""


@dataclass(frozen=True, slots=True)
class VerdictBatch:
    attempt: DrawAttempt
    rows: tuple[_Pair, ...]

    @classmethod
    def of(cls, key: AttemptKey, rows: Sequence[_Pair]) -> VerdictBatch:
        day, run_id, attempt = key
        by_key = index_rows(rows, date=day, run_id=run_id, source="feedback")
        # A batch cannot have two readings of one pair. Its physical row order is immaterial.
        return cls(
            DrawAttempt(date=day, run_id=run_id, attempt=attempt),
            tuple(by_key[pair] for pair in sorted(by_key)),
        )

    def projection(self) -> dict[str, object]:
        return {
            "attempt": self.attempt.model_dump(mode="json"),
            "rows": [row.model_dump(mode="json", include=_PAIR_CELLS) for row in self.rows],
        }


def advice_review(
    sampling: ContentSimilarityDrawSampling, current: VerdictBatch, prior: Sequence[VerdictBatch],
) -> AdviceReview:
    return AdviceReview(
        current.attempt.date, sampling.lower_threshold, sampling.merge_floor, current.rows,
        tuple(row for batch in prior for row in batch.rows),
    )


def fit_pull(row: _History, side: Side) -> float:
    return row.lower_pull_centre if side == "lower" else row.upper_pull_centre


@dataclass(frozen=True, slots=True)
class ProposalEvidence:
    discovery: tuple[VerdictBatch, ...]
    confirmations: tuple[VerdictBatch, ...]
    sampling: ContentSimilarityDrawSampling
    pull: float

    def digest(
        self, *, side: Side, bound: BoundAdvice, intervals: tuple[tuple[float, float], ...],
        stamp: UpperFitMeaningStamp, temperature: float, config: ContentSimilarityJudgeConfig,
    ) -> str:
        """Bind precisely the recipe and inputs already used, not later fit history."""
        return derive_text_digest(canonical_json({
            "version": JudgeFeedback.schema_version(),
            "bound": side,
            "reference": bound.reference,
            "target_yes_share": bound.target_yes_share,
            "candidate": bound.candidate,
            "affected_intervals": intervals,
            "meaning_stamp": stamp.model_dump(mode="json"),
            "judge_temperature": temperature,
            "references": [self.sampling.lower_threshold, self.sampling.merge_floor],
            "fit_pull": self.pull,
            "thresholds": config.thresholds.model_dump(
                mode="json", exclude={"lower_start", "upper_start", "minimum_usable_pairs"},
            ),
            "slice_width": config.draw.slice_width,
            "thin_band_half_width": config.draw.thin_band_half_width,
            "discovery": [batch.projection() for batch in self.discovery],
            "confirmations": [batch.projection() for batch in self.confirmations],
        }))

    def append(self, current: VerdictBatch) -> ProposalEvidence:
        return ProposalEvidence(
            self.discovery, (*self.confirmations, current), self.sampling, self.pull,
        )


def _read_evidence(
    state_dir: Path, proposal: FrozenBoundProposal, *, days: Sequence[str], side: Side,
    current: VerdictBatch, current_row: _History, current_sampling: ContentSimilarityDrawSampling,
) -> ProposalEvidence:
    refs = (*proposal.discovery_attempts, *proposal.confirmation_attempts)
    if any(source.date not in days for source in refs):
        raise EvidenceUnavailableError("confirmation_evidence_outside_window")

    key = proposal.proposal_attempt.key()
    current_key = current.attempt.key()
    try:
        saved = read_attempts(
            state_dir, LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS,
            {source.key() for source in refs} - {current_key}, model=StorySimilarityPairVerdict,
        )
        batches = {key: VerdictBatch.of(key, batch.rows) for key, batch in saved.items()}
        batches[current_key] = current
        if any(source.key() not in batches or not batches[source.key()].rows for source in refs):
            raise EvidenceUnavailableError("confirmation_evidence_unavailable")
        if key == current_key:
            row, sampling = current_row, current_sampling
        else:
            histories = read_attempts(
                state_dir, LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY, [key],
                model=StorySimilarityThresholdHistoryRow,
            )
            history = histories.get(key)
            if history is None or len(history.rows) != 1 or history.rows[0].draw_sampling is None:
                raise EvidenceUnavailableError("confirmation_evidence_unavailable")
            row = history.rows[0]
            assert row.draw_sampling is not None
            sampling = read_diagnostic_text(
                row.draw_sampling, column="draw_sampling", model=ContentSimilarityDrawSampling,
            )
            if row.pairs_returned != len(batches[key].rows):
                raise EvidenceUnavailableError("confirmation_evidence_changed")
        if sampling.key() != key:
            raise EvidenceUnavailableError("confirmation_evidence_changed")
    except EvidenceUnavailableError:
        raise
    except (OSError, ValueError, StalePayloadError) as error:
        raise EvidenceUnavailableError("confirmation_evidence_unavailable") from error
    return ProposalEvidence(
        tuple(batches[source.key()] for source in proposal.discovery_attempts),
        tuple(batches[source.key()] for source in proposal.confirmation_attempts),
        sampling,
        fit_pull(row, side),
    )


def verify_proposal(
    state_dir: Path, result: _FrozenResult, *, days: Sequence[str], current: VerdictBatch,
    current_row: _History, current_sampling: ContentSimilarityDrawSampling, bound: BoundAdvice,
    stamp: UpperFitMeaningStamp, temperature: float, config: ContentSimilarityJudgeConfig,
) -> tuple[ProposalEvidence, FrozenAdvice]:
    """Recover exclusions from discovery, then reapply only the named confirmations."""
    proposal = result.proposal
    evidence = _read_evidence(
        state_dir, proposal, days=days, side=bound.side, current=current, current_row=current_row,
        current_sampling=current_sampling,
    )
    if (evidence.sampling.lower_threshold, evidence.sampling.merge_floor) != (
        current_sampling.lower_threshold, current_sampling.merge_floor,
    ):
        raise EvidenceUnavailableError("confirmation_reference_changed")
    frozen = BoundAdvice(
        bound.side, result.reference, result.target_yes_share, candidate=proposal.candidate,
    )
    intervals = tuple((one.low, one.high) for one in proposal.affected_intervals)
    if evidence.digest(
        side=bound.side, bound=frozen, intervals=intervals, stamp=stamp,
        temperature=temperature, config=config,
    ) != proposal.evidence_sha256:
        raise EvidenceUnavailableError("confirmation_evidence_changed")

    prior = list(evidence.discovery[:-1])
    discovery = advice_inputs(
        advice_review(evidence.sampling, evidence.discovery[-1], prior), config=config,
    )
    directed = intervals[::-1] if proposal.candidate < frozen.reference else intervals
    restored = restore_discovery(frozen, directed, discovery, config=config)
    if restored is None:
        raise EvidenceUnavailableError("confirmation_evidence_changed")
    prior.append(evidence.discovery[-1])
    for batch in evidence.confirmations:
        inputs = advice_inputs(advice_review(evidence.sampling, batch, prior), config=config)
        decision = advise_bound(bound.side, inputs, config=config, previous=restored)
        if decision.frozen is None:
            raise EvidenceUnavailableError("confirmation_evidence_changed")
        restored = decision.frozen
        prior.append(batch)
    if (len(restored.advice.supported_dates) >= config.thresholds.nights_running_required) != (
        result.status == "recommend"
    ):
        raise EvidenceUnavailableError("confirmation_evidence_changed")
    return evidence, restored
