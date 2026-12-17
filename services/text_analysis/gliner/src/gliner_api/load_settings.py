"""Which committed settings select the local GLiNER2 model and diagnostic bounds?"""

from datetime import date
from pathlib import Path
from typing import Final, Literal, Self
from urllib.parse import urlsplit

from pydantic import ConfigDict, Field, ValidationError, field_validator, model_validator

from gliner_api.configure_native_diagnostics import (
    NativeDiagnosticError,
    require_safe_import_controls,
)
from gliner_api.declare_api_contracts import API_VERSION, ApiContract, Confidence

SETTINGS_VERSION: Final = "2026-12-17"
PREVIOUS_SETTINGS_VERSION: Final = "2026-11-10"
SETTINGS_PATH: Final = Path("config") / "text-analysis" / "gliner" / "settings.json"
MODEL_CACHE_PATH: Final = Path("services") / "text_analysis" / "gliner" / "var" / "models"
_DEFAULT_STANDALONE_LISTENER: Final[dict[str, object]] = {
    "host": "127.0.0.1",
    "port": 3021,
    "max_body_bytes": 1_048_576,
    "body_read_timeout_ms": 5_000,
    "shutdown_timeout_ms": 15_000,
}


class SettingsLoadError(ValueError):
    """Report invalid configuration without retaining its path or contents."""


class SettingsChange(ApiContract):
    """Describe one supported dated settings-shape change."""

    version: str
    change: str = Field(min_length=1)

    @field_validator("version")
    @classmethod
    def require_utc_date_stamp(cls, value: str) -> str:
        try:
            if date.fromisoformat(value).isoformat() != value:
                raise ValueError
        except ValueError:
            raise ValueError("Settings versions must be YYYY-MM-DD UTC dates") from None
        return value


class ModelSettings(ApiContract):
    """Select one complete Hub repository from one reviewed download endpoint."""

    repo: str
    base_url: str

    @field_validator("repo")
    @classmethod
    def require_full_hub_identifier(cls, value: str) -> str:
        try:
            require_safe_import_controls()
        except NativeDiagnosticError:
            raise ValueError("Native library import controls are invalid") from None
        from huggingface_hub.errors import HFValidationError
        from huggingface_hub.utils._validators import validate_repo_id

        try:
            validate_repo_id(value)
        except HFValidationError:
            raise ValueError("Model repository must be a valid full Hub identifier") from None
        if value.count("/") != 1:
            raise ValueError("Model repository must include its namespace")
        return value

    @field_validator("base_url")
    @classmethod
    def require_reviewed_https_endpoint(cls, value: str) -> str:
        try:
            parsed = urlsplit(value)
            port = parsed.port
        except ValueError:
            raise ValueError("Model endpoint must be a safe HTTPS base URL") from None
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
            or (port is not None and not 1 <= port <= 65535)
            or any(character.isspace() for character in value)
        ):
            raise ValueError("Model endpoint must be a safe HTTPS base URL")
        return value


class GlinerListenerSettings(ApiContract):
    """Bind one dedicated loopback listener and request/lifespan bounds."""

    host: Literal["127.0.0.1"]
    port: int = Field(ge=1, le=65535)
    max_body_bytes: int = Field(gt=0)
    body_read_timeout_ms: int = Field(gt=0)
    shutdown_timeout_ms: int = Field(gt=0)


class LoggingSettings(ApiContract):
    """Bound only the provider's validated stderr events."""

    level: Literal["INFO", "WARNING", "ERROR"] = "INFO"
    max_event_bytes: int = Field(default=4096, gt=0)


class _Settings20261108(ApiContract):
    """Read exact 2026-11-08 settings before applying standalone listener and native defaults."""

    version: str = Field(json_schema_extra={"const": API_VERSION})
    changelog: list[SettingsChange] = Field(min_length=1, max_length=5)
    enabled: bool = True
    model: ModelSettings
    logging: LoggingSettings = Field(default_factory=LoggingSettings)

    @model_validator(mode="after")
    def require_previous_settings_shape(self) -> Self:
        versions = [entry.version for entry in self.changelog]
        if (
            self.version != API_VERSION
            or versions[0] != self.version
            or versions != sorted(set(versions), reverse=True)
        ):
            raise ValueError("Settings require the 2026-11-08 shape and ordered changelog")
        return self


