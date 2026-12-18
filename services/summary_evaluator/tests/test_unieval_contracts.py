"""Verify exact four-score requests, configured modes and honest completed results."""

import json

import pytest
from pydantic import ValidationError
from summary_evaluator_cases.contract_examples import REPOSITORY, example_previous_unieval_result
from summary_evaluator_cases.unieval_cases import read_unieval_recordings

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.load_scorer_settings import load_unieval_settings
from summary_evaluator.unieval.contracts.previous_selected_unieval_result import (
    PreviousSelectedUnievalResult,
)
from summary_evaluator.unieval.contracts.previous_unieval_result import PreviousUnievalResult
from summary_evaluator.unieval.contracts.unieval_contract import (
    DIMENSIONS,
    UNIEVAL_RESULT_VERSION,
    UNIEVAL_SCORING_VERSION,
    SourceMode,
)
from summary_evaluator.unieval.contracts.unieval_error import POLICIES, UnievalError
from summary_evaluator.unieval.contracts.unieval_recording import UnievalRecordingInputs
from summary_evaluator.unieval.contracts.unieval_request import UnievalRequest
from summary_evaluator.unieval.contracts.unieval_result import UnievalResult


def test_optional_reference_and_strict_controls_preserve_original_text() -> None:
    request = UnievalRequest(
        source_text=" Source body. \n",
        summary_text=" Generated answer. ",
        reference_summary_text="\nIndependent reference. ",
    )
    assert request.source_text == " Source body. \n"
    assert request.reference_summary_text == "\nIndependent reference. "
    schema = UnievalRequest.model_json_schema()
    assert set(schema["required"]) == {"source_text", "summary_text"}
    assert UnievalRequest(source_text="Source.", summary_text="Summary.").model_dump() == {
        "source_text": "Source.", "summary_text": "Summary.",
    }
    assert "consistency_source_mode" not in request.model_dump_json()
    for update in (
        {"reference_summary_text": ""},
        {"reference_summary_text": None},
        {"reference_summary_text": " \n"},
        {"evaluate_relevance": None},
        {"evaluate_relevance": 0},
        {"evaluate_relevance": 1},
        {"evaluate_relevance": "false"},
        {"evaluate_relevance": "true"},
        {"consistency_source_mode": None},
        {"consistency_source_mode": ""},
        {"consistency_source_mode": " full_source_prompt"},
        {"consistency_source_mode": "all_source_windows "},
        {"consistency_source_mode": False},
        {"consistency_source_mode": ["full_source_prompt"]},
        {"consistency_source_mode": "retrieved_source_passages"},
        {"summary_text": True},
        {"destination": "PrivateValueCanary"},
    ):
        with pytest.raises(ValidationError):
            UnievalRequest.model_validate({**request.model_dump(), **update})


def test_named_settings_freeze_all_assets_and_source_geometry() -> None:
    api = load_scorer_api_settings(
        REPOSITORY / "config" / "summary-evals" / "api.json", "unieval"
    )
    settings = load_unieval_settings(REPOSITORY, api)
    assert settings.version == UNIEVAL_SCORING_VERSION
    assert settings.scoring.evaluate_relevance is False
    assert settings.listener == api.listener
    assert settings.scoring.consistency_source_mode == "full_source_prompt"
    assert settings.assets.model.revision == "ed8da5a8aa01b19d49a5f8738d382ced54b73ad0"
    assert settings.prompts.relevance.format(summary="Answer", reference="Reference")
    changed = settings.model_dump(mode="json")
    changed["scoring"]["source_overlap_tokens"] = changed["scoring"]["source_window_tokens"]
    with pytest.raises(ValidationError):
        type(settings).model_validate_json(json.dumps(changed))


def test_recordings_have_no_fabricated_missing_or_out_of_range_scores() -> None:
    _, predictions, identity = read_unieval_recordings()
    assert identity.loaded_revision == identity.tokenizer_revision
    assert all(
        0 <= comparison.score <= 1 for case in predictions.cases for comparison in case.comparisons
    )
    assert set(DIMENSIONS) == {"fluency", "coherence", "consistency", "relevance"}
    schema = UnievalResult.model_json_schema()
    assert schema["version"] == UNIEVAL_RESULT_VERSION
    assert set(schema["$defs"]["UnievalScores"]["properties"]) == set(DIMENSIONS)


def test_previous_result_reader_keeps_required_four_scores_and_original_identity() -> None:
    original = example_previous_unieval_result("a" * 64).model_dump_json()
    saved = PreviousUnievalResult.model_validate_json(original)
    assert saved.version == "2026-11-04"
    assert saved.model_dump_json() == original
    payload = saved.model_dump(mode="json")
    payload["scores"]["relevance"] = None
    with pytest.raises(ValidationError, match="all four"):
        PreviousUnievalResult.model_validate_json(json.dumps(payload))
    payload = saved.model_dump(mode="json")
    payload["effective_settings"]["evaluate_relevance"] = False
    with pytest.raises(ValidationError):
        PreviousUnievalResult.model_validate_json(json.dumps(payload))


