"""Prove shared server, OpenAPI, error, and worker identity contracts without loading a model."""

import io
import json
from collections.abc import Iterator
from pathlib import Path
from typing import get_args

import pytest
from fastapi import FastAPI
from pydantic import ValidationError
from summary_evaluator_cases.contract_examples import (
    API_SETTINGS_FILE,
    REPOSITORY,
)

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.contracts.api_deployment_settings import ApiDeploymentSettings
from summary_evaluator.serve_http.contracts.api_health import ApiHealth, DisabledEvaluatorHealth
from summary_evaluator.serve_http.contracts.api_settings import (
    API_SETTINGS_SCHEMA_VERSION,
    ApiSettings,
)
from summary_evaluator.serve_http.contracts.error_detail import ApiErrorDetail, ApiErrorResult
from summary_evaluator.serve_http.contracts.server_event import (
    SERVER_EVENT_SCHEMA_VERSION,
    ApiDiagnosticData,
    ServerEvent,
)
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.serve_http.refuse_request import refuse_request
from summary_evaluator.serve_http.serve_api import create_app
from summary_evaluator.shared.contracts.api_paths import (
    API_HEALTH_PATH,
    API_SCHEMA_PATH,
)
from summary_evaluator.shared.contracts.base import SCHEMA_VERSION, NativeContract
from summary_evaluator.shared.contracts.error_policy import ERROR_POLICIES, ErrorCode
from summary_evaluator.shared.contracts.server_contract import SERVER_SCHEMA_VERSION, ServerContract
from summary_evaluator.shared.contracts.service_settings import StartupContext
from summary_evaluator.shared.contracts.worker_identity import WorkerIdentity
from summary_evaluator.unieval.contracts.unieval_contract import UNIEVAL_SCORING_VERSION
from summary_evaluator.unieval.contracts.unieval_request import UnievalRequest
from summary_evaluator.unieval.unieval_router import UNIEVAL_HEALTH_PATH, UNIEVAL_PATH


def test_fastapi_openapi_matches_native_omission_and_null_rules() -> None:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=API_SCHEMA_PATH)

    def accept_native_request(request: UnievalRequest) -> UnievalRequest:
        return request

    app.add_api_route(UNIEVAL_PATH, accept_native_request, methods=["POST"], response_model=None)
    schema = app.openapi()["components"]["schemas"]["UnievalRequest"]
    native = UnievalRequest.model_json_schema(mode="validation")
    assert schema["required"] == ["source_text", "summary_text"]
    assert schema["required"] == native["required"]
    assert schema["additionalProperties"] is False
    for field in UnievalRequest.model_fields:
        assert schema["properties"][field] == native["properties"][field]
        assert "null" not in json.dumps(schema["properties"][field])
        assert "default" not in schema["properties"][field]
    assert "version" not in schema["properties"]
    assert schema["version"] == UNIEVAL_SCORING_VERSION


@pytest.mark.parametrize(
    "contract",
    [
        ApiHealth,
        DisabledEvaluatorHealth,
        ApiErrorDetail,
        ApiErrorResult,
        ApiDiagnosticData,
    ],
)
def test_application_schemas_are_current_only_and_change_logged(
    contract: type[ServerContract],
) -> None:
    schema = contract.model_json_schema()
    assert schema["version"] == SERVER_SCHEMA_VERSION == "2026-12-17"
    assert schema["changelog"][0]["version"] == SERVER_SCHEMA_VERSION
    assert 1 <= len(schema["changelog"]) <= 5
    assert all("\n" not in entry["change"] for entry in schema["changelog"])
    assert schema["additionalProperties"] is False


@pytest.mark.parametrize("contract", [ApiSettings, ApiDeploymentSettings])
def test_api_settings_have_their_own_date_and_required_strict_trace_mode(
    contract: type[ServerContract],
) -> None:
    schema = contract.model_json_schema()
    assert schema["version"] == API_SETTINGS_SCHEMA_VERSION == "2026-12-17"
    assert schema["changelog"][0]["version"] == API_SETTINGS_SCHEMA_VERSION
    assert schema["properties"]["version"]["const"] == API_SETTINGS_SCHEMA_VERSION
    assert schema["properties"]["propagate_trace_context"]["type"] == "boolean"
    assert "propagate_trace_context" in schema["required"]
    assert "2026-11-07" in schema["readCompatibility"]
    assert ApiHealth.model_json_schema()["version"] == SERVER_SCHEMA_VERSION == "2026-12-17"


def test_scorer_envelope_has_its_own_date_and_nonnullable_optional_carriers() -> None:
    schema = ServerEvent.model_json_schema()
    assert schema["version"] == SERVER_EVENT_SCHEMA_VERSION == "2026-12-17"
    assert schema["changelog"][0]["version"] == SERVER_EVENT_SCHEMA_VERSION
    assert 1 <= len(schema["changelog"]) <= 5
    assert all("\n" not in entry["change"] for entry in schema["changelog"])
    assert schema["additionalProperties"] is False
    assert schema["readCompatibility"] == (
        "read_and_preserve; absent carriers stay omitted; present carriers must validate"
    )
    assert "version" not in schema["properties"]
    assert schema["properties"]["specversion"]["const"] == "1.0"
    for name in ("traceparent", "tracestate"):
        field = schema["properties"][name]
        assert name not in schema["required"]
        assert field["type"] == "string"
        assert "null" not in json.dumps(field) and "default" not in field
    assert ApiDiagnosticData.model_json_schema()["version"] == SERVER_SCHEMA_VERSION


