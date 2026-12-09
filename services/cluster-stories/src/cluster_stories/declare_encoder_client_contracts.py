"""Which native encoder payloads must the cluster caller verify?"""

from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# These literals identify the native encoder protocol, not a cluster recipe.
API_PREFIX: Final = "/api/2026-12-08"
HEALTH_PATH: Final = f"{API_PREFIX}/get-text-encoder-health"
SCHEMA_PATH: Final = f"{API_PREFIX}/get-text-encoder-schema"
LEASE_HEADER: Final = "x-text-encoder-lease"
PRESET_FILE_PATTERN: Final = r"^config/text-encoder/presets/[a-z0-9-]+\.json$"
_ORIGIN_PATTERN: Final = r"^http://(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}$"
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
PositiveInteger = Annotated[int, Field(gt=0, le=_MAX_SAFE_INTEGER)]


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


TextSkipCode = Literal["EMPTY_TEXT", "TEXT_TOO_LARGE", "TOKEN_LIMIT", "WORK_LIMIT"]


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
