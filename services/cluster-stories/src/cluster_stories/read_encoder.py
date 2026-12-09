"""How does the Digest client verify the cluster's owned native encoder?"""

import asyncio
import hashlib
import hmac
from dataclasses import dataclass
from pathlib import Path

import httpx
from pydantic import ValidationError

from cluster_stories.declare_encoder_client_contracts import (
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    EncoderBinding,
    Health,
    Refusal,
)


class EncoderOwnershipError(RuntimeError):
    """Report safe ownership or protocol failures without private startup data."""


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

    async def _read(self, path: str, timeout_ms: float) -> bytes:
        headers = {
            LEASE_HEADER: self.binding.lease,
            "accept-encoding": "identity",
            "cache-control": "no-store",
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
            transport.stream("GET", path) as response,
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

    def read(self, path: str, *, timeout_ms: float | None = None) -> bytes:
        if path not in (HEALTH_PATH, SCHEMA_PATH):
            raise EncoderOwnershipError("Encoder client only admits native operation paths")
        limit = self.binding.request_timeout_ms
        return asyncio.run(
            self._read(path, min(timeout_ms, limit) if timeout_ms is not None else limit)
        )

    def check_health(self, *, timeout_ms: float | None = None) -> Health:
        try:
            health = Health.model_validate_json(self.read(HEALTH_PATH, timeout_ms=timeout_ms))
        except ValidationError:
            raise EncoderOwnershipError("Encoder returned invalid health") from None
        if (
            health.status != "ready"
            or health.pid != self.binding.pid
            or health.encoder != self.binding.encoder
        ):
            raise EncoderOwnershipError("Cluster startup requires its owned pinned encoder")
        return health
