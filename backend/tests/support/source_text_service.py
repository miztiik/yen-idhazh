"""Run the real TypeScript source-text API on an ephemeral loopback port for tests."""

from __future__ import annotations

import json
import shutil
import socket
import subprocess
import tempfile
import threading
from types import TracebackType
from typing import IO, Final

from support.paths import REPO_ROOT

_SERVE_SCRIPT: Final = REPO_ROOT / "services" / "host-probes" / "test" / "serve-source-text-api.ts"


def closed_loopback_origin() -> str:
    """Return a loopback origin whose ephemeral port is closed."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    return f"http://127.0.0.1:{port}"


class HangUpListener:
    """A loopback listener that closes every connection it accepts, and so never answers.

    A closed port is refused at once on Linux and after seconds on Windows; this fails
    the same way on both, so a test of every cleaning call stays quick.
    """

    def __init__(self) -> None:
        self._socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._socket.bind(("127.0.0.1", 0))
        self._socket.listen()
        self.origin = f"http://127.0.0.1:{self._socket.getsockname()[1]}"
        self._thread = threading.Thread(target=self._hang_up, daemon=True)
        self._thread.start()

    def _hang_up(self) -> None:
        while True:
            try:
                connection, _ = self._socket.accept()
            except OSError:
                return
            connection.close()

    def close(self) -> None:
        self._socket.close()
        self._thread.join(timeout=5)


class SourceTextServer:
    """The real `services/host-probes` source-text routes, started when first asked for.

    A suite that never cleans text never pays for the process. The child exits when
    this process does, because its stdin is a pipe this process holds.
    """

    def __init__(self) -> None:
        self._process: subprocess.Popen[str] | None = None
        self._stderr_file: IO[str] | None = None
        self._origin: str = ""

    def origin(self) -> str:
        if self._process is not None:
            return self._origin
        bun = shutil.which("bun")
        if bun is None:
            raise RuntimeError("Install Bun to run the tests that clean source text")
        # Stderr goes to a file rather than a pipe, so a long run of diagnostics can
        # never fill the pipe buffer and stall the server.
        stderr_file = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
        self._stderr_file = stderr_file
        process = subprocess.Popen(
            [bun, "--no-install", "run", str(_SERVE_SCRIPT)],
            cwd=REPO_ROOT / "services" / "host-probes",
            stdin=subprocess.PIPE,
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
            raise RuntimeError(f"the source-text test listener failed to start: {stderr}")
        self._origin = str(json.loads(ready_line)["origin"])
        return self._origin

    def stop(self) -> None:
        process = self._process
        self._process = None
        stderr_file = self._stderr_file
        self._stderr_file = None
        if process is not None:
            if process.stdin is not None:
                process.stdin.close()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            if process.stdout is not None:
                process.stdout.close()
        if stderr_file is not None:
            stderr_file.close()

    def __enter__(self) -> SourceTextServer:
        self.origin()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()
