"""Does the Python Top stories client contract match the TypeScript Zod schemas and routes?"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, cast

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh.contracts.knobs.placement import PlacementConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.top_stories_selection import (
    SELECT_TOP_STORIES_PATH,
    TOP_STORIES_ALGORITHM,
    TOP_STORIES_CONTRACT_VERSION,
    SelectTopStoriesRequestPayload,
    TopStoriesPolicyPayload,
    TopStoriesSelectionResult,
    TopStoriesStats,
)
from idhazh.telemetry.publish.top_stories import (
    _PLACEMENT_SELECTION_KNOBS,
    _UI_SELECTION_KNOBS,
)
from utilities.digest_publish import _top_stories_origin_from_map, committed_top_stories_origin

from .test_native_typescript_bindings import normalized_shape

pytestmark = pytest.mark.contract

_EXPORT_SCRIPT = """
import {
  GET_TOP_STORIES_HEALTH_PATH,
  SELECT_TOP_STORIES_PATH,
  TOP_STORIES_HTTP_VERSION,
} from "./src/declare-api-paths.ts";
import {
  TOP_STORIES_ALGORITHM,
  TOP_STORIES_CONTRACT_VERSION,
  TopStoriesPolicySchema,
  exportTopStoriesJsonSchemas,
} from "./src/declare-selection-contracts.ts";

