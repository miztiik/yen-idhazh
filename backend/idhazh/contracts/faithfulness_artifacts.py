"""Which connection controls and score payloads may a digest worker exchange with its owned scorer?"""

from typing import Annotated, Literal

from pydantic import ConfigDict, Field, StringConstraints

from idhazh.contracts.base import CommitSha, Model, Sha256

_Positive = Annotated[int, Field(strict=True, gt=0)]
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
