"""Does saved Judge evidence support the same bounds after removing repeats and waiting a day?"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Final

import pytest
from support.judged_pairs import CONFIG_VERSIONS, a_judged_pair, a_night_of_pairs, a_verdict_file
from support.ledger import seed_compact_index, seed_compact_period, writer_identity
from support.paths import CONFIG_DIR
from support.threshold_nights import JUDGE, LOOKBACK

from idhazh import atomic_write, ledger
from idhazh.content_similarity_judge.exact_attempts import read_attempts
from idhazh.content_similarity_judge.replay_threshold_advice import (
    ReplayAttempt,
    read_saved_reviews,
    replay_saved_reviews,
)
from idhazh.contracts.base import ServerJob, derive_text_digest
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_index import CompactEntry, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_similarity_diagnostics import read_diagnostic_text
from idhazh.contracts.story_similarity_draw_sampling import ContentSimilarityDrawSampling, DrawSlice
from idhazh.contracts.story_similarity_judge_feedback import JudgeFeedback
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.similarity.draw_verification import read_prepared_draw
from idhazh.similarity.slices import merge_floor_grid
from idhazh.similarity.threshold_advice import AdviceReview, advise_thresholds
from idhazh.stages import file_pair_verdicts, review_thresholds
from idhazh.stages.review_thresholds import build_threshold_row

FIRST: Final = "2026-11-27"
LATER: Final = "2026-11-28"
UPPER: Final = (
    (0.791, "NO"), (0.793, "NO"),
    *((0.804 + index * 0.0002, "YES") for index in range(7)),
    *((score, "YES") for score in (0.815, 0.825, 0.835, 0.837, 0.845, 0.847, 0.855, 0.865)),
)
LOWER: Final = (
    *((score, "NO") for score in (0.589, 0.598, 0.604, 0.61, 0.643, 0.648, 0.652, 0.658, 0.663, 0.668)),
    *((score, "YES") for score in (0.677, 0.680, 0.694)),
)


def _linked_pair(
    index: int, article_a: str, article_b: str, *, day: str, score: float,
) -> StorySimilarityPairVerdict:
    left, right = sorted((article_a, article_b))
    return a_judged_pair(
        index, date=day, score=score,
        left_url_key=left, right_url_key=right, pair_key=derive_text_digest(left + right),
    )


def test_fresh_slices_confirm_frozen_edges_below_the_live_count_gate() -> None:
    first = a_night_of_pairs((*UPPER, *LOWER), date=FIRST)
    proposal = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=JUDGE)

    upper, lower = proposal.upper.advice, proposal.lower.advice
    assert upper.status == lower.status == "checking"
    assert upper.evidence is not None and lower.evidence is not None
    assert upper.evidence.yes + upper.evidence.no < JUDGE.thresholds.minimum_usable_pairs
    assert lower.evidence.yes + lower.evidence.no < JUDGE.thresholds.minimum_usable_pairs
    assert (upper.candidate, upper.next_step) == (0.83, 0.84)
    assert lower.candidate == 0.65
    assert upper.crossing_range is not None and 0.82 < upper.crossing_range[1] <= 0.83
    assert lower.crossing_range is not None and 0.65 <= lower.crossing_range[0] < 0.66

    fresh = a_night_of_pairs(
        [(0.645, "NO"), (0.835, "YES"), (0.845, "YES")], date=LATER, first_index=100,
    )
    confirmed = advise_thresholds(
        AdviceReview(LATER, 0.64, 0.85, fresh, first), config=JUDGE, previous=proposal,
    )
    assert confirmed.upper.advice.status == confirmed.lower.advice.status == "recommend"
    assert (confirmed.upper.advice.reference, confirmed.upper.advice.candidate) == (0.85, 0.83)
    assert confirmed.lower.advice.candidate == 0.65
    assert confirmed.upper.advice.supported_dates == (FIRST, LATER)


@pytest.mark.parametrize(("reference", "target", "reason"), [
    (0.65, JUDGE.thresholds.lower_share_level, "confirmation_reference_changed"),
    (0.64, 0.30, "confirmation_target_changed"),
])
def test_fresh_pairs_cannot_confirm_a_superseded_lower_bound(
    reference: float, target: float, reason: str,
) -> None:
    first = a_night_of_pairs(LOWER, date=FIRST)
    proposal = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=JUDGE)
    assert proposal.lower.advice.status == "checking" and proposal.lower.advice.candidate == 0.65
    fresh = a_night_of_pairs([(0.645, "NO")], date=LATER, first_index=100)
    config = JUDGE.model_copy(update={
        "thresholds": JUDGE.thresholds.model_copy(update={"lower_share_level": target}),
    })

    decision = advise_thresholds(
        AdviceReview(LATER, reference, 0.85, fresh, first), config=config, previous=proposal,
    ).lower

    assert (decision.advice.status, decision.advice.reason) == ("hold", reason)
    assert (decision.advice.reference, decision.advice.target_yes_share) == (reference, target)
    assert decision.advice.candidate is None and decision.advice.gap is None
    assert decision.advice.evidence is None and not decision.advice.supported_dates
    assert decision.pending is None


def test_individually_supported_edges_do_not_recommend_overlapping_bands() -> None:
    settings = JUDGE.model_copy(update={
        "thresholds": JUDGE.thresholds.model_copy(update={"smallest_gap": 0.185}),
    })
    first = a_night_of_pairs((*UPPER, *LOWER), date=FIRST)
    advice = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=settings)
    assert advice.upper.advice.status == advice.lower.advice.status == "hold"
    assert advice.upper.advice.reason == advice.lower.advice.reason == "score_limits_or_band_spacing"
    assert advice.upper.pending is None and advice.lower.pending is None


@pytest.mark.parametrize(
    ("reference", "candidate"),
    [(0.91, 0.93), (0.905, 0.925), (0.93, None)],
    ids=["full-upper-tail", "exact-off-grid-floor", "shortened-upper-tail"],
)
def test_upper_advice_requires_the_same_full_tail_as_preparation(
    reference: float, candidate: float | None,
) -> None:
    # Keep the shipped grid and translate the same two-slice outward evidence.
    # One date suffices in this test so it exercises a recommendation, not just a proposal.
    settings = JUDGE.model_copy(update={
        "thresholds": JUDGE.thresholds.model_copy(update={
            "upper_share_level": 0.70, "nights_running_required": 1,
        }),
    })
    pairs = [
        (round(reference + offset, 6), "NO")
        for offset in (-0.045, -0.025, -0.008, -0.003, 0.003, 0.007, 0.012, 0.017)
    ] + [
        (round(reference + 0.025 + index * 0.0002, 6), "YES") for index in range(18)
    ]
    returned = a_night_of_pairs(pairs, date=FIRST, lower=0.64, upper=reference)
    advice = advise_thresholds(AdviceReview(FIRST, 0.64, reference, returned), config=settings)

    upper = advice.upper.advice
    if candidate is None:
        assert (upper.status, upper.reason) == ("hold", "score_limits_or_band_spacing")
    else:
        assert upper.status == "recommend"
    assert (upper.candidate, upper.next_step) == (candidate, candidate)


def test_a_capped_widening_step_is_not_supported_if_it_misses_the_crossing() -> None:
    first = a_night_of_pairs(
        [(0.582 + index * 0.0004, "NO") for index in range(36)]
        + [
            (score, "YES")
            for score in (
                0.605, 0.607, 0.615, 0.617, 0.625, 0.627, 0.635,
                0.637, 0.645, 0.655, 0.665, 0.675, 0.685, 0.695,
            )
        ],
        date=FIRST,
    )
    advice = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=JUDGE).lower.advice
    assert advice.status == "checking" and advice.candidate == 0.60
    assert advice.crossing_range is not None and advice.crossing_range[0] < 0.62
    assert advice.next_step is None


def test_the_newest_ineligible_reading_cannot_fill_a_missing_slice() -> None:
    settings = JUDGE.model_copy(update={
        "thresholds": JUDGE.thresholds.model_copy(update={"window_nights": 1}),
    })
    prior = a_night_of_pairs(UPPER, date=FIRST)
    today = [
        a_judged_pair(UPPER.index((score, "YES")), date=LATER, score=score, answer=("YES", "NO"))
        for score in (0.835, 0.837)
    ]
    today.append(a_judged_pair(100, date=LATER, score=0.855))

    advice = advise_thresholds(
        AdviceReview(LATER, 0.64, 0.85, today, prior), config=settings,
    ).upper.advice
    assert advice.evidence is not None
    assert advice.evidence.window_nights == 2 and advice.evidence.dates == (FIRST, LATER)
    assert advice.status == "hold"
    assert advice.reason == "unsupported_slice"
    assert advice.gap is not None
    assert (advice.gap.low, advice.gap.high, advice.gap.reason) == (0.83, 0.84, "missing")


@pytest.mark.parametrize("unclear", [False, True])
def test_one_answer_cannot_place_a_crossing_even_with_score_coverage(unclear: bool) -> None:
    returned = a_night_of_pairs(
        [(score, "YES") for score in (0.81, 0.82, 0.87, 0.88)]
        + ([(0.83, "UNCLEAR")] if unclear else []),
        date=FIRST,
    )
    advice = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, returned), config=JUDGE).upper.advice
    assert advice.status == "hold" and advice.reason == "both_verdicts_required"
    assert advice.evidence is not None
    assert advice.evidence.no == 0 and advice.evidence.yes == 4


def test_a_link_outside_the_fit_can_make_the_only_no_answers_dependent() -> None:
    original = a_night_of_pairs(UPPER, date=FIRST)
    a, b = original[:2]
    bridge = _linked_pair(100, a.left_url_key, b.left_url_key, day=FIRST, score=0.93)
    advice = advise_thresholds(
        AdviceReview(FIRST, 0.64, 0.85, [*original, bridge]), config=JUDGE,
    ).upper.advice
    assert advice.status == "hold" and advice.reason == "omission_both_verdicts_required"
    assert advice.evidence is not None and advice.evidence.no == 2


def test_a_stable_fit_cannot_jump_a_slice_supported_by_only_one_linked_group() -> None:
    original = a_night_of_pairs(UPPER, date=FIRST)
    keys = {row.similarity_score: row.left_url_key for row in original}
    bridges = [
        _linked_pair(index, keys[left], keys[right], day=FIRST, score=0.93)
        for index, (left, right) in enumerate(((0.835, 0.837), (0.845, 0.847)), start=100)
    ]

    decision = advise_thresholds(
        AdviceReview(FIRST, 0.64, 0.85, [*original, *bridges]), config=JUDGE,
    ).upper

    assert decision.advice.crossing_range is not None
    assert 0.82 < decision.advice.crossing_range[1] < 0.83
    assert (decision.advice.status, decision.advice.reason) == ("hold", "omission_unsupported_slice")
    assert decision.advice.gap is not None
    gap = decision.advice.gap
    assert (gap.low, gap.high, gap.reason, gap.yes, gap.no) == (0.84, 0.85, "missing", 0, 0)
    assert decision.advice.candidate is None and decision.pending is None


@pytest.mark.parametrize("reuse", ["same_article", "linked_article", "rolling", "mixed"])
def test_confirmation_checks_only_new_comparable_pairs_in_every_frozen_slice(reuse: str) -> None:
    first = a_night_of_pairs(UPPER, date=FIRST)
    proposal = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=JUDGE)
    assert proposal.upper.advice.status == "checking"
    original = next(row for row in first if row.similarity_score == 0.835)
    new = a_judged_pair(100, date=LATER, score=0.835)
    fresh = [a_judged_pair(101, date=LATER, score=0.845)]
    if reuse == "same_article":
        fresh.append(_linked_pair(100, original.left_url_key, new.right_url_key, day=LATER, score=0.835))
    elif reuse == "linked_article":
        middle = a_judged_pair(102, date=LATER, score=0.9).left_url_key
        fresh += [
            new,
            _linked_pair(103, original.left_url_key, middle, day=LATER, score=0.93),
            _linked_pair(104, middle, new.left_url_key, day=LATER, score=0.93),
        ]
    elif reuse == "mixed":
        fresh += [new, a_judged_pair(105, date=LATER, score=0.838, answer="NO")]

    checked = advise_thresholds(
        AdviceReview(LATER, 0.64, 0.85, fresh, first), config=JUDGE, previous=proposal,
    ).upper.advice
    assert checked.status == "hold" and checked.reason == "confirmation_unsupported_slice"
    assert checked.candidate == 0.83 and checked.next_step is None
    assert checked.supported_dates == (FIRST,)
    assert checked.gap is not None
    assert (checked.gap.low, checked.gap.high) == (0.83, 0.84)
    assert checked.gap.reason == ("mixed" if reuse == "mixed" else "missing")


def test_a_skipped_utc_date_breaks_confirmation_without_proposing_on_the_same_row() -> None:
    first = a_night_of_pairs(UPPER, date=FIRST)
    proposal = advise_thresholds(AdviceReview(FIRST, 0.64, 0.85, first), config=JUDGE)
    late = "2026-11-29"
    fresh = a_night_of_pairs(UPPER, date=late, first_index=100)
    decision = advise_thresholds(
        AdviceReview(late, 0.64, 0.85, fresh, first), config=JUDGE, previous=proposal,
    ).upper
    assert decision.advice.status == "hold"
    assert decision.advice.reason == "confirmation_not_consecutive"
    assert decision.advice.supported_dates == (FIRST,) and decision.pending is None


def _file_attempt(
    state: Path, key: ReplayAttempt, pairs: Sequence[tuple[float, str]], *, first_index: int,
) -> None:
    returned = a_night_of_pairs(
        pairs, date=key.date, run_id=key.run_id, first_index=first_index,
    )
    history = build_threshold_row(
        key.date, run_id=key.run_id, window=returned, history=[], draw_rows=[], readings=[],
        expected_shards=0, rules=JUDGE.thresholds, lookback_days_of_the_draw=LOOKBACK,
        versions=CONFIG_VERSIONS,
    )
    assert history is not None
    writer = writer_identity(key.run_id, attempt=key.attempt, job=ServerJob.SAVE_COUNCIL_RESULTS)
    assert ledger.persist(
        state, returned, ledger=LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS,
        covers=key.date, identity=writer,
    )
    assert ledger.persist(
        state, [history], ledger=LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY,
        covers=key.date, identity=writer,
    )


def test_exact_replay_does_not_replace_attempt_one_with_a_retry(tmp_path: Path) -> None:
    first = ReplayAttempt(FIRST, f"{LATER}-9", 1)
    retry = ReplayAttempt(FIRST, first.run_id, 2)
    later = ReplayAttempt(LATER, "2026-11-29-10", 1)
    _file_attempt(tmp_path, first, UPPER, first_index=0)
    _file_attempt(tmp_path, retry, [(0.835, "NO"), (0.845, "NO")], first_index=100)
    _file_attempt(tmp_path, later, [(0.835, "YES"), (0.845, "YES")], first_index=200)

    report = replay_saved_reviews(
        read_saved_reviews(tmp_path, [first, retry, later]),
        config=JUDGE, legacy_upper_reference=0.85,
    )
    proposed, retried, confirmed = report.reviews
    assert proposed.returned_pairs == len(UPPER) and retried.returned_pairs == 2
    assert proposed.upper.advice.status == "checking"
    assert retried.upper.advice.reason == "retry_not_confirmation"
    assert retried.upper.advice.supported_dates == (FIRST,)
    assert confirmed.upper.advice.status == "recommend"
    assert confirmed.upper.advice.candidate == proposed.upper.advice.candidate
    movement = report.movement["upper"]
    assert movement["confirmed_advice"].first_action == later
    assert movement["confirmed_advice"].utc_days_from_first_review == 1
    assert movement["recorded_live_moves"].first_action is None
    without_retry = replay_saved_reviews(
        read_saved_reviews(tmp_path, [first, later]), config=JUDGE, legacy_upper_reference=0.85,
    )
    assert without_retry.reviews[0] == proposed
    with pytest.raises(ValueError, match="UTC digest and Council run order"):
        read_saved_reviews(tmp_path, [later, first])
    with pytest.raises(ValueError, match="one exact saved threshold-history row"):
        read_saved_reviews(tmp_path, [ReplayAttempt(FIRST, first.run_id, 3)])


def _settle_recording(
    state: Path, key: ReplayAttempt, pairs: Sequence[tuple[float, str | tuple[str, str]]], *,
    first_index: int = 0, omit_last: bool = False, floor: float = 0.85,
) -> tuple[StorySimilarityThresholdHistoryRow, tuple[StorySimilarityPairVerdict, ...], JudgeFeedback]:
    """Run the real filing and review from the draw declaration and returned CSV."""
    root = state.parent / f"{key.run_id}-{key.attempt}"
    judge_id = "content-similarity-judge"
    lower = JUDGE.thresholds.lower_start
    grid = merge_floor_grid(lower, floor, draw=JUDGE.draw)
    sampling = ContentSimilarityDrawSampling(
        version=ContentSimilarityDrawSampling.schema_version(),
        date=key.date, run_id=key.run_id, attempt=key.attempt,
        merge_floor=floor, lower_threshold=lower, lower_anchor=grid.lower_anchor,
        half_width=JUDGE.draw.thin_band_half_width, pair_budget=JUDGE.draw.pair_budget,
        slices=tuple(DrawSlice(bucket=one.bucket, low=one.low, high=one.high) for one in grid.slices),
    )
    score_rows = a_night_of_pairs(
        pairs, date=key.date, run_id=key.run_id, first_index=first_index,
        lower=lower, upper=floor, answered=False,
    )
    draw_rows = []
    for row in score_rows:
        one = grid.slices[grid.index_of(row.similarity_score)]
        draw_rows.append(row.model_copy(
            update={"bucket": one.bucket, "slice_low": one.low, "slice_high": one.high},
        ))
    draw, sidecar = root / "draw.csv", root / "draw-sampling.json"
    atomic_write.write_atomic(draw, a_verdict_file(draw_rows))
    atomic_write.write_atomic(sidecar, sampling.to_json())
    verified = read_prepared_draw(
        draw, sidecar, date=key.date, run_id=key.run_id, attempt=key.attempt, shards=1,
    )
    returned = a_night_of_pairs(
        pairs, date=key.date, run_id=key.run_id, first_index=first_index, lower=lower, upper=floor,
    )
    verdicts = [
        row.model_copy(update={
            "bucket": original.bucket, "slice_low": original.slice_low, "slice_high": original.slice_high,
            "slice_pairs_usable": None, "sampling_chance": None,
        })
        for row, original in zip(returned, draw_rows, strict=True)
    ]
    atomic_write.write_atomic(
        root / "verdicts" / f"{key.date}-{judge_id}-00.csv",
        a_verdict_file(verdicts[:-1] if omit_last else verdicts),
    )
    writer = writer_identity(key.run_id, job=ServerJob.SAVE_COUNCIL_RESULTS, attempt=key.attempt)
    filed = file_pair_verdicts.stage_file_pair_verdicts(
        key.date, run_id=key.run_id, judge_id=judge_id, shipped_root=root / "reports",
        verdicts_dir=root / "verdicts", identity=writer, expected_shards=1, state_dir=state,
        prepared_draw=verified,
    )
    reviewed = review_thresholds.stage_review_thresholds(
        key.date, run_id=key.run_id, judge_id=judge_id, shipped_root=root / "reports",
        draw_path=draw, filed_rows=filed.filed_rows, identity=writer, expected_shards=1,
        state_dir=state, config_dir=CONFIG_DIR, prepared_draw=verified,
    )
    assert reviewed.row is not None and reviewed.filed and filed.filed_rows is not None
    settled = read_attempts(
        state, LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY, [key.key()],
        model=StorySimilarityThresholdHistoryRow,
    )
    stored, = settled[key.key()].rows
    assert stored.judge_feedback is not None
    return stored, filed.filed_rows, read_diagnostic_text(
        stored.judge_feedback, column="judge_feedback", model=JudgeFeedback,
    )


@pytest.mark.parametrize(
    ("case", "reason"),
    [
        ("retry", None),
        ("changed_displacer", "confirmation_evidence_changed"),
        ("missing_displaced_reading", "confirmation_evidence_unavailable"),
        ("changed_pull", "confirmation_evidence_changed"),
        ("partial", "confirmation_unsupported_slice"),
        ("off_grid_floor", "confirmation_reference_changed"),
    ],
)
def test_settlement_checks_original_typed_attempts_and_only_counts_distinct_digests(
    tmp_path: Path, case: str, reason: str | None,
) -> None:
    state = tmp_path / "state"
    first = ReplayAttempt(FIRST, f"{LATER}-9", 1)
    later = ReplayAttempt(LATER, "2026-11-29-10", 1)
    older, older_run = "2026-11-26", "2026-11-27-8"
    prior = a_night_of_pairs([(0.821, "NO")], date=older, run_id=older_run, first_index=len(UPPER))
    pairs = LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS
    previous_path, = ledger.persist(
        state, prior, ledger=pairs, covers=older,
        identity=writer_identity(older_run, job=ServerJob.SAVE_COUNCIL_RESULTS),
    )
    stored, filed, feedback = _settle_recording(state, first, (*UPPER, (0.821, ("YES", "NO"))))
    proposed = feedback.upper
    assert proposed.status == "checking" and proposed.proposal.candidate == 0.83
    assert [one.key() for one in proposed.proposal.discovery_attempts] == [
        (older, older_run, 1), first.key(),
    ]
    assert not proposed.proposal.confirmation_attempts
    assert stored.upper_threshold_before == stored.upper_threshold_after == JUDGE.thresholds.upper_start
    if case == "changed_displacer":
        replacement = tuple(
            row.model_copy(update={"verdict": row.verdict_swapped, "verdict_swapped": row.verdict})
            if not row.readings_agree else row
            for row in filed
        )
        assert ledger.persist(
            state, replacement, ledger=pairs, covers=first.date, identity=writer_identity(
                first.run_id, job=ServerJob.SAVE_COUNCIL_RESULTS, producer=file_pair_verdicts.PRODUCER,
            ),
        )
    elif case == "missing_displaced_reading":
        previous_path.unlink()
    elif case == "changed_pull":
        changed = stored.model_copy(update={"upper_pull_centre": stored.upper_pull_centre + 1})
        assert ledger.persist(
            state, [changed], ledger=LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY,
            covers=first.date, identity=writer_identity(
                first.run_id, job=ServerJob.SAVE_COUNCIL_RESULTS, producer=review_thresholds.PRODUCER,
            ),
        )
    elif case == "retry":
        retry = ReplayAttempt(FIRST, first.run_id, 2)
        _, _, retried = _settle_recording(state, retry, [(0.835, "NO")], first_index=100)
        assert retried.upper == proposed
        # Equivalent typed rows survive repacking. A later digest repaired after it was
        # packed as quiet still has a raw confirmation a retry must not replace.
        seed_compact_period(
            state, pairs, StorySimilarityPairVerdict, Period.DAILY, older,
            [(older, older_run, row) for row in prior], producer="tests.conftest",
        )
        previous_path.unlink()
        history = LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY
        for which, entry in (
            (pairs, CompactEntry(covers=older, rows=len(prior), bytes=1)),
            (history, CompactEntry(covers=LATER, rows=0, bytes=0, state=EntryState.EMPTY)),
        ):
            seed_compact_index(state, which, Period.DAILY, [entry])
            seed_compact_index(state, which, Period.MONTHLY, [])
            seed_compact_index(state, which, Period.YEARLY, [])

    fresh = [(0.835, "YES"), (0.847, "YES")]
    reviewed, returned, checked = _settle_recording(
        state, later, fresh, first_index=200, omit_last=case == "partial",
        floor=0.855 if case == "off_grid_floor" else 0.85,
    )
    if reason is None:
        assert checked.upper.status == "recommend"
        confirmed = checked.upper.proposal
        assert confirmed.candidate == proposed.proposal.candidate
        assert confirmed.discovery_attempts == proposed.proposal.discovery_attempts
        assert [one.key() for one in confirmed.confirmation_attempts] == [later.key()]
        assert confirmed.evidence_sha256 != proposed.proposal.evidence_sha256
        retry = ReplayAttempt(LATER, later.run_id, 2)
        _, _, retried = _settle_recording(state, retry, [(0.835, "NO")], first_index=400)
        assert retried.upper == checked.upper
    else:
        assert checked.upper.status == "hold" and checked.upper.reason == reason
        if case == "partial":
            assert reviewed.pairs_returned == len(returned) == 1
            gap = checked.upper.unresolved_interval
            assert gap is not None and (gap.low, gap.high) == (0.84, 0.85)
        else:
            assert checked.upper.unresolved_interval is None
