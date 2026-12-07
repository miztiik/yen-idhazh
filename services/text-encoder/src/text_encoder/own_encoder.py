"""How does one job verify and stop only its own encoder child?"""

import asyncio
import hmac
import os
import secrets
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from pathlib import Path
from typing import BinaryIO

import httpx
import psutil
from local_api_host.propagate_trace_context import OperationMetadata, write_trace_context
from pydantic import ValidationError

from text_encoder.declare_contracts import (
    ENCODE_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    EncoderIdentity,
    EncodeTextsRequest,
    EncodeTextsResult,
    Health,
    Refusal,
    Settings,
)
from text_encoder.load_preset import identify_encoder, load_preset, load_settings


class EncoderOwnershipError(RuntimeError):
    """Report a fixed child identity or cleanup failure without private process data."""


def is_owned_pid(child: subprocess.Popen[bytes], pid: int) -> bool:
    """Windows virtualenv redirectors introduce exactly one interpreter child."""
    if pid == child.pid:
        return True
    if os.name != "nt":
        return False
    try:
        return bool(psutil.Process(pid).ppid() == child.pid)
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return False


def kill_owned_child(child: subprocess.Popen[bytes], timeout_seconds: float) -> None:
    """Stop the direct Windows interpreter before its redirector, using saved identities."""
    try:
        try:
            children = psutil.Process(child.pid).children() if os.name == "nt" else []
        except psutil.NoSuchProcess:
            children = []
        for process in children:
            try:
                process.kill()
            except psutil.NoSuchProcess:
                continue
        with suppress(ProcessLookupError):
            child.kill()
        for process in children:
            try:
                process.wait(timeout=timeout_seconds)
            except psutil.NoSuchProcess:
                continue
        child.wait(timeout=timeout_seconds)
    except (psutil.AccessDenied, psutil.TimeoutExpired, subprocess.TimeoutExpired):
        raise EncoderOwnershipError("Encoder forced cleanup could not be verified") from None


class EncoderClient:
    def __init__(
        self,
        lease: str,
        settings: Settings,
        expected: EncoderIdentity,
        operation: OperationMetadata | None = None,
    ) -> None:
        listener = settings.host.listener
        host = f"[{listener.host}]" if listener.host == "::1" else listener.host
        self.base_url = f"http://{host}:{listener.port}"
        self.lease = lease
        self.settings = settings
        self.expected = expected
        self.operation = operation

    async def _read(
        self,
        path: str,
        request: EncodeTextsRequest | None,
        timeout_ms: float,
    ) -> bytes:
        content = request.model_dump_json().encode() if request is not None else None
        method = "POST" if request is not None else "GET"
        async with (
            asyncio.timeout(timeout_ms / 1000),
            httpx.AsyncClient(
                base_url=self.base_url,
                headers={
                    LEASE_HEADER: self.lease,
                    **(write_trace_context(self.operation) if self.operation is not None else {}),
                },
                timeout=timeout_ms / 1000,
                follow_redirects=False,
                trust_env=False,
            ) as transport,
            transport.stream(
                method,
                path,
                content=content,
                headers={"content-type": "application/json"} if content is not None else None,
            ) as response,
        ):
            if response.is_redirect:
                raise EncoderOwnershipError("Encoder redirects are forbidden")
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > self.settings.max_response_bytes:
                    raise EncoderOwnershipError("Encoder response exceeds its bound")
                body.extend(chunk)
            if response.status_code != 200:
                try:
                    refusal = Refusal.model_validate_json(bytes(body))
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
        return asyncio.run(
            self._read(
                path,
                request,
                self.settings.request_timeout_ms if timeout_ms is None else timeout_ms,
            )
        )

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


@contextmanager
def own_encoder(
    settings_file: Path,
    preset_file: Path,
    assets: Path,
    *,
    stderr: BinaryIO | int | None = None,
    python: Path | None = None,
    deadline: float | None = None,
) -> Iterator[EncoderClient]:
    settings = load_settings(settings_file)
    expected = identify_encoder(load_preset(preset_file))
    lease = secrets.token_hex(settings.lease_bytes)
    env = os.environ.copy()
    env["TEXT_ENCODER_LEASE"] = lease
    env["HF_HUB_OFFLINE"] = "1"
    child = subprocess.Popen(
        [
            str(python or Path(sys.executable)),
            "-m",
            "text_encoder",
            "--settings",
            str(settings_file.resolve()),
            "--preset",
            str(preset_file.resolve()),
            "--assets",
            str(assets.resolve()),
        ],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=stderr,
    )
    client = EncoderClient(lease, settings, expected)
    startup_deadline = time.monotonic() + settings.startup_timeout_ms / 1000
    if deadline is not None:
        startup_deadline = min(startup_deadline, deadline)
    body_failure: BaseException | None = None
    try:
        while True:
            if child.poll() is not None:
                raise EncoderOwnershipError("Encoder child exited before readiness")
            try:
                remaining_ms = (startup_deadline - time.monotonic()) * 1000
                if remaining_ms <= 0:
                    raise EncoderOwnershipError("Encoder startup exceeded its bound")
                health = Health.model_validate_json(
                    client.read(
                        HEALTH_PATH,
                        timeout_ms=min(remaining_ms, settings.request_timeout_ms),
                    )
                )
            except (httpx.ConnectError, httpx.TimeoutException, TimeoutError):
                if time.monotonic() >= startup_deadline:
                    raise EncoderOwnershipError("Encoder startup exceeded its bound") from None
                time.sleep(settings.probe_interval_ms / 1000)
                continue
            if (
                not is_owned_pid(child, health.pid)
                or not hmac.compare_digest(health.encoder.preset_sha256, expected.preset_sha256)
                or health.encoder != expected
                or health.status != "ready"
                or child.poll() is not None
            ):
                raise EncoderOwnershipError("Encoder readiness belongs to a different child")
            break
        yield client
    except BaseException as error:
        body_failure = error
        raise
    finally:
        if child.stdin is not None:
            child.stdin.close()
        try:
            child.wait(timeout=settings.host.shutdown_timeout_ms / 1000)
        except subprocess.TimeoutExpired:
            try:
                kill_owned_child(child, settings.force_shutdown_timeout_ms / 1000)
            except EncoderOwnershipError as error:
                cleanup = error
            else:
                cleanup = EncoderOwnershipError("Encoder required forced shutdown")
            if body_failure is not None:
                raise BaseExceptionGroup(
                    "Encoder operation and cleanup failed", [body_failure, cleanup]
                ) from None
            raise cleanup from None
        if child.returncode != 0:
            cleanup = EncoderOwnershipError("Encoder child did not shut down cleanly")
            if body_failure is not None:
                raise BaseExceptionGroup(
                    "Encoder operation and cleanup failed", [body_failure, cleanup]
                ) from None
            raise cleanup
