"""Run the real TypeScript search encoder on an ephemeral loopback port for tests."""

from __future__ import annotations

import json
import shutil
import socket
import subprocess
import tempfile
import threading
from types import TracebackType
from typing import IO, Any, Final

from support.paths import REPO_ROOT

_PACKAGE: Final = REPO_ROOT / "services" / "text-encoder"
_SERVE_SCRIPT: Final = _PACKAGE / "test" / "serve-search-encoder.ts"
_INSTALL: Final = "bun install --frozen-lockfile --cwd services/text-encoder"
_STDERR_TAIL_CHARS: Final = 2000


class LoopbackListener:
    """A loopback listener that gives every connection one fixed raw HTTP response, or silence.

    With no response it accepts and holds each connection and never answers, so a client
    waits until its own timeout. With one it reads the whole request first, because a peer
    that closes on unread data resets the connection and the client then sees no answer.
    """

    def __init__(self, response: bytes | None = None) -> None:
        self._response = response
        self._socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._socket.bind(("127.0.0.1", 0))
        self._socket.listen()
        self._socket.settimeout(0.1)
        self.origin = f"http://127.0.0.1:{self._socket.getsockname()[1]}"
        self._held: list[socket.socket] = []
        self._closed = threading.Event()
        self._thread = threading.Thread(target=self._serve, daemon=True)
        self._thread.start()

    def _serve(self) -> None:
        while not self._closed.is_set():
            try:
                connection, _ = self._socket.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            self._held.append(connection)
            if self._response is not None:
                self._answer(connection, self._response)

    @staticmethod
    def _answer(connection: socket.socket, response: bytes) -> None:
        connection.settimeout(5)
        received = b""
        while b"\r\n\r\n" not in received:
            chunk = connection.recv(65536)
            if not chunk:
                return
            received += chunk
        head, _, body = received.partition(b"\r\n\r\n")
        length = 0
        for line in head.split(b"\r\n"):
            name, _, value = line.partition(b":")
            if name.lower() == b"content-length":
                length = int(value)
        while len(body) < length:
            chunk = connection.recv(65536)
            if not chunk:
                return
            body += chunk
        connection.sendall(response)

    def close(self) -> None:
        self._closed.set()
        self._thread.join(timeout=5)
        self._socket.close()
        for connection in self._held:
            connection.close()


def http_response(status: int, body: bytes) -> bytes:
    """A complete HTTP/1.1 response that says its own length and then closes."""
    head = (
        f"HTTP/1.1 {status} Planted\r\nContent-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n"
    )
    return head.encode("ascii") + body


class SearchEncoderServer:
    """The real `services/text-encoder` search process, started when first asked for.

    A suite that never encodes text never pays for the process or its model. The child
    exits when this process does, because its stdin is a pipe this process holds. A start
    that fails says how to install the package; the tests that need it never skip.
    """

    def __init__(self) -> None:
        self._process: subprocess.Popen[str] | None = None
        self._stderr_file: IO[str] | None = None
        self._ready: dict[str, Any] = {}

    def _start(self) -> dict[str, Any]:
        if self._process is not None:
            return self._ready
        bun = shutil.which("bun")
        if bun is None:
            raise RuntimeError(
                f"Install Bun to run the tests that need the search encoder, then run: {_INSTALL}"
            )
        # Stderr goes to a file rather than a pipe, so a long run of diagnostics can
        # never fill the pipe buffer and stall the server.
        stderr_file = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
        self._stderr_file = stderr_file
        process = subprocess.Popen(
            [bun, "--no-install", "run", str(_SERVE_SCRIPT)],
            cwd=_PACKAGE,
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
            stderr = stderr_file.read()[-_STDERR_TAIL_CHARS:]
            self.stop()
            raise RuntimeError(
                f"the search-encoder test listener failed to start; run: {_INSTALL}\n{stderr}"
            )
        ready: dict[str, Any] = json.loads(ready_line)
        self._ready = ready
        return ready

    def origin(self) -> str:
        return str(self._start()["origin"])

    def binding(self) -> dict[str, Any]:
        """The binding a command would receive from the task wrapper, as a fresh copy."""
        binding: dict[str, Any] = json.loads(json.dumps(self._start()["binding"]))
        return binding

    def stop(self) -> None:
        process = self._process
        self._process = None
        stderr_file = self._stderr_file
        self._stderr_file = None
        if process is not None:
            if process.stdin is not None:
                process.stdin.close()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            if process.stdout is not None:
                process.stdout.close()
        if stderr_file is not None:
            stderr_file.close()

    def __enter__(self) -> SearchEncoderServer:
        self._start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()
