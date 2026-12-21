"""What does a Python caller hold to reach the owned search encoder, and how does it answer?

TypeScript owns these shapes (`services/text-encoder/src/declare-search-contracts.ts`);
this is the hand copy Python needs of them. The task wrapper hands a command the binding
as JSON in `IDHAZH_SEARCH_ENCODER_BINDING`: the lease, what the vectors are and the limits
a request must stay within. It carries no address, because article text may go only where
committed config sends it (Guardrail #11): the address is `listeners["search-encoder"]`
in `config/hono-server.json`. The binding is a closed copy. The answer and the listener
entry are read projections - only the fields Python reads - so the owner can add fields
without breaking a caller. `test_search_encoder_binding.py` asks a real listener for its
schema and holds the field sets and the vocabularies in step.
"""

from __future__ import annotations

from typing import Annotated, Final, Literal

from pydantic import ConfigDict, Field, StringConstraints

from idhazh.contracts.base import Model, Sha256, Slug

# [CLS], one token and [SEP]: a smaller cap cannot hold a sentence.
SEARCH_MIN_TOKENS: Final = 3

_Positive = Annotated[int, Field(strict=True, gt=0)]
_TokenCap = Annotated[int, Field(strict=True, ge=SEARCH_MIN_TOKENS)]
_RuntimeVersion = Annotated[str, StringConstraints(pattern=r"^[0-9][0-9A-Za-z.+_-]{0,63}$")]
_Lease = Annotated[str, StringConstraints(pattern=r"^(?:[0-9a-f]{2}){16,}$")]
# A refusal's code is shown, never branched on, so only its shape is held.
_RefusalCode = Annotated[str, StringConstraints(pattern=r"^[A-Z][A-Z_]{0,63}$")]


class SearchRuntimeVersions(Model):
    bun: _RuntimeVersion
    transformers_js: _RuntimeVersion
    onnxruntime_node: _RuntimeVersion


class SearchIdentity(Model):
    """What the vectors are: the model, its arithmetic and the weights that were read."""

    model_id: Slug
    dimensions: Literal[384]
    pooling: Literal["attention-mask-mean"]
    normalization: Literal["l2"]
    weights_sha256: Sha256
    graph_optimization_level: Literal["disabled", "basic", "extended", "layout", "all"]
    runtime_versions: SearchRuntimeVersions


class SearchLimits(Model):
    """The largest request the process serves; `max_tokens` is the model's own capacity."""

    max_texts: _Positive
    max_tokens: _TokenCap
    request_timeout_ms: _Positive
    max_response_bytes: _Positive


class SearchBinding(Model):
    """A current-run connection to the process, not a persisted format."""

    version: Literal["2026-12-17"]
    lease: _Lease
    encoder: SearchIdentity
    limits: SearchLimits


class SearchListener(Model):
    """The `listeners["search-encoder"]` entry of `config/hono-server.json`, loopback only."""

    model_config = ConfigDict(extra="ignore")

    hostname: Literal["127.0.0.1", "::1"]
    port: Annotated[int, Field(strict=True, ge=1, le=65535)]


class _ReadProjection(Model):
    model_config = ConfigDict(extra="ignore")


class EncodedText(_ReadProjection):
    status: Literal["encoded"]
    vector: Annotated[list[float], Field(min_length=384, max_length=384)]


class SkippedText(_ReadProjection):
    status: Literal["skipped"]
    code: Literal["EMPTY_TEXT", "TEXT_TOO_LARGE"]


class SearchAnswer(_ReadProjection):
    version: Literal["2026-12-17"]
    results: list[Annotated[EncodedText | SkippedText, Field(discriminator="status")]]


class SearchRefusal(_ReadProjection):
    version: Literal["2026-12-17"]
    status: Literal["refused"]
    code: _RefusalCode
