"""Do the readings hold the bars the benchmark page names, and which do not?

The bars are the floor the first reading recorded and a few estimates, and the user may overrule
them, so they are one frozen `Thresholds` whose defaults can be changed from the command line and
which is printed beside every verdict. A verdict shapes a finding and decides nothing: the reading
is delivered whether a bar holds or not.

A statistic whose coverage fell short of its named inputs still gets a verdict over what it read,
marked incomplete, because the shortfall is itself a failed row and the reader needs both. A
coverage that does not account for every named input is a defect in the instrument and raises.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from utilities.account_for_coverage import Coverage, describe_shortfall
from utilities.compare_token_ids import InputIds
from utilities.compare_vector_pairs import CommittedComparison
from utilities.measure_recall_by_arm import RecallReading

# The floor is what the first reading recorded on the benchmark page: a fresh re-encode by the
# encoder that wrote the committed vectors, against those vectors, on the wider of the two hosted
# CPUs it ran on. It is a measurement of host variation, so it is a bar for host variation: a
# figure wider than it is a finding. The remaining defaults are estimates.
DEFAULT_ID_MISSES_ALLOWED: Final = 0
DEFAULT_FLOOR_DIFFERING_BYTE_SHARE: Final = 0.0564
DEFAULT_FLOOR_WORST_BYTE_DELTA: Final = 2
DEFAULT_FLOOR_WORST_COSINE: Final = 0.9949
DEFAULT_ANSWERS_LOST_ALLOWED: Final = 2

READER_RUNTIMES: Final = ("reader_node", "reader_bun")


@dataclass(frozen=True, slots=True)
class Thresholds:
    #: P1: token-id differences from the reader's other than the closing separator at the cap.
    id_misses_allowed: int = DEFAULT_ID_MISSES_ALLOWED
    #: P2: the floor, as the share of bytes that differ, the worst byte difference in quanta and
    #: the lowest cosine of one vector against its committed bytes.
    floor_differing_byte_share: float = DEFAULT_FLOOR_DIFFERING_BYTE_SHARE
    floor_worst_byte_delta: int = DEFAULT_FLOOR_WORST_BYTE_DELTA
    floor_worst_cosine: float = DEFAULT_FLOOR_WORST_COSINE
    #: P3: labelled answers the service's corpus may find fewer of than the committed corpus.
    answers_lost_allowed: int = DEFAULT_ANSWERS_LOST_ALLOWED

    def __post_init__(self) -> None:
        for name in ("id_misses_allowed", "floor_worst_byte_delta", "answers_lost_allowed"):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} cannot be negative")
        if not 0 <= self.floor_differing_byte_share <= 1:
            raise ValueError("floor_differing_byte_share is a share between 0 and 1")
        if not -1 <= self.floor_worst_cosine <= 1:
            raise ValueError("floor_worst_cosine is a cosine between -1 and 1")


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
    """P1: the service reads the reader's ids, apart from the closing separator at the cap."""
    for name, read in inputs.items():
        _require_accounted(f"P1 {name}", read.coverage)
    texts = sum(len(read.coverage.covered) for read in inputs.values())
    differing: dict[str, tuple[int, int]] = {}
    for runtime in READER_RUNTIMES:
        against = [read.service_against_reader[runtime] for read in inputs.values()]
        differing[runtime] = (
            sum(read.misses for read in against),
            sum(read.other for read in against),
        )
    holds = all(other <= thresholds.id_misses_allowed for _, other in differing.values())
    clauses = "; ".join(
        f"under {runtime.removeprefix('reader_').capitalize()} on {misses}, "
        f"{other} of them by more than the separator"
        for runtime, (misses, other) in differing.items()
    )
    return Verdict(
        "P1",
        "standing",
        holds,
        describe_shortfall(read.coverage for read in inputs.values()),
        f"over {texts} texts the service's ids differ from the reader's {clauses} "
        f"(allowed {thresholds.id_misses_allowed} by more than the closing separator at the cap)",
    )


def judge_day_vectors(comparison: CommittedComparison, thresholds: Thresholds) -> Verdict:
    """P2: the service is no further from the committed bytes than the recorded floor is."""
    _require_accounted("P2", comparison.coverage)
    reading = comparison.service_against_committed
    holds = (
        reading.differing_byte_share <= thresholds.floor_differing_byte_share
        and reading.worst_byte_delta <= thresholds.floor_worst_byte_delta
        and reading.worst_cosine >= thresholds.floor_worst_cosine
    )
    return Verdict(
        "P2",
        "standing",
        holds,
        describe_shortfall([comparison.coverage]),
        f"over {len(reading.keys)} vectors the service differs from the committed bytes on "
        f"{reading.differing_byte_share:.2%} of bytes (floor "
        f"{thresholds.floor_differing_byte_share:.2%}), by at most {reading.worst_byte_delta} "
        f"quanta (floor {thresholds.floor_worst_byte_delta}), with a lowest cosine of "
        f"{reading.worst_cosine:.4f} (floor {thresholds.floor_worst_cosine:.4f})",
    )


def judge_recall(reading: RecallReading, thresholds: Thresholds) -> Verdict:
    """P3: the service's corpus finds no more than the allowed answers fewer than the committed."""
    _require_accounted("P3", reading.coverage)
    committed, service = reading.found("committed"), reading.found("service")
    mixes = {
        name: reading.found(name)
        for name in ("mixed_service_on_days_1_3_5", "mixed_service_on_days_2_4_6")
    }
    lower = min(committed, service)
    worse_mixes = [name for name, found in mixes.items() if found < lower]
    holds = committed - service <= thresholds.answers_lost_allowed and not worse_mixes
    return Verdict(
        "P3",
        "standing",
        holds,
        describe_shortfall([reading.coverage]),
        f"of {reading.gold_answers} labelled answers the service's corpus finds {service} against "
        f"the committed corpus's {committed} (allowed {thresholds.answers_lost_allowed} fewer); "
        f"the mixes find {sorted(mixes.values())} against a floor of {lower}",
    )


def failed_first(verdicts: Sequence[Verdict]) -> list[Verdict]:
    return sorted(verdicts, key=lambda verdict: (not verdict.failed, verdict.statistic))
