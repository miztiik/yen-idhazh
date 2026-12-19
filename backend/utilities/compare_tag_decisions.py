"""Where do two encoders' label decisions over the same articles differ, and how near a threshold?

A decision is one (article, group) outcome: the section chosen or none, and the set of lenses, of
events and of entities assigned. That is the unit a reader sees, so it is the unit counted. The
per-target cells that differ are listed beside, each with both scores and the gap to the floor,
because a flipped decision can hide a score that moved by less than the arms' own noise.

Zero flips says little when no decision sat near a threshold, so the reading also counts the
decisions whose nearest threshold is closer than the largest gap between the arms' scores: the
ones that could have flipped.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from idhazh import classification
from idhazh.classification import ClassificationContext
from idhazh.contracts.knobs.classification_encoding import ComparisonGroup
from utilities.account_for_coverage import Coverage, cover
from utilities.decide_dev_labels import DECISION_GROUPS, ArmDecisions, Assigned

#: Printed per list, so a wide disagreement cannot flood the reading.
LISTED_CELLS = 30


@dataclass(frozen=True, slots=True)
class FlippedCell:
    key: str
    group: str
    target: str
    score_python: float
    score_service: float
    floor: float
    #: Each score less the floor; one side below zero and the other above is a crossing.
    gap_python: float
    gap_service: float


@dataclass(frozen=True, slots=True)
class DecisionReading:
    coverage: Coverage
    articles: int
    decisions: int
    flipped: int
    flipped_by_group: Mapping[str, int]
    flipped_cells: tuple[FlippedCell, ...]
    flipped_cells_total: int
    largest_score_gap: float
    decisions_within_largest_gap: int

    @property
    def flipped_share(self) -> float:
        return self.flipped / self.decisions if self.decisions else 0.0


def _group_configs(context: ClassificationContext) -> dict[str, ComparisonGroup]:
    sections, tags = classification.current_label_groups(context)
    by_destination = {group.config.destination: group.config for group in context.groups}
    return {
        "sections": sections.config,
        "tags": tags.config,
        "events": by_destination["events"],
        "entities": by_destination["entities"],
    }


def _boundary_gap(config: ComparisonGroup, scores: Mapping[str, float]) -> float:
    """How far a group's decision sits from the nearest threshold that could change it."""
    floor = config.minimum_similarity or 0.0
    gaps = [abs(score - floor) for score in scores.values()]
    if config.ambiguity_margin is not None:
        qualifying = sorted((score for score in scores.values() if score >= floor), reverse=True)
        if len(qualifying) >= 2:
            gaps.append(abs(qualifying[0] - qualifying[1] - config.ambiguity_margin))
    return min(gaps)


def _differing_targets(left: Assigned, right: Assigned) -> set[str]:
    if isinstance(left, tuple) and isinstance(right, tuple):
        return set(left) ^ set(right)
    return {value for value in (left, right) if isinstance(value, str)}


def compare_decisions(
    context: ClassificationContext,
    keys: Sequence[str],
    python: ArmDecisions,
    service: ArmDecisions,
) -> DecisionReading:
    """Every (article, group) outcome that differs, and how near each sat to a threshold."""
    configs = _group_configs(context)
    coverage = cover(keys, [k for k in keys if k in python.decisions and k in service.decisions])
    flipped_by_group = dict.fromkeys(DECISION_GROUPS, 0)
    cells: list[FlippedCell] = []
    largest_gap = 0.0
    for key in coverage.covered:
        for group_id, python_scores in python.scores[key].items():
            for target, score in python_scores.items():
                largest_gap = max(largest_gap, abs(score - service.scores[key][group_id][target]))
    within = 0
    for key in coverage.covered:
        for group in DECISION_GROUPS:
            config = configs[group]
            if _boundary_gap(config, python.scores[key][config.id]) < largest_gap:
                within += 1
            left, right = python.decisions[key].of(group), service.decisions[key].of(group)
            if left == right:
                continue
            flipped_by_group[group] += 1
            floor = config.minimum_similarity or 0.0
            for target in sorted(_differing_targets(left, right)):
                python_score = python.scores[key][config.id][target]
                service_score = service.scores[key][config.id][target]
                cells.append(
                    FlippedCell(
                        key=key,
                        group=group,
                        target=target,
                        score_python=python_score,
                        score_service=service_score,
                        floor=floor,
                        gap_python=python_score - floor,
                        gap_service=service_score - floor,
                    )
                )
    return DecisionReading(
        coverage=coverage,
        articles=len(coverage.covered),
        decisions=len(coverage.covered) * len(DECISION_GROUPS),
        flipped=sum(flipped_by_group.values()),
        flipped_by_group=flipped_by_group,
        flipped_cells=tuple(cells[:LISTED_CELLS]),
        flipped_cells_total=len(cells),
        largest_score_gap=largest_gap,
        decisions_within_largest_gap=within,
    )
