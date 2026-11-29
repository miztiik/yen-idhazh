"""Which exact evidence and frozen score proposal can the Judge check again?"""

from itertools import pairwise
from typing import Annotated, ClassVar, Literal, Self

from pydantic import Field, StringConstraints, model_validator

from idhazh.contracts.base import ChangelogEntry, Contract, Model, Sha256
from idhazh.contracts.story_similarity_diagnostics import (
    JudgeTemperature,
    ScoreCutoff,
    UpperFitMeaningStamp,
)
from idhazh.contracts.story_similarity_draw_sampling import DrawAttempt, DrawSlice, ScoreInterval


def _run_key(run_id: str) -> tuple[str, int, str]:
    # Compare decimal run suffixes numerically without converting arbitrary IDs to integers.
    day, _, number = run_id.rpartition("-")
    serial = number.lstrip("0")
    return day, len(serial), serial


def _check_attempt_order(attempts: tuple[DrawAttempt, ...]) -> None:
    if len({attempt.key() for attempt in attempts}) != len(attempts) or any(
        left.date > right.date
        or (_run_key(left.run_id), left.attempt) > (_run_key(right.run_id), right.attempt)
        for left, right in pairwise(attempts)
    ):
        raise ValueError("judge feedback evidence attempts must be distinct and in UTC order")


class FrozenBoundProposal(Model):
    """Keep the original discovery inputs separate from later corroboration."""

    candidate: ScoreCutoff
    affected_intervals: tuple[ScoreInterval, ...] = Field(min_length=1)
    discovery_attempts: tuple[DrawAttempt, ...] = Field(min_length=1)
    proposal_attempt: DrawAttempt
    confirmation_attempts: tuple[DrawAttempt, ...]
    evidence_sha256: Sha256 = Field(description="Digest of the typed replay inputs in exact order.")

    @model_validator(mode="after")
    def _support_follows_discovery(self) -> Self:
        _check_attempt_order(self.discovery_attempts)
        if self.discovery_attempts[-1] != self.proposal_attempt:
            raise ValueError("proposal_attempt must end the exact discovery inputs")
        corroboration = (self.proposal_attempt, *self.confirmation_attempts)
        _check_attempt_order(corroboration)
        if any(left.date >= right.date for left, right in pairwise(corroboration)):
            raise ValueError("a retry cannot supply a second confirmation on the same UTC digest")
        return self


class _BoundResult(Model):
    reference: ScoreCutoff
    target_yes_share: float = Field(strict=True, gt=0.0, lt=1.0, allow_inf_nan=False)
    unresolved_interval: DrawSlice | None = None


class BoundHold(_BoundResult):
    status: Literal["hold"]
    reason: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$")]
    evidence_attempts: tuple[DrawAttempt, ...]

    @model_validator(mode="after")
    def _evidence_has_an_order(self) -> Self:
        _check_attempt_order(self.evidence_attempts)
        return self


class _FrozenResult(_BoundResult):
    proposal: FrozenBoundProposal

    @model_validator(mode="after")
    def _proposal_covers_the_changed_scores(self) -> Self:
        start, end = sorted((self.reference, self.proposal.candidate))
        intervals = self.proposal.affected_intervals
        if (
            intervals[0].low != start
            or intervals[-1].high != end
            or any(left.high != right.low for left, right in pairwise(intervals))
        ):
            raise ValueError("affected intervals must partition the reference-to-candidate range")
        return self


class BoundChecking(_FrozenResult):
    status: Literal["checking"]


class BoundRecommendation(_FrozenResult):
    """The frozen candidate is the confirmed score; proposal_attempt is its source."""

    status: Literal["recommend"]


type BoundResult = Annotated[
    BoundHold | BoundChecking | BoundRecommendation, Field(discriminator="status")
]


class JudgeFeedback(Contract):
    """One attempt's optional advice for a future draw, never an Assembly setting."""

    __schema_stem__: ClassVar[str] = "story-similarity-judge-feedback"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-11-29",
            change="Declare both bound decisions and the evidence needed to check a proposal.",
            why="A later attempt can refuse irreproducible feedback without losing older history.",
        ),
    )

    meaning_stamp: UpperFitMeaningStamp | None = None
    judge_temperature: JudgeTemperature | None = None
    lower: BoundResult
    upper: BoundResult

    def check_evidence_through(self, *, date: str, run_id: str, attempt: int | None) -> None:
        """A review can name its own inputs and earlier ones, but not a future repair or retry."""
        enclosing_run = _run_key(run_id)
        for bound in (self.lower, self.upper):
            if bound.status == "hold":
                inputs = bound.evidence_attempts
            else:
                # The discovery list already ends with the proposal attempt.
                inputs = (*bound.proposal.discovery_attempts, *bound.proposal.confirmation_attempts)
            for source in inputs:
                source_run = _run_key(source.run_id)
                if source.date > date or source_run > enclosing_run or (
                    source_run == enclosing_run and attempt is not None and source.attempt > attempt
                ):
                    raise ValueError("judge_feedback names future evidence")

    @model_validator(mode="after")
    def _frozen_evidence_has_a_reading_identity(self) -> Self:
        if self.version != self.schema_version():
            raise ValueError("unsupported judge_feedback version")
        frozen = self.lower.status != "hold" or self.upper.status != "hold"
        if (self.meaning_stamp is None) != (self.judge_temperature is None) or (
            frozen and self.meaning_stamp is None
        ):
            raise ValueError("frozen judge_feedback requires a meaning stamp and temperature")
        return self
