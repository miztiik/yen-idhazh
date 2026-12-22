"""Does the Python chart compiler and historical reader describe the displayed figures?"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, FIXTURES_DIR, read_text
from support.visual_plans import current_plan

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.chart_evidence import ChartEvidence
from idhazh.contracts.element import ElementTable
from idhazh.contracts.run_manifest import RunManifest
from idhazh.contracts.visual import EncodingRole, VisualPlan
from idhazh.contracts.visual_data import VisualData
from idhazh.contracts.visual_decision import VisualDecision, VisualKind
from idhazh.derived_values import measure_displayed_values, resolve_displayed_values
from idhazh.render.chart import compile_bar
from idhazh.render.write import asset_relpath, render_planned_visual

pytestmark = [pytest.mark.visual, pytest.mark.contract]

DATE = "2026-08-21"
VISUAL_FIXTURES = FIXTURES_DIR / "visual-validator"


def _render(
    root: Path,
    *,
    plan_name: str = "passes",
    table_name: str = "wind",
) -> VisualDecision:
    table = ElementTable.read(VISUAL_FIXTURES / "tables" / f"{table_name}.json")
    path = asset_relpath(DATE, table.item_id)
    return render_planned_visual(
        VisualDecision(
            version=VisualDecision.schema_version(),
            item_id=table.item_id,
            url_key=table.url_key,
            kind=VisualKind.NONE,
            model_id="fixture-model",
            decided_at=f"{DATE}T06:00:00Z",
        ),
        current_plan(VISUAL_FIXTURES / "plans" / f"{plan_name}.json"),
        table,
        public_root=root,
        relpath=path,
        visuals=AppConfig.read(CONFIG_DIR / "idhazh.json").visuals,
    )


def test_compiler_preserves_evidence_for_displayed_figures(
    tmp_path: Path,
) -> None:
    wind = _render(tmp_path)
    steel = _render(tmp_path, plan_name="units-convert", table_name="tonnes-and-kilotonnes")
    assert wind.chart_evidence == ChartEvidence.from_counts(displayed=4, derived=0, trusted=4)
    assert steel.chart_evidence == ChartEvidence.from_counts(displayed=3, derived=1, trusted=3)
    assert wind.spec is not None and steel.spec is not None
    wind_data, steel_data = VisualData.from_json(wind.spec), VisualData.from_json(steel.spec)
    held = {mark.mark_id: mark for mark in steel_data.marks}
    figures = [held[mark_id] for mark_id in steel_data.encoding.quantity]
    assert [mark.value for mark in figures] == ["4200", "4200", "3900"]
    assert figures[1].derived is not None
    assert figures[1].derived.inputs == ["quantity-55-61"]
    assert len(wind_data.marks) == 8  # Four names are not four more numeric figures.

def test_reporting_does_not_count_unused_encodings_labels_or_annotations() -> None:
    plan = VisualPlan.read(VISUAL_FIXTURES / "plans" / "passes.json")
    table = ElementTable.read(VISUAL_FIXTURES / "tables" / "wind.json")
    # A compiler consumes the validated type's own channels, not every resolver reference.
    extra = plan.encodings.model_copy(update={"size": plan.encodings.quantity})
    compiled = compile_bar(
        plan.model_copy(update={"encodings": extra}),
        table,
        visuals=AppConfig.read(CONFIG_DIR / "idhazh.json").visuals,
    )
    assert compiled.evidence == ChartEvidence.from_counts(displayed=4, derived=0, trusted=4)


@pytest.mark.parametrize("plan_name", ["declines", "element-missing"])
def test_refused_plans_report_measured_no_charts(tmp_path: Path, plan_name: str) -> None:
    refused = _render(tmp_path, plan_name=plan_name)
    assert refused.chart_evidence is None
    assert refused.kind is VisualKind.NONE


def test_old_manifests_remain_unknown_including_runs_with_no_charts() -> None:
    payload = json.loads(read_text(CONTRACT_FIXTURES_DIR / "run-manifest" / "two-runs.json"))
    for run in payload["runs"]:
        del run["chart_evidence"]
    old = RunManifest.model_validate(payload)
    assert all(run.chart_evidence is None for run in old.runs)


def test_trusted_ratio_measures_reference_membership_not_a_constant() -> None:
    table = ElementTable.read(VISUAL_FIXTURES / "tables" / "tonnes-and-kilotonnes.json")
    plan = VisualPlan.read(VISUAL_FIXTURES / "plans" / "units-convert.json")
    resolution = resolve_displayed_values(
        plan, table, visuals=AppConfig.read(CONFIG_DIR / "idhazh.json").visuals
    )
    values = [value for value in resolution.values if value.role is EncodingRole.QUANTITY]
    stranger = ElementTable.read(VISUAL_FIXTURES / "tables" / "wind.json")
    assert measure_displayed_values(values, stranger) == ChartEvidence.from_counts(
        displayed=3, derived=1, trusted=0
    )
    partial = table.model_copy(update={"elements": table.elements[:-1]})
    assert measure_displayed_values(values, partial) == ChartEvidence.from_counts(
        displayed=3, derived=1, trusted=2
    )
    assert measure_displayed_values([], table) == ChartEvidence.from_counts(
        displayed=0, derived=0, trusted=0
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"displayed_values": -1},
        {"displayed_values": 3.5},
        {"derived_values": 5},
        {"trusted_values": 5},
        {"derived_value_rate": None},
        {"derived_value_rate": 0.5},
        {"trusted_data_ratio": 0.75},
        {"trusted_data_ratio": 1.1},
    ],
)
def test_evidence_refuses_counts_and_rates_that_disagree(changes: dict[str, Any]) -> None:
    expected = ChartEvidence.from_counts(displayed=4, derived=1, trusted=4)
    with pytest.raises(ValidationError):
        ChartEvidence.model_validate(expected.model_dump(mode="json") | changes)


def test_empty_counts_require_null_rates() -> None:
    empty = ChartEvidence.from_counts(displayed=0, derived=0, trusted=0)
    with pytest.raises(ValidationError, match="derived_value_rate"):
        ChartEvidence.model_validate(empty.model_dump(mode="json") | {"derived_value_rate": 0})
