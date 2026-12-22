"""The independent Python replay keeps malformed visual detail off a successful item."""

import logging
from pathlib import Path

from pytest import LogCaptureFixture
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR
from support.prompts import WIND_TEXT, candidates_for, chart_data_over
from test_classify import a_reply

from idhazh import config
from idhazh.contracts.article import Article
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.visual_decision import VisualDecision
from idhazh.llm.server import Completion
from idhazh.stages.summarize_one_item import _decide_the_visual, _silent_recorder
from idhazh.telemetry.record import persist


def test_a_malformed_chart_answer_keeps_shape_diagnostics_off_the_success_detail(
    tmp_path: Path, caplog: LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="idhazh")
    settings = config.load(CONFIG_DIR)
    article = Article.read(CONTRACT_FIXTURES_DIR / "article" / "ok.json")
    summary = Summary.read(CONTRACT_FIXTURES_DIR / "summary" / "ok.json")
    table, data = chart_data_over(article, WIND_TEXT)
    recorder = _silent_recorder()
    recorder.note(**ItemHealthRow.read(
        CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json"
    ).model_dump(mode="json"))

    decision = _decide_the_visual(
        summary,
        Completion(
            content=a_reply(rows="model-only words"), finish_reason="stop"
        ),
        table,
        forms=data, candidates=candidates_for(table, WIND_TEXT), text=WIND_TEXT,
        settings=settings, date="2026-08-21",
        stamp={
            "version": VisualDecision.schema_version(), "model_id": "fixture-model",
            "decided_at": "2026-08-21T12:00:00Z",
        },
        run_id="2026-08-21-1", recorder=recorder,
    )
    row = ItemHealthRow.read(persist(tmp_path, recorder.close()))

    assert summary.status is SummaryStatus.OK and summary.summary
    assert row.outcome.value == "ok" and row.detail is None
    assert row.failed_field == "visual.rows"
    assert row.failed_rule == "list_type"
    assert decision.rationale and row.failed_field in decision.rationale
    assert row.failed_rule in decision.rationale
    assert "model-only words" not in caplog.text
    assert "input_value" not in caplog.text
