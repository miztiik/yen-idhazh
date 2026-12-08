"""How does one job verify and stop only its own cluster child?"""

import asyncio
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

from cluster_stories.declare_contracts import (
    CLUSTER_PATH,
    DRAW_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    ClusterStoriesRequest,
    ClusterStoriesResult,
    DrawStoryPairsRequest,
    DrawStoryPairsResult,
    Health,
    RecipeIdentity,
    Refusal,
    Settings,
)
from cluster_stories.load_settings import identify_recipe, load_recipe, load_settings
from cluster_stories.read_encoder import EncoderClient, read_encoder_binding


class ClusterOwnershipError(RuntimeError):
    """Report a fixed safe child identity or cleanup failure."""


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
            children = (
                psutil.Process(child.pid).children()
                if os.name == "nt" and child.poll() is None
                else []
            )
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
        raise ClusterOwnershipError("Cluster forced cleanup could not be verified") from None


class ClusterClient:
    def __init__(self, lease: str, settings: Settings, expected: RecipeIdentity) -> None:
        self.lease, self.settings, self.expected = lease, settings, expected
        listener = settings.host.listener
        host = f"[{listener.host}]" if listener.host == "::1" else listener.host
        self.base_url = f"http://{host}:{listener.port}"

    async def _read(
        self,
        path: str,
        request: ClusterStoriesRequest | DrawStoryPairsRequest | None,
        timeout_ms: float,
    ) -> bytes:
        content = request.model_dump_json().encode() if request is not None else None
        async with (
            asyncio.timeout(timeout_ms / 1000),
            httpx.AsyncClient(
                base_url=self.base_url,
                headers={LEASE_HEADER: self.lease},
                timeout=timeout_ms / 1000,
                follow_redirects=False,
                trust_env=False,
            ) as client,
            client.stream(
                "POST" if request is not None else "GET",
                path,
                content=content,
                headers={"content-type": "application/json"} if content is not None else None,
            ) as response,
        ):
            if response.is_redirect:
                raise ClusterOwnershipError("Cluster redirects are forbidden")
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > self.settings.max_response_bytes:
                    raise ClusterOwnershipError("Cluster response exceeds its bound")
                body.extend(chunk)
            if response.status_code != 200:
                refusal = Refusal.model_validate_json(bytes(body))
                raise ClusterOwnershipError(f"Cluster refused request: {refusal.code}")
            return bytes(body)

    def read(
        self,
        path: str,
        request: ClusterStoriesRequest | DrawStoryPairsRequest | None = None,
        *,
        timeout_ms: float | None = None,
    ) -> bytes:
        if path not in (CLUSTER_PATH, DRAW_PATH, HEALTH_PATH, SCHEMA_PATH):
            raise ClusterOwnershipError("Cluster client only admits native paths")
        return asyncio.run(
            self._read(
                path,
                request,
                self.settings.request_timeout_ms if timeout_ms is None else timeout_ms,
            )
        )

    def cluster(
        self, request: ClusterStoriesRequest, *, timeout_ms: float | None = None
    ) -> ClusterStoriesResult:
        result = ClusterStoriesResult.model_validate_json(
            self.read(CLUSTER_PATH, request, timeout_ms=timeout_ms)
        )
        if (
            result.recipe != self.expected
            or result.candidate.accepted_base != request.uuid.accepted_base
            or result.candidate.source_delivery != request.uuid.source_delivery
            or result.candidate.cutoff != request.cutoff
            or result.candidate.admitted_fresh_keys
            != tuple(sorted(request.uuid.admitted_fresh_keys))
        ):
            raise ClusterOwnershipError("Cluster reply differs from its admitted request")
        return result

    def draw(self, request: DrawStoryPairsRequest) -> DrawStoryPairsResult:
        result = DrawStoryPairsResult.model_validate_json(self.read(DRAW_PATH, request))
        if (
            result.recipe != self.expected
            or result.sampling.date != request.date.isoformat()
            or result.sampling.run_id != request.run_id
            or result.sampling.attempt != request.attempt
        ):
            raise ClusterOwnershipError("Draw reply differs from its admitted request")
        return result


@contextmanager
def own_cluster(
    root: Path,
    settings_file: Path,
    encoder_binding: Path,
    *,
    stderr: BinaryIO | int | None = None,
    python: Path | None = None,
    deadline: float | None = None,
) -> Iterator[ClusterClient]:
    settings = load_settings(settings_file)
    recipe = load_recipe(root, settings)
    binding = read_encoder_binding(root, recipe.encoder_preset_file, encoder_binding)
    expected = identify_recipe(recipe, binding.encoder)
    probe_ms = float(binding.request_timeout_ms)
    if deadline is not None:
        probe_ms = min(probe_ms, (deadline - time.monotonic()) * 1000)
    if probe_ms <= 0:
        raise TimeoutError("No time remains to verify ownership of the encoder")
    EncoderClient(binding).check_health(timeout_ms=probe_ms)
    lease = secrets.token_hex(settings.lease_bytes)
    env = os.environ.copy()
    env["CLUSTER_STORIES_LEASE"] = lease
    child = subprocess.Popen(
        [
            str(python or Path(sys.executable)),
            "-m",
            "cluster_stories",
            "--settings",
            str(settings_file.resolve()),
            "--root",
            str(root.resolve()),
            "--encoder-binding",
            str(encoder_binding.resolve()),
        ],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=stderr,
    )
    client = ClusterClient(lease, settings, expected)
    startup_deadline = time.monotonic() + settings.startup_timeout_ms / 1000
    if deadline is not None:
        startup_deadline = min(startup_deadline, deadline)
    failure: BaseException | None = None
    try:
        while True:
            if child.poll() is not None:
                raise ClusterOwnershipError("Cluster child exited before readiness")
            remaining = (startup_deadline - time.monotonic()) * 1000
            if remaining <= 0:
                raise ClusterOwnershipError("Cluster startup exceeded its bound")
            try:
                ready = Health.model_validate_json(
                    client.read(HEALTH_PATH, timeout_ms=min(remaining, settings.request_timeout_ms))
                )
            except (httpx.ConnectError, httpx.TimeoutException, TimeoutError):
                time.sleep(settings.probe_interval_ms / 1000)
                continue
            if (
                not is_owned_pid(child, ready.pid)
                or ready.recipe != expected
                or ready.status != "ready"
                or child.poll() is not None
            ):
                raise ClusterOwnershipError("Cluster readiness belongs to a different child")
            break
        yield client
    except BaseException as error:
        failure = error
        raise
    finally:
        if child.stdin is not None:
            child.stdin.close()
        cleanup: BaseException | None = None
        try:
            child.wait(timeout=settings.host.shutdown_timeout_ms / 1000)
        except subprocess.TimeoutExpired:
            try:
                kill_owned_child(child, settings.force_shutdown_timeout_ms / 1000)
            except ClusterOwnershipError as error:
                cleanup = error
            else:
                cleanup = ClusterOwnershipError("Cluster required forced shutdown")
        if cleanup is None and child.returncode != 0:
            cleanup = ClusterOwnershipError("Cluster did not shut down cleanly")
        if cleanup is not None:
            if failure is not None:
                raise BaseExceptionGroup("Cluster operation and cleanup failed", [failure, cleanup])
            raise cleanup
