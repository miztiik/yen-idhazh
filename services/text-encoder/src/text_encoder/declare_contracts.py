"""Which strict payloads cross the text-only encoder boundary?"""

import math
from typing import Annotated, Final, Literal, Self

from local_api_host.contracts import HostSettings
from local_api_host.propagate_trace_context import OperationMetadata
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# These name this first wire family, independently of the model or the clock.
API_PREFIX = "/api/2026-12-06"
ENCODE_PATH = f"{API_PREFIX}/encode-texts"
HEALTH_PATH = f"{API_PREFIX}/get-text-encoder-health"
SCHEMA_PATH = f"{API_PREFIX}/get-text-encoder-schema"
SCHEMA_VERSION: Final = "2026-12-06"
LEASE_HEADER = "x-text-encoder-lease"


class Contract(BaseModel):
    """Refuse unknown fields and coercion at every boundary."""

    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class Change(Contract):
    version: Literal["2026-12-06"]
    change: str = Field(min_length=1)


class Asset(Contract):
    path: str = Field(min_length=1)
    bytes: int = Field(gt=0)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")

    @field_validator("path")
    @classmethod
    def require_relative_path(cls, value: str) -> str:
        if (
            value.startswith("/")
            or "\\" in value
            or ":" in value
            or any(part in ("", ".", "..") for part in value.split("/"))
        ):
            raise ValueError("Asset paths must be bounded relative POSIX paths")
        return value


class Preset(Contract):
    version: Literal["2026-12-06"]
    changelog: tuple[Change, ...] = Field(min_length=1, max_length=5)
    model_id: str = Field(min_length=1)
    revision: str = Field(pattern=r"^[0-9a-f]{40}$")
    runtime: Literal["sentence-transformers", "onnx-replay"]
    runtime_versions: dict[str, str] = Field(min_length=1)
    prefix: str
    dimensions: int = Field(gt=0)
    max_tokens: int = Field(gt=0)
    threads: int = Field(gt=0)
    assets: tuple[Asset, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def require_unique_assets(self) -> Self:
        if len({asset.path for asset in self.assets}) != len(self.assets):
            raise ValueError("Preset assets must be unique")
        return self


class Settings(Contract):
    version: Literal["2026-12-06"]
    changelog: tuple[Change, ...] = Field(min_length=1, max_length=5)
    host: HostSettings
    max_texts: int = Field(gt=0)
    max_text_chars: int = Field(gt=0)
    max_work_tokens: int = Field(gt=0)
    max_response_bytes: int = Field(gt=0)
    startup_timeout_ms: int = Field(gt=0)
    force_shutdown_timeout_ms: int = Field(gt=0)
    request_timeout_ms: int = Field(gt=0)
    probe_interval_ms: int = Field(gt=0)
    lease_bytes: int = Field(ge=16)

    @model_validator(mode="after")
    def require_native_routes(self) -> Self:
        if (
            self.host.health_path != HEALTH_PATH
            or self.host.schema_path != SCHEMA_PATH
            or self.host.schema_version != SCHEMA_VERSION
            or not self.host.propagate_trace_context
        ):
            raise ValueError("Encoder hosting must use its native routes and trace transport")
        return self


class EncodeTextsRequest(Contract):
    texts: tuple[str, ...] = Field(min_length=1)

    @field_validator("texts")
    @classmethod
    def require_utf8_text(cls, values: tuple[str, ...]) -> tuple[str, ...]:
        try:
            for value in values:
                value.encode("utf-8")
        except UnicodeEncodeError:
            raise ValueError("Encoder text must be valid UTF-8") from None
        return values


class EncoderIdentity(Contract):
    model_id: str
    revision: str
    preset_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    runtime: Literal["sentence-transformers", "onnx-replay"]
    dimensions: int = Field(gt=0)
    max_tokens: int = Field(gt=0)


class Vector(Contract):
    status: Literal["encoded"] = "encoded"
    tokens_in: int = Field(gt=0)
    vector: tuple[float, ...] = Field(min_length=1)

    @field_validator("vector")
    @classmethod
    def require_finite_vector(cls, value: tuple[float, ...]) -> tuple[float, ...]:
        if not all(math.isfinite(number) for number in value) or not any(value):
            raise ValueError("Vectors must be finite and nonzero")
        return value


class Skip(Contract):
    status: Literal["skipped"] = "skipped"
    code: Literal["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT"]
    tokens_in: int = Field(ge=0)


TextResult = Annotated[Vector | Skip, Field(discriminator="status")]


class Work(Contract):
    tokens_in: int = Field(ge=0)
    successful_texts: int = Field(ge=0)
    forwards: int = Field(ge=0)
    model_seconds: float = Field(ge=0, allow_inf_nan=False)
    elapsed_ms: float = Field(ge=0, allow_inf_nan=False)
    skips: int = Field(ge=0)


class EncodeTextsResult(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    encoder: EncoderIdentity
    results: tuple[TextResult, ...] = Field(min_length=1)
    work: Work

    @model_validator(mode="after")
    def require_accounted_work(self) -> Self:
        encoded = [item for item in self.results if isinstance(item, Vector)]
        if (
            any(len(item.vector) != self.encoder.dimensions for item in encoded)
            or self.work.tokens_in != sum(item.tokens_in for item in encoded)
            or self.work.successful_texts != len(encoded)
            or self.work.skips != len(self.results) - len(encoded)
            or self.work.forwards != len(encoded)
        ):
            raise ValueError("Result vectors and successful work must reconcile")
        return self


ErrorCode = Literal[
    "HOST_FORBIDDEN",
    "ORIGIN_FORBIDDEN",
    "LEASE_FORBIDDEN",
    "INVALID_REQUEST",
    "BODY_TOO_LARGE",
    "UNSUPPORTED_MEDIA",
    "INPUT_TIMEOUT",
    "NOT_FOUND",
    "METHOD_NOT_ALLOWED",
    "BUSY",
    "ENCODING_FAILED",
    "RESPONSE_TOO_LARGE",
]


class Refusal(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    status: Literal["refused"] = "refused"
    code: ErrorCode


class Health(Contract):
    version: Literal["2026-12-06"] = SCHEMA_VERSION
    status: Literal["ready", "failed"]
    pid: int = Field(gt=0)
    encoder: EncoderIdentity


class EventData(Contract):
    phase: Literal["started", "ready", "stopped", "failed", "completed", "refused"]
    work: Work | None = None
    code: ErrorCode | Literal["STARTUP_FAILED", "SHUTDOWN_FAILED"] | None = None


class EncoderEvent(Contract):
    specversion: Literal["1.0"] = "1.0"
    id: str
    source: Literal["/services/text-encoder"] = "/services/text-encoder"
    type: Literal["text-encoder.lifecycle", "text-encoder.request"]
    time: str
    datacontenttype: Literal["application/json"] = "application/json"
    operation: OperationMetadata
    data: EventData
