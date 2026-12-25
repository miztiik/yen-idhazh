"""What a visual-design attempt refuses to record, and that the folded row still reads.

Every row below is built in this module. Nothing walks `state/**`: a test that
read committed data would cost more every month while proving less than a built
row, which can carry the nothing-was-measured case a real archive may never
produce.
"""

from __future__ import annotations

import csv
import io
from typing import Final

import pytest
from pydantic import ValidationError

from idhazh.contracts.item_health import ElementClass
from idhazh.contracts.visual import PlanDecision, VisualType
from idhazh.contracts.visual_decision import NoneReason, VisualState
from idhazh.contracts.visual_telemetry import (
    FAMILY_OF,
    VisualAggregateRow,
    VisualAttemptRow,
    VisualFamily,
)

pytestmark = pytest.mark.contract

DATE: Final = "2026-09-11"
RUN: Final = "2026-09-11-17421903"


def attempt(n: int, **overrides: object) -> VisualAttemptRow:
    """One built attempt that was refused before a picture was planned."""
    fields: dict[str, object] = {
        "version": VisualAttemptRow.schema_version(),
        "date": DATE,
        "run_id": RUN,
        "item_id": f"energy-{n:04d}",
        "decision": PlanDecision.NONE,
        "none_reason": NoneReason.MODEL_DECLINED,
        "rejection_reason": None,
        "potential_primary": ElementClass.CHARTABLE,
        "family": VisualFamily.CHART,
        "elements_found": 20,
        "downgrade_depth": 0,
        "marks": None,
        "state": VisualState.ABSENT,
    }
    fields.update(overrides)
    return VisualAttemptRow.model_validate(fields)


def published(n: int, **overrides: object) -> VisualAttemptRow:
    """An attempt a reader saw."""
    fields: dict[str, object] = {
        "decision": PlanDecision.VISUAL,
        "none_reason": None,
        "marks": 6,
        "state": VisualState.RENDERED,
    }
    fields.update(overrides)
    return attempt(n, **fields)


def folded(**overrides: object) -> dict[str, object]:
    """One folded row of eight published charts, with bimodal element counts."""
    fields: dict[str, object] = {
        "version": VisualAggregateRow.schema_version(),
        "date": DATE,
        "decision": "visual",
        "potential_primary": "chartable",
        "family": "chart",
        "element_band": "rich",
        "downgrade_depth": 1,
        "attempts": 8,
        "published": 2,
        "elements_n": 8,
        "elements_min": 16,
        "elements_p25": 16,
        "elements_p50": 16,
        "elements_p75": 200,
        "elements_max": 200,
        "marks_n": 8,
        "marks_min": 6,
        "marks_p25": 6,
        "marks_p50": 6,
        "marks_p75": 6,
        "marks_max": 6,
    }
    fields.update(overrides)
    return fields


def test_every_declarable_type_belongs_to_exactly_one_family() -> None:
    """A type in no family would be folded into a group nobody chose."""
    assert set(FAMILY_OF) == set(VisualType)
    assert set(FAMILY_OF.values()) == set(VisualFamily)


def test_an_attempt_that_proposed_nothing_drew_nothing() -> None:
    for override in ({"state": VisualState.RENDERED}, {"marks": 4}):
        with pytest.raises(ValidationError):
            attempt(1, **override)


def test_an_attempt_that_proposed_a_picture_names_no_refusing_gate() -> None:
    with pytest.raises(ValidationError):
        published(1, none_reason=NoneReason.VALIDATION_FAILED)
    refused = published(
        1, none_reason=NoneReason.VALIDATION_FAILED, state=VisualState.ABSENT, marks=None
    )
    assert refused.decision is PlanDecision.VISUAL


def test_a_folded_row_refuses_a_spread_that_runs_backwards() -> None:
    VisualAggregateRow.model_validate(folded())

    for broken in ({"elements_p25": 99}, {"published": 9}, {"elements_n": 0}):
        with pytest.raises(ValidationError):
            VisualAggregateRow.model_validate(folded(**broken))


def test_both_rows_survive_a_csv_round_trip() -> None:
    """An empty cell reads back as absent, never as the empty string."""
    nothing_measured = folded(
        element_band=None,
        elements_n=0,
        marks_n=0,
        published=0,
        **{
            f"{column}_{figure}": None
            for column in ("elements", "marks")
            for figure in ("min", "p25", "p50", "p75", "max")
        },
    )
    rows: list[VisualAttemptRow | VisualAggregateRow] = [
        attempt(1, elements_found=None, marks=None),
        published(2),
        VisualAggregateRow.model_validate(folded()),
        VisualAggregateRow.model_validate(nothing_measured),
    ]
    for row in rows:
        model = type(row)
        buffer = io.StringIO()
        writer = csv.DictWriter(buffer, fieldnames=model.csv_columns(), lineterminator="\n")
        writer.writeheader()
        writer.writerow(row.csv_row())
        read = list(csv.DictReader(io.StringIO(buffer.getvalue())))
        assert model.from_csv_row(read[0]) == row
