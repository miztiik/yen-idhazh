"""How does replay admit only its own configured spaCy listener and stop it cleanly?"""

import os
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import httpx
import psutil
from cluster_stories.declare_contracts import Recipe, Settings
from text_encoder.own_encoder import kill_owned_child


def owns_listener(child: subprocess.Popen[bytes], host: str, port: int) -> int | None:
    """Inspect only the started child and its Windows interpreter redirector."""
    if child.poll() is not None:
        return None
    try:
        parent = psutil.Process(child.pid)
        processes = [parent] + (parent.children(recursive=False) if os.name == "nt" else [])
        for process in processes:
            for connection in process.net_connections(kind="tcp"):
                if (
                    connection.status == psutil.CONN_LISTEN and connection.laddr
                    and connection.laddr.ip == host and connection.laddr.port == port
                ):
                    return int(process.pid)
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return None
    return None


@contextmanager
def own_analysis(
    root: Path, recipe: Recipe, settings: Settings, stderr: int,
) -> Iterator[int | None]:
    if recipe.representation == "headline-summary":
        yield None
        return
    from text_analysis.declare_api_contracts import HEALTH_PATH, TextAnalysisHealth
    from text_analysis.load_service_settings import load_service_settings

    analysis = load_service_settings(root)
    listener = analysis.listener
    child = subprocess.Popen(
        [sys.executable, "-m", "text_analysis", "--root", str(root.resolve()), "--exit-on-stdin"],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=stderr,
    )
    failure: BaseException | None = None
    try:
        deadline = time.monotonic() + settings.startup_timeout_ms / 1000
        with httpx.Client(
            base_url=recipe.sentences.analysis.base_url, follow_redirects=False, trust_env=False,
            timeout=recipe.sentences.analysis.request_timeout_seconds,
        ) as client:
            while True:
                if child.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError("Owned spaCy listener unavailable")
                pid = owns_listener(child, listener.host, listener.port)
                if pid is None:
                    time.sleep(settings.probe_interval_ms / 1000)
                    continue
                try:
                    with client.stream("GET", HEALTH_PATH) as response:
                        body = bytearray()
                        for chunk in response.iter_bytes():
                            if len(body) + len(chunk) > recipe.sentences.max_response_bytes:
                                raise RuntimeError("spaCy health exceeds its bound")
                            body.extend(chunk)
                        if response.status_code != 200:
                            raise RuntimeError("spaCy health refused readiness")
                        health = TextAnalysisHealth.model_validate_json(bytes(body))
                except (httpx.ConnectError, httpx.TimeoutException):
                    time.sleep(settings.probe_interval_ms / 1000)
                    continue
                if (
                    health.status != "ready"
                    or owns_listener(child, listener.host, listener.port) != pid
                ):
                    raise RuntimeError("spaCy readiness no longer belongs to the owned child")
                break
        yield pid
    except BaseException as error:
        failure = error
        raise
    finally:
        if child.stdin is not None:
            child.stdin.close()
        cleanup: BaseException | None = None
        try:
            child.wait(timeout=listener.shutdown_timeout_ms / 1000)
        except subprocess.TimeoutExpired:
            kill_owned_child(child, settings.force_shutdown_timeout_ms / 1000)
            cleanup = RuntimeError("spaCy required forced shutdown")
        if cleanup is None and child.returncode != 0:
            cleanup = RuntimeError("spaCy did not shut down cleanly")
        if cleanup is not None:
            if failure is not None:
                raise BaseExceptionGroup(
                    "Analysis operation and cleanup failed", [failure, cleanup],
                )
            raise cleanup