def test_previous_recording_reader_keeps_required_reference_and_original_controls() -> None:
    saved = UnievalRecordingInputs.model_validate_json(
        (REPOSITORY / "tests" / "fixtures" / "unieval-evaluator" / "model-inputs.json").read_bytes()
    )
    payload = saved.model_dump(mode="json")
    assert saved.version == "2026-11-04"
    assert "evaluate_relevance" not in payload["cases"][0]["request"]
    assert "evaluate_relevance" not in payload["cases"][0]["controls"]
    del payload["cases"][0]["request"]["reference_summary_text"]
    with pytest.raises(ValidationError):
        UnievalRecordingInputs.model_validate_json(json.dumps(payload))


@pytest.mark.parametrize(
    "mutation",
    [
        {"input_tokens": None},
        {"allowed_tokens": None},
        {"input_tokens": 16},
        {"input_tokens": 15},
        {"input_tokens": -1},
        {"input_tokens": True},
        {"allowed_tokens": 0},
        {"allowed_tokens": "16"},
        {"dimension": "consistency"},
        {"index": None},
        {"code": "WINDOW_BUDGET_INSUFFICIENT"},
    ],
)
def test_measured_refusals_require_a_strict_pair_and_actual_comparison(
    mutation: dict[str, object],
) -> None:
    error = UnievalError.from_code(
        "COHERENCE_INPUT_TOO_LONG", "coherence", 0, input_tokens=17, allowed_tokens=16,
    )
    assert UnievalError.model_validate_json(error.model_dump_json()) == error
    payload = {**error.model_dump(), **mutation}
    if mutation.get("code") == "WINDOW_BUDGET_INSUFFICIENT":
        payload["message"] = POLICIES["WINDOW_BUDGET_INSUFFICIENT"].message
    with pytest.raises(ValidationError):
        UnievalError.model_validate(payload)


def test_frozen_selected_result_preserves_unmeasured_errors_without_a_current_writer() -> None:
    from summary_evaluator.unieval.contracts.previous_unieval_result import PREVIOUS_POLICIES

    payload = example_previous_unieval_result("a" * 64).model_dump(mode="json")
    payload["version"] = "2026-11-08"
    payload["relevance_skip_reason"] = None
    payload["effective_settings"]["evaluate_relevance"] = True
    payload["status"] = "partial"
    payload["scores"]["coherence"] = None
    payload["work"]["coherence"]["completed"] = 0
    payload["errors"] = [{
        "code": "COHERENCE_INPUT_TOO_LONG", "dimension": "coherence", "index": None,
        "message": PREVIOUS_POLICIES["COHERENCE_INPUT_TOO_LONG"].message,
    }]
    encoded = json.dumps(payload).encode("utf-8")
    before = bytes(encoded)
    preserved = PreviousSelectedUnievalResult.model_validate_json(encoded)
    assert preserved.version == "2026-11-08"
    assert preserved.model_dump(mode="json") == payload
    assert encoded == before and "input_tokens" not in preserved.errors[0].model_dump()
    with pytest.raises(ValidationError):
        UnievalResult.model_validate_json(encoded)
    payload["errors"][0].update({"input_tokens": 17, "allowed_tokens": 16})
    with pytest.raises(ValidationError):
        PreviousSelectedUnievalResult.model_validate_json(json.dumps(payload))


@pytest.mark.parametrize("mutation", [{"dimension": "fluency"}, {"index": 0}])
def test_window_geometry_cannot_be_relabelled_as_another_comparison(
    mutation: dict[str, object],
) -> None:
    error = UnievalError.from_code("WINDOW_BUDGET_INSUFFICIENT", "consistency")
    with pytest.raises(ValidationError):
        UnievalError.model_validate({**error.model_dump(), **mutation})


@pytest.mark.parametrize("default", [False, True])
@pytest.mark.parametrize("selected", [None, False, True])
@pytest.mark.parametrize("reference", [None, "  Exact reference.\n"])
def test_only_resolved_boolean_and_reference_presence_select_relevance(
    default: bool, selected: bool | None, reference: str | None,
) -> None:
    from summary_evaluator.unieval.resolve_unieval_selection import resolve_unieval_selection

    api = load_scorer_api_settings(
        REPOSITORY / "config" / "summary-evals" / "api.json", "unieval"
    )
    settings = load_unieval_settings(REPOSITORY, api)
    payload: dict[str, object] = {"source_text": "Source.", "summary_text": "Summary."}
    if selected is not None:
        payload["evaluate_relevance"] = selected
    if reference is not None:
        payload["reference_summary_text"] = reference
    request = UnievalRequest.model_validate(payload)
    controls, reason = resolve_unieval_selection(
        request, settings.scoring.model_copy(update={"evaluate_relevance": default})
    )
    enabled = default if selected is None else selected
    assert controls.evaluate_relevance is enabled
    assert controls.consistency_source_mode == settings.scoring.consistency_source_mode
    assert reason == (
        "disabled" if not enabled else "reference_not_supplied" if reference is None else None
    )
    assert request.reference_summary_text == reference


