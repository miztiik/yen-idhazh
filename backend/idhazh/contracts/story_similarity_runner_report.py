"""What did one judging runner read, refuse and time over its part of a night's draw?

One reading per runner per council run. It says what the selection dealt the runner,
how much of that got two valid readings, what the readings looked like, and what they
cost - the funnel, the rates and the clocks of one part of one night.

**It lives for one run and is in no ledger.** Each runner ships its reading in its upload,
and the collecting job reads them back to make the night's threshold row, which is the only
thing kept. The council's record says whether the pipeline worked; this one says whether the
instrument did, and the two never meet in a column.

**Every column here is this judge's own.** A second judge declares its own contract and
shares none of them. A reading may be compared across two judges only when it is a count or
a clock.

**It stamps the settings and not one call.** The model, the sampler temperature, the
reasoning span count and the two digests say what the instrument was set to. A runner has
no single call, so a per-call grammar flag, a per-call probability window and a per-call
clock have nothing to point at here. The three runner-level equivalents are
`pairs_refused`, `first_token_margin_median` and the two decode totals.

**The funnel closes, and a validator is what holds it closed.** The four terms
add up to what the runner was dealt, including pairs lost to a request timeout
or the shard deadline. Older rows count only the shard deadline as abandoned
and still validate without conversion.

**A rate over no pairs is empty rather than zero.** An empty runner measured
nothing, and a zero there reads as a runner that measured everything and found
nothing wrong. Those are opposite facts.

**The known-answer pairs ride along in one column.** Each runner judges the few it was
dealt before its own pairs, and `canary_answers` holds what the judge said, in the shape
the night's threshold row keeps. They are in no count above and no clock: the funnel and
the rates describe the night's own pairs only.

**This reading is a record and never an alarm.** The threshold review reads the night's
summed counts, and a second threshold here would be an answer nobody could reconcile with
the first.
"""

from __future__ import annotations

import json
from math import isclose
from typing import Any, ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    RunId,
    Sha256,
)
from idhazh.contracts.story_similarity_pair_verdict import (
    BOUNDED_JUDGE_POLICY_VERSION,
    CHAT_JUDGE_POLICY_VERSION,
    JUDGE_POLICY_VERSION,
    JudgeModelId,
)
from idhazh.contracts.story_similarity_threshold_history_row import CanaryAnswersText


