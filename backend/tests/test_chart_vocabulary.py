"""Do configurable visual requests retain their facts and terminal outcomes through delivery?"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

import pytest
from support.models import a_markers
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, FIXTURES_DIR, read_text
from support.prompts import WIND_TEXT, candidates_for, chart_data_over, chart_reply_fields
from support.visual_plans import current_plan

from idhazh import config
from idhazh.classify import calls
from idhazh.classify.plan_visual_request import chart_capabilities
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.article import Article
from idhazh.contracts.element import ElementTable
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.summary import Summary
from idhazh.contracts.visual import VisualPlan, VisualType
from idhazh.contracts.visual_data import VisualData
from idhazh.contracts.visual_decision import (
    VisualDecision,
    VisualState,
)
from idhazh.render import asset_relpath, can_compile
from idhazh.stages import common
from idhazh.stages.summarize_one_item import _drawn
from idhazh.visual_outcomes import count_visual_outcomes, project_visual_outcome
from idhazh.visual_population import load_visual_population

pytestmark = [pytest.mark.visual, pytest.mark.contract]


@pytest.fixture(autouse=True)
def isolate_visual_outputs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(common, "PUBLIC_ROOT", tmp_path / "public" / "digest")
    monkeypatch.setattr(common, "STATE_ROOT", tmp_path / "state")


def settings(**knobs: object) -> config.Settings:
    loaded = config.load(CONFIG_DIR)
    app = loaded.app.model_dump(mode="json")
    app["visuals"].update(knobs)
    return replace(loaded, app=AppConfig.model_validate(app))


def inputs(**changed: object) -> tuple[Summary, VisualPlan, ElementTable]:
    root = FIXTURES_DIR / "visual-validator"
    table = ElementTable.read(root / "tables/wind.json")
    requested = VisualPlan.model_validate(
        current_plan(root / "plans/passes.json").model_dump(mode="json") | changed
    )
    summary = Summary.model_validate(
        json.loads(read_text(CONTRACT_FIXTURES_DIR / "summary/ok.json"))
        | {"item_id": table.item_id, "url_key": table.url_key}
    )
    return summary, requested, table


def draw(
    knobs: config.Settings, *,
    population: Mapping[VisualType, Sequence[int]] | None = None, **changed: object,
) -> VisualDecision:
    summary, requested, table = inputs(**changed)
    return _drawn(
        summary, requested, table, settings=knobs, date="2026-08-21",
        stamp={
            "version": VisualDecision.schema_version(), "model_id": "fixture-model",
            "decided_at": "2026-08-21T12:00:00Z",
        },
        run_id="2026-08-21-1", published_marks=population,
    )


def record(decision: VisualDecision, number: int) -> ItemHealthRow:
    return ItemHealthRow.model_validate(
        json.loads(read_text(CONTRACT_FIXTURES_DIR / "item-health-row/published.json"))
        | {"item_id": f"article-{number:016d}", **project_visual_outcome(decision)}
    )


def test_selection_controls_the_actual_request_grammar_and_the_stamp() -> None:
    article = Article.read(CONTRACT_FIXTURES_DIR / "article/ok.json")
    entry = config.load(CONFIG_DIR).models.summarizer
    off = settings(type_selection_enabled=False, enabled_types=["whowhat", "quotecard"]).app.visuals
    selected = settings(
        type_selection_enabled=True, enabled_types=["dot", "whowhat", "quotecard"]
    ).app.visuals
    markers = a_markers()
    table, data = chart_data_over(article, WIND_TEXT, visuals=selected)
    request = calls.build_visual_plan_request(
        [
            {"role": "system", "content": "Plan a chart."},
            {"role": "user", "content": calls.summary_user_turn("", WIND_TEXT)},
        ],
        "{}",
        data,
        model_id=entry.id,
        server=entry.server,
        sampling=entry.sampling,
        markers=markers,
        candidates=candidates_for(table, WIND_TEXT),
    )
    answer = chart_reply_fields(request["response_format"]["json_schema"]["schema"])
    assert chart_capabilities(selected) == (VisualType.DOT,)
    assert list(answer) == ["dot"]
    assert "Available chart types: dot." in request["messages"][-1]["content"]
    full = chart_reply_fields(calls.visual_plan_schema(visuals=off))
    assert list(full) == [
        kind.value for kind in VisualType if can_compile(kind)
    ]
    assert chart_reply_fields(calls.visual_plan_schema()) == full
    assert VisualPlan.json_schema()["$defs"]["VisualType"]["enum"] == [
        kind.value for kind in VisualType
    ]
    assert calls.prompt_inputs(markers=markers, visuals=off) == calls.prompt_inputs(markers=markers)
    assert calls.prompt_inputs(markers=markers, visuals=selected) != calls.prompt_inputs(
        markers=markers, visuals=off
    )
    assert "visual" not in calls.summary_turn_schema()["properties"]


def test_active_requests_offer_compiler_capabilities_and_keep_historical_names() -> None:
    active = config.load(CONFIG_DIR).app.visuals
    selected = [
        "bar", "dot", "line", "scatter", "bubble", "slope",
        "stacked_bar", "pie", "histogram",
    ]
    assert active.type_selection_enabled
    assert not active.downgrade_enabled
    assert [kind.value for kind in active.enabled_types] == selected
    answer = chart_reply_fields(calls.visual_plan_schema(visuals=active))
    assert list(answer) == selected
    assert set(active.select_types()) == {
        kind for kind in VisualType if can_compile(kind)
    }
    native = VisualPlan.json_schema()["$defs"]["VisualType"]["enum"]
    assert native == [kind.value for kind in VisualType]
    for historical in set(VisualType) - set(active.select_types()):
        _, plan, _ = inputs(type=historical)
        assert plan.type is historical


def test_mixed_requests_preserve_types_source_figures_and_metric_denominators() -> None:
    fixture = json.loads(read_text(FIXTURES_DIR / "chart-vocabulary/row1.json"))
    knobs = settings(downgrade_enabled=True, type_selection_enabled=False)
    population = {VisualType.BAR: tuple(fixture["history_marks"])}
    outcomes: list[ItemHealthRow] = []
    for number, case in enumerate(fixture["cases"], start=1):
        decision = draw(knobs, population=population, type=case["type"], purpose=case["purpose"])
        assert decision.planned_type == case["type"], case["name"]
        assert decision.downgrade_depth == case["depth"], case["name"]
        assert decision.rationale
        outcomes.append(record(decision, number))
        if decision.rendered_type is not None:
            assert decision.spec is not None
            data = VisualData.from_json(decision.spec)
            _, requested, table = inputs()
            known = {element.element_id: element for element in table.elements}
            actual = {mark.mark_id: mark for mark in data.marks}
            for source_id, mark_id in zip(
                requested.encodings.quantity, data.encoding.quantity, strict=True
            ):
                value = actual[mark_id].value
                original = known[source_id].value
                assert value is not None and original is not None
                assert Decimal(value) == Decimal(original)
                assert actual[mark_id].element_id == source_id
            assert decision.marks == len(data.encoding.quantity)
        else:
            assert decision.marks is None
        assert decision.rendered_type == case["rendered_type"], case["name"]

    counted = count_visual_outcomes(outcomes)
    assert counted.measured_requests == len(fixture["cases"])
    assert counted.requested_types["dot"] == 1
    assert counted.requested_types["comparison"] == 1
    assert counted.wasted_decode_rate == 2 / 3
    legacy = ItemHealthRow.read(CONTRACT_FIXTURES_DIR / "item-health-row/published.json")
    assert count_visual_outcomes([*outcomes, legacy]) == counted
    assert count_visual_outcomes([legacy]).wasted_decode_rate is None


def test_selected_names_limit_rendering_and_dot_keeps_grouped_evidence() -> None:
    population = {VisualType.BAR: (4,)}
    knobs = settings(downgrade_enabled=True, type_selection_enabled=True, enabled_types=["bar"])
    disabled = draw(knobs, population=population, type="dot")
    assert disabled.planned_type is VisualType.DOT and disabled.rendered_type is None
    assert disabled.rejection_reason is None
    assert disabled.deepest_downgrade_depth == 0
    assert disabled.gate_floor_applied is None
    assert draw(knobs, population=population).rendered_type is VisualType.BAR
    _, requested, _ = inputs()
    grouped = requested.encodings.model_dump(mode="json") | {"series": requested.encodings.category}
    grouped_dot = draw(
        settings(downgrade_enabled=True), population=population, type="dot", encodings=grouped
    )
    assert grouped_dot.rendered_type is VisualType.DOT


@pytest.mark.parametrize(
    ("history_marks", "selected_depth", "floor_applied"),
    [(4, 1, False), (8, 0, True)],
)
def test_downgrade_records_floor_effect_separately_from_selected_depth(
    history_marks: int,
    selected_depth: int,
    floor_applied: bool,
) -> None:
    decision = draw(
        settings(
            downgrade_enabled=True, type_selection_enabled=False,
            downgrade_floor_percentiles=[50],
        ),
        population={VisualType.BAR: (history_marks,)},
        type="comparison",
    )

    assert decision.downgrade_depth == selected_depth
    assert decision.deepest_downgrade_depth == 1
    assert decision.gate_floor_applied is floor_applied
    assert decision.rejection_reason is not None


def test_enabled_fallback_requires_real_input_and_cold_start_records_refusal() -> None:
    off = draw(settings(type_selection_enabled=False), type="comparison")
    assert off.planned_type is VisualType.COMPARISON and off.rendered_type is None
    assert off.rationale and "switched off" in off.rationale
    knobs = settings(downgrade_enabled=True, type_selection_enabled=False)
    with pytest.raises(ValueError, match="population"):
        draw(knobs, type="comparison")
    population = load_visual_population(
        common.STATE_ROOT, on="2026-08-21", visuals=knobs.app.visuals
    )
    refused = draw(knobs, population=population, type="comparison")
    assert refused.planned_type is VisualType.COMPARISON
    assert refused.rendered_type is None
    assert refused.gate_floor_applied is None
    assert refused.rationale and "floor" in refused.rationale


def test_a_failed_write_keeps_the_request_and_selected_depth_without_claiming_delivery(
    tmp_path: Path,
) -> None:
    summary, _, _ = inputs()
    occupied = tmp_path / "public" / asset_relpath("2026-08-21", summary.item_id)
    occupied.mkdir(parents=True)
    decision = draw(
        settings(downgrade_enabled=True, type_selection_enabled=False),
        population={VisualType.BAR: (4,)}, type="comparison"
    )
    assert decision.visual_state is VisualState.RENDER_FAILED
    assert decision.planned_type is VisualType.COMPARISON
    assert decision.downgrade_depth == 1
    assert decision.rendered_type is None and decision.marks is None
    assert decision.failure_detail
    assert count_visual_outcomes([record(decision, 1)]).wasted_decode_rate == 1
