"""Do explicit scorer selections resolve strict, independent, committed API listeners?"""

import json

import pytest
from pydantic import ValidationError

from summary_evaluator.serve_http.api_settings import (
    ApiConfiguration,
    ApiSettingsLoadError,
    resolve_scorer_api_settings,
    resolve_selected_api_settings,
)
from summary_evaluator.serve_http.contracts.api_deployment_settings import ApiDeploymentSettings
from summary_evaluator.serve_http.contracts.api_settings import (
    API_SETTINGS_SCHEMA_VERSION,
)
from summary_evaluator.serve_http.contracts.previous_api_settings import (
    PreviousApiDeploymentSettings,
    PreviousApiSettings,
    PreviousTracedApiDeploymentSettings,
    PreviousTracedApiSettings,
    PreviousTwoListenerApiDeploymentSettings,
)
from summary_evaluator.shared.contracts.process_identity import ProcessIdentity
from summary_evaluator.shared.contracts.worker_exit import WorkerExit


def current_deployment() -> dict[str, object]:
    return {
        "version": API_SETTINGS_SCHEMA_VERSION,
        "listeners": {
            "unieval": {
                "host": "127.0.0.1",
                "port": 3011,
                "max_body_bytes": 1024,
                "body_read_timeout_ms": 1000,
            }
        },
        "logging": {"level": "INFO", "max_event_bytes": 4096},
        "propagate_trace_context": True,
        "log_directory": "logs",
        "shutdown_timeout_ms": 15000,
    }


def previous_deployment(*, version: str) -> dict[str, object]:
    scorers = (
        (("hhem", 3010), ("unieval", 3011))
        if version in ("2026-11-08", "2026-11-07-two")
        else (("hhem", 3010), ("unieval", 3011), ("coverage", 3012))
    )
    return {
        "version": "2026-11-07" if version.startswith("2026-11-07") else version,
        "listeners": {
            scorer: {
                "host": "127.0.0.1",
                "port": port,
                "max_body_bytes": 1024,
                "body_read_timeout_ms": 1000,
            }
            for scorer, port in scorers
        },
        "logging": {"level": "INFO", "max_event_bytes": 4096},
        "log_directory": "logs",
        "shutdown_timeout_ms": 15000,
        **({"propagate_trace_context": True} if version == "2026-11-08" else {}),
    }


def test_current_deployment_resolves_standalone_unieval_listener() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    assert set(configured.listeners) == {"unieval"}
    selected = resolve_scorer_api_settings(configured, "unieval")
    assert selected.listener == configured.listeners["unieval"]
    assert selected.enabled_routes == ("unieval",)
    assert selected.logging == configured.logging
    assert selected.propagate_trace_context


def test_previous_2026_11_08_two_listener_settings_resolve_unieval_and_refuse_hhem() -> None:
    encoded = json.dumps(previous_deployment(version="2026-11-08"))
    with pytest.raises(ValidationError):
        ApiDeploymentSettings.model_validate_json(encoded)
    previous = ApiConfiguration.model_validate_json(encoded).root
    assert isinstance(previous, PreviousTracedApiDeploymentSettings)
    selected = resolve_scorer_api_settings(previous, "unieval")
    assert selected.version == API_SETTINGS_SCHEMA_VERSION
    assert selected.listener == previous.listeners["unieval"]
    assert selected.enabled_routes == ("unieval",)
    assert selected.propagate_trace_context is True
    for retired in ("hhem", "coverage"):
        with pytest.raises(ApiSettingsLoadError, match="maintained scorer"):
            resolve_scorer_api_settings(previous, retired)


def test_previous_2026_11_08_single_listener_settings_resolve_only_unieval() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    base = resolve_scorer_api_settings(configured, "unieval").model_dump(mode="json")
    base.update(version="2026-11-08", enabled_routes=["hhem", "unieval"])
    previous = ApiConfiguration.model_validate_json(json.dumps(base)).root
    assert isinstance(previous, PreviousTracedApiSettings)
    with pytest.raises(ApiSettingsLoadError, match="exactly one"):
        resolve_selected_api_settings(previous, None)
    selected = resolve_selected_api_settings(previous, ("unieval",))
    assert selected.enabled_routes == ("unieval",)
    assert selected.propagate_trace_context is True
    hhem_only = previous.model_copy(update={"enabled_routes": ("hhem",)})
    with pytest.raises(ApiSettingsLoadError, match="maintained scorer"):
        resolve_selected_api_settings(hhem_only, None)


def test_previous_three_listener_settings_resolve_only_unieval_with_propagation_disabled() -> None:
    encoded = json.dumps(previous_deployment(version="2026-11-07"))
    with pytest.raises(ValidationError):
        ApiDeploymentSettings.model_validate_json(encoded)
    previous = ApiConfiguration.model_validate_json(encoded).root
    assert isinstance(previous, PreviousApiDeploymentSettings)
    selected = resolve_scorer_api_settings(previous, "unieval")
    assert selected.listener == previous.listeners["unieval"]
    assert selected.enabled_routes == ("unieval",)
    assert not selected.propagate_trace_context
    for retired in ("hhem", "coverage"):
        with pytest.raises(ApiSettingsLoadError, match="maintained scorer"):
            resolve_scorer_api_settings(previous, retired)