@pytest.mark.parametrize("default", ["full_source_prompt", "all_source_windows"])
@pytest.mark.parametrize("selected", [None, "full_source_prompt", "all_source_windows"])
def test_explicit_mode_overrides_configuration_without_selecting_relevance(
    default: SourceMode, selected: SourceMode | None,
) -> None:
    from summary_evaluator.unieval.resolve_unieval_selection import resolve_unieval_selection

    api = load_scorer_api_settings(
        REPOSITORY / "config" / "summary-evals" / "api.json", "unieval"
    )
    settings = load_unieval_settings(REPOSITORY, api)
    payload: dict[str, object] = {
        "source_text": " Source.\n", "summary_text": "Summary.",
        "reference_summary_text": " Unused independent reference.\n",
    }
    if selected is not None:
        payload["consistency_source_mode"] = selected
    request = UnievalRequest.model_validate(payload)
    configured = settings.scoring.model_copy(update={"consistency_source_mode": default})
    controls, reason = resolve_unieval_selection(request, configured)
    assert controls.consistency_source_mode == (default if selected is None else selected)
    assert controls.model_dump(exclude={"consistency_source_mode"}) == configured.model_dump(
        exclude={"consistency_source_mode"}
    )
    assert reason == "disabled" and request.reference_summary_text == payload[
        "reference_summary_text"
    ]
    assert request.consistency_source_mode == selected


def test_typescript_caller_wire_schemas_match_python_unieval_fields_and_vocabularies() -> None:
    import shutil
    import subprocess

    from summary_evaluator.serve_http.contracts.api_health import ApiHealth
    from summary_evaluator.serve_http.contracts.server_event import ApiDiagnosticData, ServerEvent
    from summary_evaluator.unieval.contracts.unieval_result import UnievalHealth

    bun = shutil.which("bun")
    caller_zod = REPOSITORY / "tools" / "summary-eval" / "node_modules" / "zod" / "package.json"
    if bun is None or not caller_zod.is_file():
        pytest.fail(
            "TypeScript UniEval wire binding requires Bun and tools/summary-eval dependencies. "
            "Run bun install --frozen-lockfile --cwd tools/summary-eval."
        )
    bridge = (
        REPOSITORY / "services" / "summary_evaluator" / "tests" / "check_unieval_wire_schemas.ts"
    )
    event = ServerEvent.diagnostic(
        ApiDiagnosticData(component="unieval", action="cancelled", level="ERROR", http_status=503)
    )
    with pytest.raises(ValidationError, match="UTC"):
        ServerEvent.model_validate_json(
            json.dumps({**event.model_dump(mode="json"), "time": "2026-12-17T01:00:00+01:00"})
        )
    completed = subprocess.run(
        [bun, "run", "--no-install", str(bridge)],
        cwd=REPOSITORY,
        capture_output=True,
        text=True,
        input=event.model_dump_json(),
        timeout=30,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr
    exported = json.loads(completed.stdout)

    def collect_enums(node: object) -> set[str]:
        if isinstance(node, dict):
            found = set(node.get("enum", ()))
            for child in node.values():
                found |= collect_enums(child)
            return found
        if isinstance(node, list):
            found = set()
            for item in node:
                found |= collect_enums(item)
            return found
        return set()

    py_err_schema = UnievalError.model_json_schema()
    py_health_schema = UnievalHealth.model_json_schema()
    assert tuple(exported["dimensions"]) == DIMENSIONS
    assert set(exported["errorCodes"]) == collect_enums(py_err_schema["properties"]["code"])
    assert set(exported["healthErrorCodes"]) == collect_enums(
        py_health_schema["properties"]["failure_code"]
    )
    assert exported["errorMessages"] == {
        code: policy.message for code, policy in POLICIES.items()
    }
    assert exported["httpStatuses"] == {
        code: policy.http_status for code, policy in POLICIES.items()
    }
    assert exported["acceptsEvent"]
    assert not exported["acceptsNonUtcEvent"]

    for name, py_model in (
        ("UnievalRequest", UnievalRequest),
        ("UnievalResult", UnievalResult),
        ("UnievalHealth", UnievalHealth),
        ("ApiHealth", ApiHealth),
        ("ServerEvent", ServerEvent),
    ):
        ts_schema = exported["schemas"][name]
        py_schema = py_model.model_json_schema()
        assert ts_schema["version"] == py_schema["version"], name
        assert set(ts_schema["properties"]) == set(py_schema["properties"]), name
        assert set(ts_schema["required"]) == set(py_schema["required"]), name
        assert ts_schema["additionalProperties"] is False, name
