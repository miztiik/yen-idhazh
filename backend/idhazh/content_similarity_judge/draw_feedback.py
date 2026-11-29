"""Which gaps on the latest settled prior digest may steer this draw?"""

from __future__ import annotations

from dataclasses import dataclass

from idhazh import config, ledger
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.content_similarity_judge.exact_attempts import invocation_order, stored_attempt
from idhazh.contracts.knobs.content_similarity_judge import ThresholdsConfig
from idhazh.contracts.story_similarity_diagnostics import UpperFitMeaningStamp, read_diagnostic_text
from idhazh.contracts.story_similarity_draw_sampling import (
    ContentSimilarityDrawSampling,
    DrawAttempt,
)
from idhazh.contracts.story_similarity_judge_feedback import JudgeFeedback
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.similarity.draw_allocation import FeedbackGap
from idhazh.similarity.stamps import ScorerStamp, judge_inputs


@dataclass(frozen=True, slots=True)
class DrawFeedback:
    reason: str
    source: DrawAttempt | None = None
    gaps: tuple[FeedbackGap, ...] = ()


def draw_feedback(
    latest: ledger.StoredRow[StorySimilarityThresholdHistoryRow] | None, *,
    complete: bool, sampling: ContentSimilarityDrawSampling, settings: config.Settings,
    scorer: ScorerStamp, rules: ThresholdsConfig,
) -> DrawFeedback:
    """Use only measured holds, never a frozen candidate or a fallback to an older digest."""
    if not complete:
        return DrawFeedback("feedback_window_unavailable")
    if latest is None:
        return DrawFeedback("no_prior_settlement")
    key = stored_attempt(latest)
    if key[0] >= sampling.date or invocation_order(key) > invocation_order(sampling.key()):
        return DrawFeedback("feedback_source_future")
    if latest.row.judge_feedback is None or latest.row.draw_sampling is None:
        return DrawFeedback("no_saved_feedback")
    saved = read_diagnostic_text(
        latest.row.judge_feedback, column="judge_feedback", model=JudgeFeedback,
    )
    source_draw = read_diagnostic_text(
        latest.row.draw_sampling, column="draw_sampling", model=ContentSimilarityDrawSampling,
    )
    references = (saved.lower.reference, saved.upper.reference)
    if source_draw.key() != key or references != (
        source_draw.lower_threshold, source_draw.merge_floor,
    ):
        return DrawFeedback("feedback_source_mismatch")
    if references != (sampling.lower_threshold, sampling.merge_floor):
        return DrawFeedback("feedback_reference_changed")

    gaps = tuple(
        (bound.unresolved_interval, reference)
        for bound, reference, target in (
            (saved.lower, sampling.lower_threshold, rules.lower_share_level),
            (saved.upper, sampling.merge_floor, rules.upper_share_level),
        )
        if bound.status == "hold" and bound.unresolved_interval is not None
        and bound.target_yes_share == target and bound.evidence_attempts
        and bound.evidence_attempts[-1].key() == key
    )
    if not gaps:
        return DrawFeedback("no_compatible_gap")
    judge = judge_inputs(judge_settings.load_runtime(settings.config_dir))
    if judge.judge_policy_version is None:
        return DrawFeedback("feedback_reading_changed")
    expected = UpperFitMeaningStamp(
        judge_model=judge.judge_model, prompt_digest=judge.prompt_digest,
        grammar_digest=judge.grammar_digest, scorer_model=scorer.scorer_model,
        cosine_weight=scorer.cosine_weight, judge_policy_version=judge.judge_policy_version,
    )
    if (saved.meaning_stamp, saved.judge_temperature) != (expected, judge.judge_temperature):
        return DrawFeedback("feedback_reading_changed")
    return DrawFeedback(
        "compatible_gap", DrawAttempt(date=key[0], run_id=key[1], attempt=key[2]), gaps,
    )