class StorySimilarityRunnerReport(Contract):
    """One runner of one night: what it was dealt, what it read, what it cost."""

    __schema_stem__: ClassVar[str] = "story-similarity-runner-report"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-10",
            change="Validate chat-policy rates while leaving native token diagnostics absent.",
            why="Historical native runner rows retain their original policy interpretation.",
        ),
        ChangelogEntry(
            version="2026-11-30",
            change="Include timeouts in abandoned counts and clocks, and report their count.",
            why="A request timeout costs time but produces no usable reading or refusal.",
        ),
        ChangelogEntry(
            version="2026-11-19",
            change="Initial shape: one runner's counts, rates, clocks and known-answer pairs.",
            why="The collecting job sums the runners' readings into the night's threshold row.",
        ),
    )

    judge_model: JudgeModelId | None = Field(
        default=None,
        description=(
            "The recorded model slug for drawn-pair requests, independent of the models "
            "currently configured. Empty when no such call was attempted."
        ),
    )
    judge_temperature: float | None = Field(
        default=None,
        ge=0,
        description=(
            "The sampler temperature, as the number it was set to. An operator "
            "reading a row needs the value, not a digest of it."
        ),
    )
    thinking_spans: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many reasoning spans each call decoded before its answer - 0 for a "
            "cold answer, 1 under a thinking envelope. A column of its own because no "
            "other cell here moves with it: an envelope moves only the prompt, which "
            "nothing stamps. Without this cell a reading taken after reasoning and one "
            "taken cold are one population to every reader."
        ),
    )
    prompt_digest: Sha256 | None = Field(
        default=None, description="sha256 of the rendered system turn."
    )
    grammar_digest: Sha256 | None = Field(
        default=None, description="sha256 of the grammar handed to the decoder."
    )

    date: DateStamp = Field(description="The digest date judged.")
    run_id: RunId = Field(description="The council run this runner belonged to.")
    work_part_index: int = Field(
        ge=0, description="Which part of the judging split this reading is about."
    )
    pairs_dealt: int = Field(
        ge=0, description="How many pairs the selection gave this runner."
    )
    pairs_valid: int = Field(
        ge=0, description="How many completed pairs got two valid readings."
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
            "How many pairs the window no longer reaches, because the day either item "
            "was published on has aged out."
        ),
    )
    pairs_refused: int = Field(
        ge=0,
        description=(
            "How many completed pairs had at least one refused reading. Pairs rather than calls: a "
            "pair is two calls, so counting calls would count a pair that failed twice "
            "twice and put the funnel out on a real event rather than on a defect."
        ),
    )
    pairs_abandoned: int = Field(
        ge=0,
        description=(
            "How many pairs this runner lost to an inference timeout or did not start "
            "before the shard deadline."
        ),
    )
    pairs_timed_out: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many abandoned pairs had an inference POST timeout. "
            "Absent in reports written before the split was recorded."
        ),
    )
    disagreement_rate: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description=(
            "What share of the valid pairs answered differently in the two orders. Empty "
            "when no pair had two valid readings, because a rate over no pairs is not zero."
        ),
    )
    unclear_rate: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description=(
            "What share of the pairs agreed answered UNCLEAR. Empty on a runner that "
            "agreed nothing, for the reason above."
        ),
    )
    first_token_margin_median: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description=(
            "Historical native diagnostic, absent under chat policy. "
            "The median gap at the deciding position, over the three verdict openings. "
            "Not comparable to another judge's reading: a flat distribution means the "
            "grammar chose here, and a legitimate middle score for a judge whose "
            "distribution is the answer."
        ),
    )
    decode_seconds_total: float | None = Field(
        default=None,
        ge=0,
        description=(
            "How long the runner's calls took, including waits that timed out. "
            "Empty where no call was made."
        ),
    )
    decode_seconds_max: float | None = Field(
        default=None,
        ge=0,
        description=(
            "The longest single call. A runner with an ordinary total and a bad worst "
            "call is the one that runs out of clock next, and the total alone hides it."
        ),
    )
    judge_policy_version: DateStamp | None = Field(
        default=None,
        description=(
            "UTC date identifying the judge interpretation the rates follow. Empty when the "
            "runner stamped none, and the rates are then not checked against the counts."
        ),
    )
    canary_answers: CanaryAnswersText | None = Field(
        default=None,
        description=(
            "What the judge answered on the known-answer pairs this runner was dealt, as one "
            "compact JSON object keyed by canary id, in the shape the night's threshold row "
            "keeps: the answer in file order, the answer swapped, the two first-token margins, "
            "the file-order call's prompt tokens and the runner index, which is this reading's "
            "own work part. Empty when this runner was dealt none or judged none. The pairs "
            "are in no count or clock on this reading."
        ),
    )

    @model_validator(mode="after")
    def _the_funnel_closes(self) -> Self:
        """Every pair dealt was valid, refused, unreachable or abandoned.

        The four terms are one funnel written in four columns, and a reading where
        they do not add up to what the runner was dealt is a reading whose arithmetic
        nobody can reproduce - every rate read off it would then be a share of a
        denominator that means nothing.
        """
        if (
            self.judge_policy_version == CHAT_JUDGE_POLICY_VERSION
            and self.first_token_margin_median is not None
        ):
            raise ValueError("chat runner reports do not carry native token diagnostics")
        accounted = (
            self.pairs_valid + self.pairs_refused + self.pairs_unreadable + self.pairs_abandoned
        )
        if accounted != self.pairs_dealt:
            raise ValueError(
                f"pairs_dealt is {self.pairs_dealt} and the runner accounts for {accounted} "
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
        if self.judge_policy_version in (
            JUDGE_POLICY_VERSION, BOUNDED_JUDGE_POLICY_VERSION, CHAT_JUDGE_POLICY_VERSION,
        ):
            expected = (
                (self.pairs_valid - self.pairs_agreed) / self.pairs_valid
                if self.pairs_valid else None
            )
            if (
                (self.disagreement_rate is None) != (expected is None)
                or (expected is not None
                and not isclose(self.disagreement_rate or 0.0, expected))
            ):
                raise ValueError("disagreement_rate must describe valid disagreeing pairs")
            if (self.unclear_rate is None) != (self.pairs_agreed == 0):
                raise ValueError("unclear_rate is unavailable exactly when no pair agreed")
        return self

    @model_validator(mode="after")
    def _the_known_answers_are_this_runners_own(self) -> Self:
        """Every known-answer pair on this reading was judged by this runner, and says so.

        The night's row keeps each answer's runner index, and this reading is the only place
        the answer and the runner that gave it sit together. An index that is not this
        reading's own work part would put an answer on a runner that never judged it.
        """
        if self.canary_answers is None:
            return self
        for canary_id, answer in json.loads(self.canary_answers).items():
            if answer[5] != self.work_part_index:
                raise ValueError(
                    f"canary_answers puts {canary_id} on runner {answer[5]}, and this reading is "
                    f"runner {self.work_part_index}'s"
                )
        return self

    @classmethod
    def csv_columns(cls) -> tuple[str, ...]:
        """One definition, so a writer and a reader cannot disagree about the shape."""
        return tuple(cls.model_fields)

    def csv_row(self) -> dict[str, str]:
        """Every cell a string. A reading this runner could not take is an empty cell."""
        payload = self.model_dump(mode="json")
        return {name: "" if payload[name] is None else str(payload[name]) for name in payload}

    @classmethod
    def from_csv_row(cls, row: dict[str, str]) -> Self:
        """The inverse. An empty cell is an absent reading, never a zero.

        A column the file does not carry at all reads as an empty cell too.
        """
        payload: dict[str, Any] = dict.fromkeys(cls.model_fields, "") | dict(row)
        for name in cls._absent_when_blank():
            if payload[name] == "":
                payload[name] = None
        return cls.model_validate(payload)

    @classmethod
    def _absent_when_blank(cls) -> tuple[str, ...]:
        """Every optional cell, derived rather than listed a second time."""
        return tuple(name for name, field in cls.model_fields.items() if field.default is None)
