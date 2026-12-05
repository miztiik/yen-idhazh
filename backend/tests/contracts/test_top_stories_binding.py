"""Does the Python Top stories client contract match the TypeScript Zod schemas and routes?"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, cast

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh.ask_top_stories import (
    SELECT_TOP_STORIES_PATH,
    TOP_STORIES_ALGORITHM,
    TOP_STORIES_CONTRACT_VERSION,
    SelectTopStoriesRequestPayload,
    TopStoriesSelectionResult,
    committed_assembly_origin,
)
from idhazh.contracts.knobs.placement import PlacementConfig
from idhazh.contracts.knobs.ui import UiConfig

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


def test_committed_assembly_listener_matches_hono_server_config() -> None:
    raw = json.loads((CONFIG_DIR / "hono-server.json").read_text(encoding="utf-8"))
    listener = raw["listeners"]["assembly"]
    expected = f"http://{listener['hostname']}:{listener['port']}"
    assert committed_assembly_origin(CONFIG_DIR) == expected