class _Settings20261110(ApiContract):
    """Read exact 2026-11-10 settings before applying standalone listener defaults."""

    version: str = Field(json_schema_extra={"const": PREVIOUS_SETTINGS_VERSION})
    changelog: list[SettingsChange] = Field(min_length=1, max_length=5)
    enabled: bool = True
    model: ModelSettings
    logging: LoggingSettings = Field(default_factory=LoggingSettings)
    entity_confidence_threshold: Confidence = 0.8
    overlap_policy: Literal["disallow", "flat", "allow"] = "disallow"

    @model_validator(mode="after")
    def require_previous_settings_shape(self) -> Self:
        versions = [entry.version for entry in self.changelog]
        if (
            self.version != PREVIOUS_SETTINGS_VERSION
            or versions[0] != self.version
            or versions != sorted(set(versions), reverse=True)
        ):
            raise ValueError("Settings require the 2026-11-10 shape and ordered changelog")
        return self


class GlinerSettings(ApiContract):
    """Read current standalone settings or exact historical configurations."""

    model_config = ConfigDict(
        json_schema_extra={
            "version": SETTINGS_VERSION,
            "readCompatibility": (
                "2026-11-10 and 2026-11-08 configurations remain readable without listener fields."
            ),
            "changelog": [
                {
                    "version": SETTINGS_VERSION,
                    "change": "Add dedicated loopback listener settings for standalone serving.",
                },
                {
                    "version": PREVIOUS_SETTINGS_VERSION,
                    "change": "Add native entity extraction controls.",
                },
                {"version": API_VERSION, "change": "Declare local model and diagnostic settings."},
            ],
        }
    )

    version: str = Field(
        json_schema_extra={"enum": [SETTINGS_VERSION, PREVIOUS_SETTINGS_VERSION, API_VERSION]}
    )
    changelog: list[SettingsChange] = Field(min_length=1, max_length=5)
    enabled: bool = True
    listener: GlinerListenerSettings
    model: ModelSettings
    logging: LoggingSettings = Field(default_factory=LoggingSettings)
    entity_confidence_threshold: Confidence = 0.8
    overlap_policy: Literal["disallow", "flat", "allow"] | None = "disallow"

    @model_validator(mode="before")
    @classmethod
    def read_previous_defaults(cls, value: object) -> object:
        if isinstance(value, dict) and value.get("version") == API_VERSION:
            initial = _Settings20261108.model_validate(value)
            # None preserves the loaded architecture's former native overlap default.
            return initial.model_dump() | {
                "listener": _DEFAULT_STANDALONE_LISTENER,
                "entity_confidence_threshold": 0.5,
                "overlap_policy": None,
            }
        if isinstance(value, dict) and value.get("version") == PREVIOUS_SETTINGS_VERSION:
            previous = _Settings20261110.model_validate(value)
            return previous.model_dump() | {
                "listener": _DEFAULT_STANDALONE_LISTENER,
            }
        return value

    @model_validator(mode="after")
    def require_supported_settings_shape(self) -> Self:
        versions = [entry.version for entry in self.changelog]
        if (
            self.version not in {SETTINGS_VERSION, PREVIOUS_SETTINGS_VERSION, API_VERSION}
            or versions[0] != self.version
            or versions != sorted(set(versions), reverse=True)
            or (self.version != API_VERSION and self.overlap_policy is None)
        ):
            raise ValueError("Settings require a supported dated shape and ordered changelog")
        return self


def load_settings(root: Path) -> GlinerSettings:
    """Read one named configuration file without environment overrides."""
    try:
        return GlinerSettings.model_validate_json((root / SETTINGS_PATH).read_bytes())
    except OSError:
        raise SettingsLoadError("Could not read the GLiNER configuration.") from None
    except ValidationError:
        raise SettingsLoadError("The GLiNER configuration is invalid.") from None
