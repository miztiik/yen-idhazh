"""How does the cluster caller use only its verified native encoder listener?"""

import asyncio
import hashlib
import hmac
import json
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Self

import httpx
from local_api_host.propagate_trace_context import OperationMetadata, write_trace_context
from pydantic import ValidationError

from cluster_stories.declare_encoder_client_contracts import (
    ENCODE_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    EncoderBinding,
    EncoderBudget,
    EncoderIdentity,
    EncodeTextsRequest,
    EncodeTextsResult,
    Health,
    Refusal,
)
from cluster_stories.load_settings import resolve_config


class EncoderOwnershipError(RuntimeError):
    """Report safe ownership or protocol failures without private startup data."""


def read_encoder_budget(root: Path) -> EncoderBudget:
    return EncoderBudget.model_validate_json(
        resolve_config(root, "config/text-encoder/settings.json").read_bytes()
    )


def read_encoder_binding(root: Path, preset_file: str, binding_file: Path) -> EncoderBinding:
    try:
        binding = EncoderBinding.model_validate_json(binding_file.read_bytes())
    except (OSError, ValidationError):
        raise EncoderOwnershipError("Invalid private encoder binding") from None
    if binding.preset_file != preset_file:
        raise EncoderOwnershipError("Encoder preset differs from the cluster recipe")
    try:
        preset_path = root.resolve(strict=True) / binding.preset_file
        resolved = preset_path.resolve(strict=True)
    except (OSError, RuntimeError):
        raise EncoderOwnershipError("Encoder preset could not be verified") from None
    if resolved != preset_path:
        raise EncoderOwnershipError("Encoder preset is not the selected checkout file")
    try:
        digest = hashlib.sha256(resolved.read_bytes()).hexdigest()
    except OSError:
        raise EncoderOwnershipError("Encoder preset could not be verified") from None
    if not hmac.compare_digest(digest, binding.encoder.preset_sha256):
        raise EncoderOwnershipError("Encoder preset bytes differ from the startup identity")
    return binding


@dataclass(frozen=True, slots=True)
class EncoderClient:
    binding: EncoderBinding
    operation: OperationMetadata | None = None
    _max_texts: int | None = None
    budget: EncoderBudget | None = None

    @property
    def expected(self) -> EncoderIdentity:
        return self.binding.encoder

    @property
    def max_texts(self) -> int:
        if self._max_texts is None:
            raise EncoderOwnershipError("Encoder admission limits have not been verified")
        return self._max_texts

    async def _read(
        self,
        path: str,
        request: EncodeTextsRequest | None,
        timeout_ms: float,
    ) -> bytes:
        content = request.model_dump_json().encode() if request is not None else None
        headers = {
            LEASE_HEADER: self.binding.lease,
            "accept-encoding": "identity",
            "cache-control": "no-store",
            **(write_trace_context(self.operation) if self.operation is not None else {}),
        }
        async with (
            asyncio.timeout(timeout_ms / 1000),
            httpx.AsyncClient(
                base_url=self.binding.origin,
                headers=headers,
                timeout=timeout_ms / 1000,
                follow_redirects=False,
                trust_env=False,
            ) as transport,
            transport.stream(
                "POST" if request is not None else "GET",
                path,
                content=content,
                headers={"content-type": "application/json"} if content is not None else None,
            ) as response,
        ):
            if response.is_redirect:
                raise EncoderOwnershipError("Encoder redirects are forbidden")
            if response.headers.get("cache-control") != "no-store":
                raise EncoderOwnershipError("Encoder replies must not be cached")
            if response.headers.get("content-encoding", "identity") != "identity":
                raise EncoderOwnershipError("Encoder replies must be uncompressed")
            body = bytearray()
            async for chunk in response.aiter_raw():
                if len(body) + len(chunk) > self.binding.max_response_bytes:
                    raise EncoderOwnershipError("Encoder response exceeds its bound")
                body.extend(chunk)
            if response.status_code != 200:
                try:
                    refusal = Refusal.model_validate_json(body)
                except ValidationError:
                    raise EncoderOwnershipError("Encoder returned an invalid refusal") from None
                raise EncoderOwnershipError(f"Encoder refused request: {refusal.code}")
            return bytes(body)

    def read(
        self,
        path: str,
        request: EncodeTextsRequest | None = None,
        *,
        timeout_ms: float | None = None,
    ) -> bytes:
        if path not in (ENCODE_PATH, HEALTH_PATH, SCHEMA_PATH):
            raise EncoderOwnershipError("Encoder client only admits native operation paths")
        limit = self.binding.request_timeout_ms
        return asyncio.run(
            self._read(path, request, min(timeout_ms, limit) if timeout_ms is not None else limit)
        )

    def check_health(self, *, timeout_ms: float | None = None) -> Health:
        try:
            health = Health.model_validate_json(self.read(HEALTH_PATH, timeout_ms=timeout_ms))
        except ValidationError:
            raise EncoderOwnershipError("Encoder returned invalid health") from None
        if (
            health.status != "ready"
            or health.pid != self.binding.pid
            or health.encoder != self.expected
        ):
            raise EncoderOwnershipError("Cluster startup requires its owned pinned encoder")
        return health

    def verify_ready(self) -> Self:
        self.check_health()
        try:
            schemas = json.loads(self.read(SCHEMA_PATH))["components"]["schemas"]
            limit = schemas["EncodeTextsRequest"]["properties"]["texts"]["maxItems"]
        except (KeyError, TypeError, ValueError):
            raise EncoderOwnershipError("Encoder schema does not declare its batch bound") from None
        if type(limit) is not int or limit < 1:
            raise EncoderOwnershipError("Encoder schema declares an invalid batch bound")
        return replace(self, _max_texts=limit)

    def encode(
        self, request: EncodeTextsRequest, *, timeout_ms: float | None = None
    ) -> EncodeTextsResult:
        try:
            result = EncodeTextsResult.model_validate_json(
                self.read(ENCODE_PATH, request, timeout_ms=timeout_ms)
            )
        except ValidationError:
            raise EncoderOwnershipError("Encoder returned an invalid result") from None
        if len(result.results) != len(request.texts):
            raise EncoderOwnershipError("Encoder response lost input positions")
        if result.encoder != self.expected:
            raise EncoderOwnershipError("Encoder response changed the startup identity")
        return result
