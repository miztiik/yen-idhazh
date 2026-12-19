"""Do the readings hold Table P's thresholds, and which do not?

The thresholds are the plan's estimates and the user may overrule them, so they are one frozen
`Thresholds` whose defaults can be changed from the command line and which is printed beside every
verdict. A verdict shapes the recommendation and decides nothing: the reading is delivered whether
a threshold holds or not.

A statistic whose coverage fell short of its named inputs still gets a verdict over what it read,
marked incomplete, because the shortfall is itself a failed row and the reader needs both. A
coverage that does not account for every named input is a defect in the instrument and raises.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from utilities.account_for_coverage import Coverage, describe_shortfall
from utilities.compare_summary_coherence import CoherenceReading
from utilities.compare_tag_decisions import DecisionReading
from utilities.compare_token_ids import InputIds
from utilities.compare_vector_pairs import ArmComparison
from utilities.measure_recall_by_arm import RecallReading

# Defaults are the plan's estimates (Table P, row #7), not measurements.
DEFAULT_ID_MISSES_ALLOWED: Final = 0
DEFAULT_STEPS_ALLOWED: Final = 1
DEFAULT_DIFFERING_VECTORS_SHARE_ALLOWED: Final = 0.01
DEFAULT_ANSWERS_LOST_ALLOWED: Final = 2
DEFAULT_FLIPPED_DECISIONS_SHARE_ALLOWED: Final = 0.01
DEFAULT_COHERENCE_MINIMUM_ITEMS: Final = 30

READER_RUNTIMES: Final = ("reader_node", "reader_bun")


@dataclass(frozen=True, slots=True)
class Thresholds:
    #: P1: token-id misses of the service against Python that are tolerated.
    id_misses_allowed: int = DEFAULT_ID_MISSES_ALLOWED
    #: P2, when the floor is byte-clean: quanta a byte may differ by, and the share of vectors
    #: that may differ at all.
    steps_allowed: int = DEFAULT_STEPS_ALLOWED
    differing_vectors_share_allowed: float = DEFAULT_DIFFERING_VECTORS_SHARE_ALLOWED
    #: P3: labelled answers the service's corpus may find fewer of than Python's.
    answers_lost_allowed: int = DEFAULT_ANSWERS_LOST_ALLOWED
    #: P4: share of (article, group) decisions that may flip.
    flipped_decisions_share_allowed: float = DEFAULT_FLIPPED_DECISIONS_SHARE_ALLOWED
    #: P7: eligible items below which the coherence reading is called thin and decides nothing.
    coherence_minimum_items: int = DEFAULT_COHERENCE_MINIMUM_ITEMS

    def __post_init__(self) -> None:
        for name in ("id_misses_allowed", "steps_allowed", "answers_lost_allowed"):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} cannot be negative")
        for name in ("differing_vectors_share_allowed", "flipped_decisions_share_allowed"):
            if not 0 <= getattr(self, name) <= 1:
                raise ValueError(f"{name} is a share between 0 and 1")
        if self.coherence_minimum_items < 1:
            raise ValueError("coherence_minimum_items must be at least 1")


@dataclass(frozen=True, slots=True)
class Verdict:
    statistic: str
    role: str
    #: False when it failed its threshold, None when it could not be decided.
    holds: bool | None
    #: Empty when every named input was read; else how many were and why the rest were not.
    shortfall: str
    #: One plain sentence: the reading, its baseline and the threshold it was held to.
    reading: str

    @property
    def failed(self) -> bool:
        """A statistic that did not hold, or could not be decided, is a failed row."""
        return self.holds is not True


def _require_accounted(statistic: str, coverage: Coverage) -> None:
    if not coverage.accounts_for_every_input():
        raise ValueError(f"{statistic} lost or invented an input: its coverage does not add up")


def judge_token_ids(inputs: Mapping[str, InputIds], thresholds: Thresholds) -> Verdict:
    """P1: the service reads Python's ids, and the reader's no worse than Python does."""
    for name, read in inputs.items():
        _require_accounted(f"P1 {name}", read.coverage)
    service_python = sum(read.service_against_python.misses for read in inputs.values())
    texts = sum(len(read.coverage.covered) for read in inputs.values())
    worse_than_python = [
        runtime
        for runtime in READER_RUNTIMES
        if sum(read.service_against_reader[runtime].misses for read in inputs.values())
        > sum(read.python_against_reader[runtime].misses for read in inputs.values())
    ]
    shortfall = describe_shortfall(read.coverage for read in inputs.values())
    holds = service_python <= thresholds.id_misses_allowed and not worse_than_python
    reader_clause = (
        "and the service's ids are no further from the reader's than Python's are"
        if not worse_than_python
        else f"but the service is further from the reader than Python is under {worse_than_python}"
    )
    return Verdict(
        "P1",
        "decides",
        holds,
        shortfall,
        f"the service's ids differ from Python's on {service_python} of {texts} texts "
        f"(allowed {thresholds.id_misses_allowed}), {reader_clause}",
    )


def judge_day_vectors(comparison: ArmComparison, thresholds: Thresholds) -> Verdict:
    """P2: the service is no further from Python than Python is from the committed bytes."""
    _require_accounted("P2", comparison.coverage)
    floor, code = comparison.python_against_committed, comparison.service_against_python
    clean = floor.byte_identical_vectors == len(floor.keys)
    if clean:
        differing = len(floor.keys) - code.byte_identical_vectors
        holds = (
            code.worst_byte_delta <= thresholds.steps_allowed
            and differing <= thresholds.differing_vectors_share_allowed * len(floor.keys)
        )
        basis = (
            "Python reproduces the committed bytes exactly, so the bar is "
            f"{thresholds.steps_allowed} quantum on at most "
            f"{thresholds.differing_vectors_share_allowed:.1%} of vectors; "
            f"the service differs on {differing} of {len(floor.keys)} by up to "
            f"{code.worst_byte_delta}"
        )
    else:
        holds = (
            code.worst_cosine >= floor.worst_cosine
            and code.worst_byte_delta <= floor.worst_byte_delta
        )
        basis = (
            "the floor, Python against the committed bytes, has worst cosine "
            f"{floor.worst_cosine:.4f} and worst byte delta {floor.worst_byte_delta}; "
            "the service against Python has "
            f"{code.worst_cosine:.4f} and {code.worst_byte_delta}"
        )
    return Verdict(
        "P2",
        "decides",
        holds,
        describe_shortfall([comparison.coverage]),
        f"over {len(code.keys)} vectors, {basis}",
    )


def judge_recall(reading: RecallReading, thresholds: Thresholds) -> Verdict:
    """P3: the service's corpus finds no fewer than the allowed answers fewer than Python's."""
    _require_accounted("P3", reading.coverage)
    python, service = reading.found("python"), reading.found("service")
    mixes = {
        name: reading.found(name)
        for name in ("mixed_service_on_days_1_3_5", "mixed_service_on_days_2_4_6")
    }
    lower = min(python, service)
    worse_mixes = [name for name, found in mixes.items() if found < lower]
    holds = python - service <= thresholds.answers_lost_allowed and not worse_mixes
    committed = reading.found("committed")
    return Verdict(
        "P3",
        "decides",
        holds,
        describe_shortfall([reading.coverage]),
        f"of {reading.gold_answers} labelled answers the service's corpus finds {service} against "
        f"Python's {python} (allowed {thresholds.answers_lost_allowed} fewer) and the committed "
        f"corpus's {committed}; the mixes find {sorted(mixes.values())} against a floor of {lower}",
    )


def judge_tag_decisions(reading: DecisionReading, thresholds: Thresholds) -> Verdict:
    """P4: no more than the allowed share of (article, group) decisions flip."""
    _require_accounted("P4", reading.coverage)
    allowed = thresholds.flipped_decisions_share_allowed
    holds = reading.flipped <= allowed * reading.decisions
    heavy = [
        group
        for group in reading.flipped_by_group
        if reading.flipped_by_group[group] > allowed * reading.articles
    ]
    note = f"; groups above the bar alone: {heavy}" if heavy else ""
    return Verdict(
        "P4",
        "decides for tags",
        holds,
        describe_shortfall([reading.coverage]),
        f"{reading.flipped} of {reading.decisions} decisions flip "
        f"({reading.flipped_share:.2%}, allowed {thresholds.flipped_decisions_share_allowed:.1%}); "
        f"{reading.decisions_within_largest_gap} decisions sit within the largest score gap of "
        f"{reading.largest_score_gap:.4f} of a threshold{note}",
    )


def judge_coherence(reading: CoherenceReading, thresholds: Thresholds) -> Verdict:
    """P7: the service's largest gap from Python is no wider than Python's from the committed."""
    _require_accounted("P7", reading.coverage)
    items = len(reading.coverage.covered)
    floor = reading.floor_python_against_committed.largest
    code = reading.code_service_against_python.largest
    shortfall = describe_shortfall([reading.coverage])
    if items < thresholds.coherence_minimum_items:
        return Verdict(
            "P7",
            "decides for coherence",
            None,
            shortfall,
            f"thin: only {items} items were eligible "
            f"(at least {thresholds.coherence_minimum_items} are needed), so it decides nothing",
        )
    return Verdict(
        "P7",
        "decides for coherence",
        code <= floor,
        shortfall,
        f"over {items} items the service's largest gap from Python is {code:.5f}, against the "
        f"floor, Python's largest gap from the committed value, of {floor:.5f}",
    )


def failed_first(verdicts: Sequence[Verdict]) -> list[Verdict]:
    return sorted(verdicts, key=lambda verdict: (not verdict.failed, verdict.statistic))