def test_delivered_2026_11_07_two_listener_settings_have_their_own_strict_frozen_reader() -> None:
    payload = previous_deployment(version="2026-11-07-two")
    previous = ApiConfiguration.model_validate_json(json.dumps(payload)).root
    assert isinstance(previous, PreviousTwoListenerApiDeploymentSettings)
    with pytest.raises(ValidationError):
        PreviousApiDeploymentSettings.model_validate_json(json.dumps(payload))
    selected = resolve_scorer_api_settings(previous, "unieval")
    assert selected.version == API_SETTINGS_SCHEMA_VERSION
    assert not selected.propagate_trace_context
    assert selected.listener == previous.listeners["unieval"]
    with pytest.raises(ApiSettingsLoadError, match="maintained scorer"):
        resolve_scorer_api_settings(previous, "hhem")
    payload["propagate_trace_context"] = True
    with pytest.raises(ValidationError):
        ApiConfiguration.model_validate_json(json.dumps(payload))


def test_previous_2026_11_07_single_listener_selection_refuses_retired_scorers() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    original = resolve_scorer_api_settings(configured, "unieval")
    payload = original.model_dump(mode="json")
    payload.update(version="2026-11-07", enabled_routes=["hhem", "unieval", "coverage"])
    del payload["propagate_trace_context"]
    previous = ApiConfiguration.model_validate_json(json.dumps(payload)).root
    assert isinstance(previous, PreviousApiSettings)
    selected = resolve_scorer_api_settings(previous, "unieval")
    assert selected.listener == original.listener
    assert selected.enabled_routes == ("unieval",)
    assert not selected.propagate_trace_context
    with pytest.raises(ApiSettingsLoadError, match="exactly one"):
        resolve_selected_api_settings(previous, None)
    for retired in ("hhem", "coverage"):
        retired_only = previous.model_copy(update={"enabled_routes": (retired,)})
        with pytest.raises(ApiSettingsLoadError, match="maintained scorer"):
            resolve_selected_api_settings(retired_only, None)


def test_single_listener_projection_revalidates_frozen_bounds() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    single = resolve_scorer_api_settings(configured, "unieval")
    invalid = single.model_copy(update={"listener": single.listener.model_copy(update={"port": 0})})
    with pytest.raises(ValidationError):
        resolve_scorer_api_settings(invalid, "unieval")


@pytest.mark.parametrize("fault", ["missing", "unknown", "mixed", "version", "bound"])
def test_invalid_current_deployments_are_not_compatibility_fallbacks(fault: str) -> None:
    payload = current_deployment()
    listeners = payload["listeners"]
    assert isinstance(listeners, dict)
    if fault == "missing":
        del listeners["unieval"]
    elif fault == "unknown":
        listeners["unknown"] = listeners["unieval"]
    elif fault == "mixed":
        payload["listener"] = listeners["unieval"]
    elif fault == "version":
        payload["version"] = "2026-11-05"
    else:
        listeners["unieval"]["max_body_bytes"] = 0
    with pytest.raises(ValidationError):
        ApiConfiguration.model_validate_json(json.dumps(payload))


def test_modern_configuration_requires_an_explicit_singleton_selection() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    with pytest.raises(ApiSettingsLoadError):
        resolve_selected_api_settings(configured, None)
    with pytest.raises(ApiSettingsLoadError):
        resolve_selected_api_settings(configured, ())
    with pytest.raises(ApiSettingsLoadError):
        resolve_selected_api_settings(configured, ("hhem",))
    with pytest.raises(ApiSettingsLoadError):
        resolve_selected_api_settings(configured, ("unieval", "unieval"))
    assert resolve_selected_api_settings(configured, ("unieval",)).enabled_routes == ("unieval",)


def test_unambiguous_single_listener_selection_remains_explicit() -> None:
    configured = ApiDeploymentSettings.model_validate_json(json.dumps(current_deployment()))
    single = resolve_scorer_api_settings(configured, "unieval")
    assert resolve_selected_api_settings(single, None) == single


def test_process_and_worker_exit_contracts_do_not_invent_observations() -> None:
    with pytest.raises(ValidationError):
        ProcessIdentity(pid=1, start_ticks=None, pin_unavailable_reason=None)
    with pytest.raises(ValidationError):
        ProcessIdentity(pid=1, start_ticks="1", pin_unavailable_reason="unsupported_platform")
    with pytest.raises(ValidationError):
        WorkerExit(pid=None, exit_code=None, confirmed=True)
    with pytest.raises(ValidationError):
        WorkerExit(pid=1, exit_code=0, confirmed=None)
    assert WorkerExit(pid=None, exit_code=None, confirmed=None).confirmed is None
    assert WorkerExit(pid=1, exit_code=-9, confirmed=True).exit_code == -9


@pytest.mark.parametrize("invalid", [None, 0, 1, "true", "false", [], {}])
def test_invalid_current_trace_modes_never_fall_back_to_frozen_settings(
    invalid: object,
) -> None:
    payload = current_deployment()
    payload["propagate_trace_context"] = invalid
    with pytest.raises(ValidationError):
        ApiConfiguration.model_validate_json(json.dumps(payload))
    del payload["propagate_trace_context"]
    with pytest.raises(ValidationError):
        ApiConfiguration.model_validate_json(json.dumps(payload))


def test_trace_mode_substitution_reaches_effective_and_host_settings() -> None:
    from summary_evaluator.serve_http.compose_api import create_host_settings

    for enabled in (True, False):
        payload = current_deployment()
        payload["propagate_trace_context"] = enabled
        configured = ApiConfiguration.model_validate_json(json.dumps(payload)).root
        selected = resolve_scorer_api_settings(configured, "unieval")
        assert selected.propagate_trace_context is enabled
        assert create_host_settings(selected).propagate_trace_context is enabled
