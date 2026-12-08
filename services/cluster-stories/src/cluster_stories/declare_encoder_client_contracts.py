"""Which native encoder payloads must the cluster caller verify?"""

import math
from typing import Annotated, Final, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# These literals identify the native encoder protocol, not a cluster recipe.
API_PREFIX: Final = "/api/2026-12-08"
ENCODE_PATH: Final = f"{API_PREFIX}/encode-texts"
HEALTH_PATH: Final = f"{API_PREFIX}/get-text-encoder-health"
SCHEMA_PATH: Final = f"{API_PREFIX}/get-text-encoder-schema"
LEASE_HEADER: Final = "x-text-encoder-lease"
PRESET_FILE_PATTERN: Final = r"^config/text-encoder/presets/[a-z0-9-]+\.json$"
_ORIGIN_PATTERN: Final = r"^http://(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}$"
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
PositiveInteger = Annotated[int, Field(gt=0, le=_MAX_SAFE_INTEGER)]
Count = Annotated[int, Field(ge=0, le=_MAX_SAFE_INTEGER)]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class EncoderIdentity(Contract):
    model_id: str = Field(pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
    revision: str = Field(pattern=r"^[0-9a-f]{40}$")
    preset_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    runtime: Literal["transformers-js-onnx-fp32"]
    dimensions: Literal[768]
    max_tokens: int = Field(gt=0, le=8192)

    @field_validator("model_id")
    @classmethod
    def require_model_id(cls, value: str) -> str:
        if any(part in (".", "..") for part in value.split("/")):
            raise ValueError("Encoder model ID must name a repository")
        return value


class EncoderBinding(Contract):
    version: Literal["2026-12-08"]
    origin: str = Field(pattern=_ORIGIN_PATTERN)
    pid: PositiveInteger
    lease: str = Field(pattern=r"^(?:[0-9a-f]{2}){16,}$", repr=False)
    preset_file: str = Field(pattern=PRESET_FILE_PATTERN)
    encoder: EncoderIdentity
    request_timeout_ms: PositiveInteger
    max_response_bytes: PositiveInteger

    @field_validator("origin")
    @classmethod
    def require_loopback_port(cls, value: str) -> str:
        if int(value.rsplit(":", 1)[1]) > 65535:
            raise ValueError("Encoder origin port is out of range")
        return value


class EncoderBudget(BaseModel):
    """Read only limits shared with the job's committed native encoder settings."""

    model_config = ConfigDict(extra="ignore", frozen=True, strict=True)
    max_work_tokens: PositiveInteger
    max_body_bytes: PositiveInteger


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


class Vector(Contract):
    status: Literal["encoded"]
    tokens_in: PositiveInteger
    vector: tuple[float, ...] = Field(min_length=1)

    @field_validator("vector")
    @classmethod
    def require_finite_vector(cls, value: tuple[float, ...]) -> tuple[float, ...]:
        if not all(math.isfinite(number) for number in value) or not any(value):
            raise ValueError("Vectors must be finite and nonzero")
        return value


TextSkipCode = Literal["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT"]


class Skip(Contract):
    status: Literal["skipped"]
    code: TextSkipCode
    tokens_in: Count


TextResult = Annotated[Vector | Skip, Field(discriminator="status")]


class Work(Contract):
    tokens_in: Count
    successful_texts: Count
    forwards: Count
    model_seconds: float = Field(ge=0, allow_inf_nan=False)
    elapsed_ms: float = Field(ge=0, allow_inf_nan=False)
    skips: Count


class EncodeTextsResult(Contract):
    version: Literal["2026-12-08"]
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
    version: Literal["2026-12-08"]
    status: Literal["refused"]
    code: ErrorCode


class Health(Contract):
    version: Literal["2026-12-08"]
    status: Literal["ready", "failed"]
    pid: PositiveInteger
    encoder: EncoderIdentity
