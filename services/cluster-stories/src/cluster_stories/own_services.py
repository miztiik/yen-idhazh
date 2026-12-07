"""How does one job verify both children and stop them in reverse order?"""

import asyncio
import os
import secrets
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO

import httpx
from text_encoder.declare_contracts import HEALTH_PATH as ENCODER_HEALTH_PATH
from text_encoder.declare_contracts import Health as EncoderHealth
from text_encoder.own_encoder import (
    EncoderClient,
    EncoderOwnershipError,
    is_owned_pid,
    kill_owned_child,
    own_encoder,
)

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
from cluster_stories.load_settings import (
    identify_recipe,
    load_recipe,
    load_settings,
    resolve_config,
)


class ClusterOwnershipError(RuntimeError):
    """Report a fixed safe child identity or cleanup failure."""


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
    encoder: EncoderClient,
    *,
    stderr: BinaryIO | int | None = None,
    python: Path | None = None,
    deadline: float | None = None,
) -> Iterator[ClusterClient]:
    settings = load_settings(settings_file)
    expected = identify_recipe(root, load_recipe(root, settings))
    probe_ms = float(encoder.settings.request_timeout_ms)
    if deadline is not None:
        probe_ms = min(probe_ms, (deadline - time.monotonic()) * 1000)
    if probe_ms <= 0:
        raise TimeoutError("No time remains to verify ownership of the encoder")
    health = EncoderHealth.model_validate_json(
        encoder.read(ENCODER_HEALTH_PATH, timeout_ms=probe_ms)
    )
    if health.encoder != expected.encoder or health.status != "ready":
        raise ClusterOwnershipError("Cluster requires the selected ready encoder")
    lease = secrets.token_hex(settings.lease_bytes)
    env = os.environ.copy()
    env["CLUSTER_STORIES_LEASE"] = lease
    env["CLUSTER_ENCODER_LEASE"] = encoder.lease
    env["CLUSTER_ENCODER_PID"] = str(health.pid)
    child = subprocess.Popen(
        [
            str(python or Path(sys.executable)),
            "-m",
            "cluster_stories",
            "--settings",
            str(settings_file.resolve()),
            "--root",
            str(root.resolve()),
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
            except EncoderOwnershipError as error:
                cleanup = error
            else:
                cleanup = ClusterOwnershipError("Cluster required forced shutdown")
        if cleanup is None and child.returncode != 0:
            cleanup = ClusterOwnershipError("Cluster did not shut down cleanly")
        if cleanup is not None:
            if failure is not None:
                raise BaseExceptionGroup("Cluster operation and cleanup failed", [failure, cleanup])
            raise cleanup


@contextmanager
def own_services(
    root: Path,
    settings_file: Path,
    assets: Path,
    *,
    stderr: BinaryIO | int | None = None,
    python: Path | None = None,
    deadline: float | None = None,
) -> Iterator[ClusterClient]:
    settings = load_settings(settings_file)
    recipe = load_recipe(root, settings)
    with (
        own_encoder(
            resolve_config(root, settings.encoder_settings_file),
            resolve_config(root, recipe.encoder_preset_file),
            assets,
            stderr=stderr,
            python=python,
            deadline=deadline,
        ) as encoder,
        own_cluster(
            root, settings_file, encoder, stderr=stderr, python=python, deadline=deadline
        ) as client,
    ):
        yield client