console.log(JSON.stringify({
  http_version: TOP_STORIES_HTTP_VERSION,
  select_path: SELECT_TOP_STORIES_PATH,
  health_path: GET_TOP_STORIES_HEALTH_PATH,
  contract_version: TOP_STORIES_CONTRACT_VERSION,
  algorithm: TOP_STORIES_ALGORITHM,
  default_policy: TopStoriesPolicySchema.parse({}),
  schemas: exportTopStoriesJsonSchemas(),
}));
"""


@pytest.fixture(scope="module")
def top_stories_ts_contract() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Top stories contract binding gate"
    completed = subprocess.run(
        [bun, "--no-install", "--eval", _EXPORT_SCRIPT],
        cwd=REPO_ROOT / "services" / "top-stories",
        text=True,
        capture_output=True,
        check=True,
    )
    return cast(dict[str, Any], json.loads(completed.stdout))


def _without_defaults(shape: Any) -> Any:
    """Strip schema default annotations when comparing request/response wire shapes."""
    if not isinstance(shape, tuple):
        return shape
    tag = shape[0]
    if tag == "object":
        fields = {
            name: (required, _without_defaults(child))
            for name, (required, child) in shape[1].items()
        }
        return ("object", fields)
    if tag == "array":
        return ("array", _without_defaults(shape[1]))
    if tag == "union":
        return ("union", tuple(_without_defaults(branch) for branch in shape[1]))
    if tag == "record":
        return ("record", shape[1], _without_defaults(shape[2]))
    if tag == "enum":
        return ("enum", shape[1])
    return (tag,)


def test_top_stories_routes_and_protocol_constants_match_typescript(
    top_stories_ts_contract: dict[str, Any],
) -> None:
    assert top_stories_ts_contract["select_path"] == SELECT_TOP_STORIES_PATH
    assert top_stories_ts_contract["contract_version"] == TOP_STORIES_CONTRACT_VERSION
    assert top_stories_ts_contract["http_version"] == TOP_STORIES_CONTRACT_VERSION
    assert top_stories_ts_contract["algorithm"] == TOP_STORIES_ALGORITHM


def test_top_stories_request_and_response_shapes_match_zod_json_schemas(
    top_stories_ts_contract: dict[str, Any],
) -> None:
    ts_schemas = top_stories_ts_contract["schemas"]
    py_request = SelectTopStoriesRequestPayload.model_json_schema()
    py_response = TopStoriesSelectionResult.model_json_schema()

    ts_request = ts_schemas["select_top_stories_request"]
    ts_response = ts_schemas["select_top_stories_response"]

    assert _without_defaults(normalized_shape(ts_request, ts_request)) == _without_defaults(
        normalized_shape(py_request, py_request)
    )
    assert _without_defaults(normalized_shape(ts_response, ts_response)) == _without_defaults(
        normalized_shape(py_response, py_response)
    )


def test_top_stories_stats_enforces_funnel_recall_and_cap_tax_invariants() -> None:
    valid: dict[str, Any] = {
        "items_in": 5,
        "eligible_items": 4,
        "candidate_count": 3,
        "selected_count": 2,
        "real_reason_count": 2,
        "from_yesterday_count": 1,
        "yesterday_overflow_count": 0,
        "under_leading_min": False,
        "eligible_multi_outlet_clusters": 2,
        "selected_multi_outlet_clusters": 1,
        "omitted_band_low": 1,
        "omitted_truncated": 0,
        "omitted_clock_not_feed": 0,
        "omitted_folded_into_cluster": 0,
        "omitted_degenerate_text": 0,
        "omitted_boilerplate_cluster": 0,
        "omitted_no_reason": 1,
        "omitted_desk_full": 1,
        "omitted_source_cap": 0,
        "omitted_cluster_cap": 0,
        "omitted_subject_cap": 0,
        "omitted_block_full": 0,
        "cutoff_score": 0.7,
        "best_uncapped_omitted_score": None,
        "capped_above_cutoff_count": 1,
        "best_capped_score": 0.9,
    }
    assert TopStoriesStats.model_validate(valid).items_in == 5

    for mutation in (
        {"items_in": 6},
        {"eligible_items": 5},
        {"selected_multi_outlet_clusters": 3},
        {"yesterday_overflow_count": 2},
        {"real_reason_count": 3},
        {"omitted_desk_full": 0},
        {"capped_above_cutoff_count": 0, "best_capped_score": 0.9},
        {"capped_above_cutoff_count": 1, "best_capped_score": 0.7},
        {
            "selected_count": 0,
            "under_leading_min": True,
            "real_reason_count": 0,
            "from_yesterday_count": 0,
            "selected_multi_outlet_clusters": 0,
            "capped_above_cutoff_count": 0,
            "best_capped_score": None,
            "cutoff_score": 0.5,
        },
    ):
        with pytest.raises(ValidationError):
            TopStoriesStats.model_validate({**valid, **mutation})


def test_top_stories_default_policy_matches_python_config_defaults(
    top_stories_ts_contract: dict[str, Any],
) -> None:
    ts_defaults = top_stories_ts_contract["default_policy"]
    ui = UiConfig()
    placement = PlacementConfig()
    config_defaults = {
        "leading_stories": ui.leading_stories,
        "leading_per_desk": ui.leading_per_desk,
        "leading_min": ui.leading_min,
        "lead_cluster_floor": ui.lead_cluster_floor,
        "lead_shared_subject_weight": ui.lead_shared_subject_weight,
        "lead_max_yesterday": ui.lead_max_yesterday,
        "lead_rank_weight": ui.lead_rank_weight,
        "lead_multi_outlet_floor": ui.lead_multi_outlet_floor,
        "lead_multi_outlet_weight": ui.lead_multi_outlet_weight,
        "lead_multi_outlet_cap": ui.lead_multi_outlet_cap,
        "lead_cluster_min_summary_words": ui.lead_cluster_min_summary_words,
        "freshness_offset_hours": placement.freshness_offset_hours,
        "freshness_scale_hours": placement.freshness_scale_hours,
        "freshness_decay_at_scale": placement.freshness_decay_at_scale,
    }
    assert config_defaults == ts_defaults


def test_committed_top_stories_listener_matches_hono_server_config() -> None:
    raw = json.loads((CONFIG_DIR / "hono-server.json").read_text(encoding="utf-8"))
    listener = raw["listeners"]["top-stories"]
    expected = f"http://{listener['hostname']}:{listener['port']}"
    assert committed_top_stories_origin(CONFIG_DIR) == expected
    with pytest.raises(ValueError, match="current listener map"):
        _top_stories_origin_from_map({**raw, "version": "2026-12-17"})
    with pytest.raises(KeyError):
        _top_stories_origin_from_map({
            **raw, "listeners": {"assembly": listener},
        })


def _valid_selected_top_story_row(**overrides: Any) -> dict[str, Any]:
    return {
        "version": SelectedTopStoryRow.schema_version(),
        "date": "2026-12-05",
        "run_id": "2026-12-05-1",
        "digest_revision": 1,
        "digest_sha256": "a" * 64,
        "assembly_git_sha": "b" * 40,
        "algorithm": TOP_STORIES_ALGORITHM,
        "algorithm_version": TOP_STORIES_CONTRACT_VERSION,
        "selection_config_sha256": "c" * 64,
        "position": 1,
        "leads_selected": 3,
        "item_id": "world-01",
        "desk": "world",
        "source_id": "feed-1",
        "cluster_anchor_item_id": "world-01",
        "score": 1.5,
        "rank_score": 1.2,
        "shared_subject_term": 0.0,
        "multi_outlet_term": 0.3,
        "also_covered_by": 3,
        "faithful_outlets_today": 3,
        "freshness": 1.0,
        "reason_kind": "multi-outlet-cluster",
        "from_yesterday": False,
        "from_desk_fallback": False,
        **overrides,
    }


def test_selected_top_story_row_enforces_position_dates_finiteness_and_additive_nulls() -> None:
    minimal = SelectedTopStoryRow.model_validate(
        _valid_selected_top_story_row(
            version="2026-12-04",
            rank_score=None,
            also_covered_by=None,
        )
    )
    assert minimal.rank_score is None
    assert minimal.also_covered_by is None
    assert minimal.rank_term is None
    assert minimal.desk == _valid_selected_top_story_row()["desk"]
    assert minimal.age_hours is None
    assert minimal.primary_subject_id is None
    with_attribution = SelectedTopStoryRow.model_validate(
        _valid_selected_top_story_row(
            desk=None,
            rank_term=1.2,
            age_hours=2.5,
            primary_subject_id="nvidia",
        )
    )
    assert with_attribution.desk is None
    assert with_attribution.rank_term == 1.2
    assert with_attribution.age_hours == 2.5
    assert with_attribution.primary_subject_id == "nvidia"
    assert "title" not in SelectedTopStoryRow.model_fields
    assert "reason" not in SelectedTopStoryRow.model_fields
    assert (_UI_SELECTION_KNOBS | _PLACEMENT_SELECTION_KNOBS) == set(
        TopStoriesPolicyPayload.model_fields
    )

    for bad in (
        {"position": 0},
        {"position": 4, "leads_selected": 3},
        {"date": "2026-02-29"},
        {"algorithm_version": "2026-02-29"},
        {"freshness": -0.1},
        {"freshness": float("nan")},
        {"shared_subject_term": -0.01},
        {"multi_outlet_term": float("inf")},
        {"score": float("nan")},
        {"rank_term": float("nan")},
        {"age_hours": -0.1},
        {"age_hours": float("inf")},
        {"primary_subject_id": "Not A Slug"},
        {"title": "untrusted headline"},
    ):
        with pytest.raises(ValidationError):
            SelectedTopStoryRow.model_validate(_valid_selected_top_story_row(**bad))


def _valid_selection_run_row(**overrides: Any) -> dict[str, Any]:
    return {
        "version": SelectionRunRow.schema_version(),
        "date": "2026-12-05",
        "run_id": "2026-12-05-1",
        "digest_revision": 1,
        "digest_sha256": "a" * 64,
        "assembly_git_sha": "b" * 40,
        "selection_mode": "api",
        "algorithm": TOP_STORIES_ALGORITHM,
        "algorithm_version": TOP_STORIES_CONTRACT_VERSION,
        "selection_config_sha256": "c" * 64,
        "items_in": 12,
        "selected_count": 3,
        "real_reason_count": 3,
        "from_yesterday_count": 1,
        "under_leading_min": False,
        "eligible_items": 8,
        "candidate_count": 6,
        "yesterday_overflow_count": 0,
        "eligible_multi_outlet_clusters": 2,
        "selected_multi_outlet_clusters": 1,
        "omitted_band_low": 1,
        "omitted_truncated": 1,
        "omitted_clock_not_feed": 1,
        "omitted_folded_into_cluster": 1,
        "omitted_degenerate_text": 0,
        "omitted_boilerplate_cluster": 0,
        "omitted_no_reason": 2,
        "omitted_desk_full": 1,
        "omitted_source_cap": 1,
        "omitted_cluster_cap": 0,
        "omitted_subject_cap": 0,
        "omitted_block_full": 1,
        "cutoff_score": 1.1,
        "best_uncapped_omitted_score": 0.9,
        "capped_above_cutoff_count": 1,
        "best_capped_score": 1.75,
        **overrides,
    }


def test_selection_run_row_validates_api_blackout_and_legacy_fallback_invariants() -> None:
    api_row = SelectionRunRow.model_validate(_valid_selection_run_row())
    assert api_row.selection_mode == "api"
    assert api_row.capped_above_cutoff_count == 1
    assert "title" not in SelectionRunRow.model_fields
    assert "reason" not in SelectionRunRow.model_fields
    assert "summary" not in SelectionRunRow.model_fields

    blackout = SelectionRunRow.model_validate(
        _valid_selection_run_row(
            items_in=4,
            selected_count=0,
            real_reason_count=0,
            from_yesterday_count=0,
            under_leading_min=True,
            eligible_items=3,
            candidate_count=2,
            yesterday_overflow_count=0,
            eligible_multi_outlet_clusters=1,
            selected_multi_outlet_clusters=0,
            omitted_band_low=1,
            omitted_truncated=0,
            omitted_clock_not_feed=0,
            omitted_folded_into_cluster=0,
            omitted_degenerate_text=0,
            omitted_boilerplate_cluster=0,
            omitted_no_reason=1,
            omitted_desk_full=0,
            omitted_source_cap=0,
            omitted_cluster_cap=0,
            omitted_subject_cap=0,
            omitted_block_full=0,
            cutoff_score=None,
            best_uncapped_omitted_score=None,
            capped_above_cutoff_count=0,
            best_capped_score=None,
        )
    )
    assert blackout.under_leading_min is True
    assert blackout.cutoff_score is None

    legacy = SelectionRunRow.model_validate(
        {
            "version": SelectionRunRow.schema_version(),
            "date": "2026-12-05",
            "run_id": "2026-12-05-1",
            "digest_revision": 1,
            "digest_sha256": "a" * 64,
            "assembly_git_sha": "b" * 40,
            "selection_mode": "fallback-legacy",
            "algorithm": "legacy-leading-stories",
            "algorithm_version": "2026-12-05",
            "selection_config_sha256": "c" * 64,
            "items_in": 5,
            "selected_count": 3,
            "real_reason_count": 2,
            "from_yesterday_count": 1,
            "under_leading_min": False,
        }
    )
    assert legacy.eligible_items is None
    assert legacy.cutoff_score is None
    assert legacy.omitted_desk_full is None

    for bad_api in (
        {"date": "2026-02-29"},
        {"algorithm_version": "2026-02-29"},
        {"real_reason_count": 4},
        {"from_yesterday_count": 4},
        {"selected_count": 13},
        {"items_in": 13},
        {"eligible_items": 9},
        {"candidate_count": 5},
        {"selected_multi_outlet_clusters": 3},
        {"yesterday_overflow_count": 2},
        {"omitted_desk_full": None},
        {"omitted_block_full": 0, "best_uncapped_omitted_score": 0.9},
        {"omitted_block_full": 1, "best_uncapped_omitted_score": None},
        {"capped_above_cutoff_count": 0, "best_capped_score": 1.75},
        {"capped_above_cutoff_count": 1, "best_capped_score": 1.1},
        {"capped_above_cutoff_count": 3},
        {
            "selected_count": 0,
            "under_leading_min": True,
            "real_reason_count": 0,
            "from_yesterday_count": 0,
            "selected_multi_outlet_clusters": 0,
            "omitted_block_full": 0,
            "capped_above_cutoff_count": 0,
            "best_capped_score": None,
            "best_uncapped_omitted_score": None,
            "cutoff_score": 0.5,
        },
        {"title": "untrusted headline"},
    ):
        with pytest.raises(ValidationError):
            SelectionRunRow.model_validate(_valid_selection_run_row(**bad_api))

    for bad_legacy in (
        {"eligible_items": 0},
        {"omitted_band_low": 0},
        {"capped_above_cutoff_count": 0},
        {"cutoff_score": 1.0},
    ):
        with pytest.raises(ValidationError):
            SelectionRunRow.model_validate({**legacy.model_dump(), **bad_legacy})
