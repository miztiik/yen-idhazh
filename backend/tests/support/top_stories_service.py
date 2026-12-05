"""Run the real TypeScript Top stories service on an ephemeral loopback port for tests."""

from __future__ import annotations

import http.client
import json
import shutil
import socket
import subprocess
import tempfile
from types import TracebackType
from typing import IO, Final
from urllib.parse import urlsplit

from support.paths import REPO_ROOT

HEALTH_PATH: Final = "/api/2026-12-05/get-top-stories-health"

_SERVE_SCRIPT: Final = """
import { join } from "node:path";
import { createTopStoriesApp } from "./src/create-top-stories-app.ts";
import { loadTopStoriesConfig } from "./src/load-top-stories-config.ts";

const root = join(process.cwd(), "..", "..");
const config = await loadTopStoriesConfig(join(root, "config", "top-stories.json"));
const app = createTopStoriesApp({ config });
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  maxRequestBodySize: app.maxRequestBodyBytes,
  fetch: (request, instance) => app.fetch(request, { server: instance }),
});
console.log(JSON.stringify({ origin: `http://127.0.0.1:${server.port}` }));
const shutdown = async () => {
  server.stop(true);
  await app.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
"""


def closed_loopback_origin() -> str:
    """Return a loopback origin whose ephemeral port is closed."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    return f"http://127.0.0.1:{port}"


class TopStoriesServer:
    """Real `services/top-stories` Hono listener bound to an ephemeral loopback port."""

    def __init__(self) -> None:
        self._process: subprocess.Popen[str] | None = None
        self._stderr_file: IO[str] | None = None
        self.origin: str = ""

    def start(self) -> str:
        if self._process is not None:
            return self.origin
        bun = shutil.which("bun")
        if bun is None:
            raise RuntimeError("Install Bun to run Top stories API integration tests")
        # Write stderr to an unbuffered temporary file rather than a PIPE so
        # per-request CloudEvent diagnostics never fill the OS pipe buffer and
        # deadlock the server across many requests on one pytest worker.
        stderr_file = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
        self._stderr_file = stderr_file
        process = subprocess.Popen(
            [bun, "--no-install", "--eval", _SERVE_SCRIPT],
            cwd=REPO_ROOT / "services" / "top-stories",
            stdout=subprocess.PIPE,
            stderr=stderr_file,
            text=True,
        )
        self._process = process
        assert process.stdout is not None
        ready_line = process.stdout.readline().strip()
        if not ready_line:
            stderr_file.seek(0)
            stderr = stderr_file.read()
            self.stop()
            raise RuntimeError(f"Top stories test listener failed to start: {stderr}")
        payload = json.loads(ready_line)
        origin = str(payload["origin"])
        self._verify_health(origin)
        self.origin = origin
        return origin

    def _verify_health(self, origin: str) -> None:
        parsed = urlsplit(origin)
        assert parsed.hostname is not None and parsed.port is not None
        connection = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5.0)
        try:
            connection.request("GET", HEALTH_PATH)
            with connection.getresponse() as response:
                body = response.read()
                if response.status != 200:
                    raise RuntimeError(
                        f"Top stories test listener health returned HTTP {response.status}: {body!r}"
                    )
        finally:
            connection.close()

    def stop(self) -> None:
        process = self._process
        self._process = None
        stderr_file = self._stderr_file
        self._stderr_file = None
        if process is not None:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
            if process.stdout is not None:
                process.stdout.close()
        if stderr_file is not None:
            stderr_file.close()

    def __enter__(self) -> TopStoriesServer:
        self.start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()
