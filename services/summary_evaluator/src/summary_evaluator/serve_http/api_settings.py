"""How is standalone UniEval's API configuration resolved without destination overrides?"""

from pathlib import Path
from typing import Annotated, get_args

from pydantic import Field, RootModel, ValidationError

from summary_evaluator.serve_http.contracts.api_deployment_settings import ApiDeploymentSettings
from summary_evaluator.serve_http.contracts.api_settings import (
    API_SETTINGS_SCHEMA_VERSION,
    ApiComponent,
    ApiSettings,
)
from summary_evaluator.serve_http.contracts.previous_api_settings import (
    PreviousApiDeploymentSettings,
    PreviousApiSettings,
    PreviousTracedApiDeploymentSettings,
    PreviousTracedApiSettings,
    PreviousTwoListenerApiDeploymentSettings,
)

ConfigurationSettings = (
    ApiDeploymentSettings
    | PreviousTracedApiDeploymentSettings
    | PreviousTwoListenerApiDeploymentSettings
    | PreviousApiDeploymentSettings
    | ApiSettings
    | PreviousTracedApiSettings
    | PreviousApiSettings
)

SingleListenerSettings = ApiSettings | PreviousTracedApiSettings | PreviousApiSettings
TracedSettings = (
    ApiSettings
    | ApiDeploymentSettings
    | PreviousTracedApiSettings
    | PreviousTracedApiDeploymentSettings
)


class ApiSettingsLoadError(ValueError):
    """Name an invalid shared setting without disclosing local paths or input."""


class ApiConfiguration(
    RootModel[Annotated[ConfigurationSettings, Field(union_mode="left_to_right")]]
):
    pass


def load_api_configuration(path: Path) -> ConfigurationSettings:
    try:
        return ApiConfiguration.model_validate_json(path.read_bytes()).root
    except OSError:
        raise ApiSettingsLoadError("Could not read the named scorer API configuration.") from None
    except ValidationError:
        raise ApiSettingsLoadError("Invalid scorer API configuration.") from None


def resolve_scorer_api_settings(
    configuration: ConfigurationSettings, scorer: str
) -> ApiSettings:
    if scorer not in get_args(ApiComponent):
        raise ApiSettingsLoadError("Select a maintained scorer with --routes.")
    selected = ApiSettings(
        version=API_SETTINGS_SCHEMA_VERSION,
        listener=configuration.listener
        if isinstance(configuration, SingleListenerSettings)
        else configuration.listeners["unieval"],
        enabled_routes=("unieval",),
        logging=configuration.logging,
        propagate_trace_context=(
            configuration.propagate_trace_context
            if isinstance(configuration, TracedSettings)
            else False
        ),
        log_directory=configuration.log_directory,
        shutdown_timeout_ms=configuration.shutdown_timeout_ms,
    )
    return ApiSettings.model_validate_json(selected.model_dump_json())


def load_scorer_api_settings(path: Path, scorer: str) -> ApiSettings:
    return resolve_scorer_api_settings(load_api_configuration(path), scorer)


def load_selected_api_settings(path: Path, routes: tuple[str, ...] | None) -> ApiSettings:
    return resolve_selected_api_settings(load_api_configuration(path), routes)


def resolve_selected_api_settings(
    configuration: ConfigurationSettings,
    routes: tuple[str, ...] | None,
) -> ApiSettings:
    if routes is None and isinstance(configuration, SingleListenerSettings):
        if len(configuration.enabled_routes) != 1:
            raise ApiSettingsLoadError("Select exactly one scorer with --routes.")
        selected = configuration.enabled_routes[0]
        if selected not in get_args(ApiComponent):
            raise ApiSettingsLoadError("Select a maintained scorer with --routes.")
        return resolve_scorer_api_settings(configuration, selected)
    if routes is None or len(routes) != 1:
        raise ApiSettingsLoadError("Select exactly one scorer with --routes.")
    return resolve_scorer_api_settings(configuration, routes[0])