@pytest.mark.parametrize("code", ["HOST_FORBIDDEN", "ORIGIN_FORBIDDEN"])
def test_local_refusal_keeps_the_declared_safe_shape_and_http_status(code: ErrorCode) -> None:
    assert set(get_args(ErrorCode)) == set(ERROR_POLICIES)
    policy = ERROR_POLICIES[code]
    response = refuse_request(code, policy.message, 403)
    observed = ApiErrorResult.model_validate_json(bytes(response.body))
    assert response.status_code == 403 and response.media_type == "application/json"
    assert observed.model_dump() == {
        "error": {"code": code, "message": policy.message, "type": "api_error"}
    }


def test_actual_evaluator_openapi_has_only_dated_routes_and_resolvable_native_schemas() -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    app = create_app(
        api,
        REPOSITORY,
        writer=EventWriter(api.logging, io.StringIO()),
    )
    assert app.state.unieval.worker.process is None
    assert not hasattr(app.state, "forwarder")
    assert not hasattr(app.state, "controller")
    assert app.openapi_url == "/api/2026-11-05/get-summary-evaluator-schema"
    schema = app.openapi()
    assert set(app.state.components) == {"unieval"}
    assert schema["info"]["title"] == "summary-evaluator"
    assert schema["info"]["version"] == SERVER_SCHEMA_VERSION
    assert set(schema["paths"]) == {
        "/api/2026-11-05/evaluate-summary-unieval",
        "/api/2026-11-05/get-unieval-health",
        "/api/2026-11-05/get-summary-evaluator-health",
    }
    assert set(ApiHealth.model_fields) == {
        "version",
        "service_instance_id",
        "enabled_routes",
        "status",
        "unieval",
        "log_file",
        "log_available",
    }

    def references(value: object) -> Iterator[str]:
        if isinstance(value, dict):
            for name, child in value.items():
                if name == "$ref":
                    assert isinstance(child, str)
                    yield child
                else:
                    yield from references(child)
        elif isinstance(value, list):
            for child in value:
                yield from references(child)

    for reference in references(schema):
        prefix = "#/components/schemas/"
        assert reference.startswith(prefix), reference
        assert reference[len(prefix) :] in schema["components"]["schemas"], reference


def test_unieval_only_construction_reads_only_its_named_configuration(tmp_path: Path) -> None:
    config = tmp_path / "config" / "summary-evals" / "unieval-evaluator"
    config.mkdir(parents=True)
    (config / "settings.json").write_bytes(
        (
            REPOSITORY / "config" / "summary-evals" / "unieval-evaluator" / "settings.json"
        ).read_bytes()
    )
    from summary_evaluator.unieval.contracts.unieval_settings import AuthoredUnievalSettings

    authored = AuthoredUnievalSettings.model_validate_json((config / "settings.json").read_bytes())
    for named in authored.prompt_files.model_dump().values():
        target = tmp_path / "config" / named
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((REPOSITORY / "config" / named).read_bytes())
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    app = create_app(api, tmp_path, writer=EventWriter(api.logging, io.StringIO()))
    assert app.state.unieval.worker.process is None
    assert set(app.openapi()["paths"]) == {UNIEVAL_PATH, UNIEVAL_HEALTH_PATH, API_HEALTH_PATH}


def test_disabled_application_constructs_no_scorers_or_reads_their_configuration(
    tmp_path: Path,
) -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").model_copy(
        update={"enabled_routes": ()}
    )
    app = create_app(api, tmp_path, writer=EventWriter(api.logging, io.StringIO()))
    assert app.state.unieval is None
    assert not hasattr(app.state, "coverage")
    assert set(app.openapi()["paths"]) == {API_HEALTH_PATH}


@pytest.mark.parametrize("contract", [WorkerIdentity, StartupContext])
def test_shared_native_schemas_are_strict_versioned_and_change_logged(
    contract: type[NativeContract],
) -> None:
    schema = contract.model_json_schema()
    assert schema["version"] == SCHEMA_VERSION
    changes = schema["changelog"]
    assert 1 <= len(changes) <= 5
    assert changes[0]["version"] == SCHEMA_VERSION
    assert all(entry["change"] and "\n" not in entry["change"] for entry in changes)
    assert schema["additionalProperties"] is False


def test_worker_identity_requires_pin_or_reason_exclusively() -> None:
    valid = WorkerIdentity(
        generation=1, pid=42, start_ticks="1234", pin_unavailable_reason=None
    )
    assert valid.pid == 42
    with pytest.raises(ValidationError):
        WorkerIdentity(generation=1, pid=42, start_ticks=None, pin_unavailable_reason=None)
    with pytest.raises(ValidationError):
        WorkerIdentity(
            generation=1,
            pid=42,
            start_ticks="1234",
            pin_unavailable_reason="unsupported_platform",
        )
