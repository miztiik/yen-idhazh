"""Do ledger serializers and the canary writer keep the declared column names and order?"""

from __future__ import annotations

import re

import pytest
from support.paths import REPO_ROOT, read_text

from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.item_health import ItemHealthRow

pytestmark = pytest.mark.contract


def test_the_eval_ledger_columns_are_defined_once() -> None:
    columns = EvalRow.csv_columns()
    assert len(set(columns)) == len(columns)
    for required in ("date", "source_url", "title", "url_key", "band", "version"):
        assert required in columns, "a ledger row must still mean something after a prune"


def test_the_item_health_ledger_columns_are_defined_once() -> None:
    assert ItemHealthRow.csv_columns() == (
        "version",
        "date",
        "run_id",
        "item_id",
        "url_key",
        "source_id",
        "stage",
        "outcome",
        "code",
        "source_words",
        "summary_words",
        "detail",
        "summarize_ms",
        "prefill_ms",
        "decode_ms",
        "input_tokens",
        "output_tokens",
        "cached_tokens",
        "source_words_before_cap",
        "machine_shard",
        "machine_job",
        "machine_pipeline_name",
        "machine_task_name",
        "model_calls",
        "label_kind",
        "label_input_tokens",
        "label_cached_tokens",
        "summary_kind",
        "summary_input_tokens",
        "summary_cached_tokens",
        "truncation_cap_tokens",
        "selection_score",
        "tier",
        "published_at",
        "time_source",
        "item_started_at",
        "item_ended_at",
        "item_index",
        "shard_item_count",
        "queue_wait_ms",
        "label_ms",
        "summary_ms",
        "visual_plan_ms",
        "faithfulness_ms",
        "item_total_ms",
        "stage_gap_ms",
        "label_finish_reason",
        "summary_finish_reason",
        "model_id",
        "model_quantisation",
        "n_ctx_configured",
        "n_parallel",
        "n_threads",
        "n_batch",
        "summary_budget_tokens",
        "temperature",
        "failed_rule",
        "os_swap_free_bytes",
        "os_swap_total_bytes",
        "planned_type",
        "rendered_type",
        "downgrade_depth",
        "marks",
        "analyze_ms",
        "section_ids",
        "tags",
        "article_kind",
        "sentiment",
        "stance_on_change",
        "stance_on_economic_power",
        "stance_on_state_power",
        "stance_on_borders",
        "stance_on_personal_sphere",
    )


def test_the_feed_health_ledger_columns_are_defined_once() -> None:
    """Appending columns keeps an older positional header readable as a prefix."""
    assert FeedHealthRow.csv_columns() == (
        "version",
        "run_id",
        "date",
        "feed_id",
        "checked_at",
        "outcome",
        "status",
        "items",
        "detail",
        "endpoint_key",
        "robots_outcome",
        "robots_checked_at",
        "robots_status",
        "target_attempted",
        "publisher_id",
    )


def test_the_canary_writes_every_column_the_item_health_ledger_defines() -> None:
    """The JavaScript canary's header must match the Python row it writes."""
    source = read_text(REPO_ROOT / "frontend" / "scripts" / "build-canary.mjs")
    declared = re.search(r"const COLUMNS = \[(.*?)\];", source, re.DOTALL)
    assert declared is not None, "build-canary.mjs no longer declares a COLUMNS array"
    assert tuple(re.findall(r"'([^']+)'", declared.group(1))) == ItemHealthRow.csv_columns()
