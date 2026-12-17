"""Which verified model files and observed revision may a local scorer load?"""

from typing import Annotated, Final, Literal

from pydantic import ConfigDict, Field, StringConstraints

from idhazh.contracts.base import CommitSha, Model, RelPath, Sha256

FAITHFULNESS_ARTIFACT_VERSION: Final[Literal["2026-12-16"]] = "2026-12-16"
_VERSIONED_ARTIFACTS = ConfigDict(
    json_schema_extra={
        "version": FAITHFULNESS_ARTIFACT_VERSION,
        "read_compatibility": "Current only; prepare the scorer again after a format change.",
        "changelog": [
            {"version": FAITHFULNESS_ARTIFACT_VERSION, "change": "Declare verified scorer assets."},
        ],
    }
)
_Positive = Annotated[int, Field(strict=True, gt=0)]
_ModelRepository = Annotated[str, StringConstraints(pattern=r"^[\w.-]+/[\w.-]+$")]


class FaithfulnessExecution(Model):
    threads: _Positive
    max_request_bytes: _Positive
    request_timeout_ms: _Positive


class VerifiedFaithfulnessAssets(Model):
    model_config = _VERSIONED_ARTIFACTS

    version: Literal["2026-12-16"] = FAITHFULNESS_ARTIFACT_VERSION
    graph: RelPath
    tokenizer: RelPath
    revision: CommitSha
    weights_sha256: Sha256
    graph_sha256: Sha256
    tokenizer_sha256: Sha256
    execution: FaithfulnessExecution


class FaithfulnessAssetSettings(Model):
    model_config = _VERSIONED_ARTIFACTS

    version: Literal["2026-12-16"]
    checkpoint: _ModelRepository
    conversion: _ModelRepository
    foundation: _ModelRepository
    max_artifact_bytes: _Positive
    max_tokenizer_bytes: _Positive
    metadata_timeout_seconds: _Positive
    execution: FaithfulnessExecution


_RuntimeVersion = Annotated[str, StringConstraints(pattern=r"^[0-9][0-9A-Za-z.+_-]{0,63}$")]


class FaithfulnessRuntime(Model):
    bun: _RuntimeVersion
    onnxruntime: _RuntimeVersion
    tokenizers: Annotated[str, StringConstraints(pattern=r"^1\.[0-9][0-9A-Za-z.+_-]{0,61}$")]


class FaithfulnessBinding(Model):
    """A current-run connection to the scorer, not a persisted ledger format."""

    version: Literal["2026-12-16"]
    lease: Sha256
    revision: CommitSha
    weights_sha256: Sha256
    graph_sha256: Sha256
    tokenizer_sha256: Sha256
    request_timeout_ms: _Positive
    runtime: FaithfulnessRuntime


class FaithfulnessListener(Model):
    model_config = ConfigDict(extra="ignore")

    hostname: Literal["127.0.0.1", "::1"]
    port: Annotated[int, Field(strict=True, ge=1, le=65535)]


class FaithfulnessScore(Model):
    version: Literal["2026-12-16"]
    score: Annotated[float, Field(strict=True, ge=0, le=1, allow_inf_nan=False)]
