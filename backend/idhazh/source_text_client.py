"""How does Python get source text cleaned, fenced and checked by the one cleaner?

The rules are TypeScript (`packages/common-contracts/src/source-text`) and the
machine listener serves them (`services/host-probes/src/source-text`). This module
is Python's whole side of that exchange: it reads the listener's address from
committed `config/hono-server.json` (`listeners.machine`), sends one JSON request
over loopback and returns the answer, or raises `SourceTextError`.

An environment variable never redirects it (Guardrail #11): article text goes only
where a committed value sends it. Nothing falls back to another cleaner: a process
with no listener fails at its first cleaning call and says why. A workflow starts the
listener around a command with `services/host-probes/src/api/run-listener-task.ts`.
"""

from __future__ import annotations

import http.client
import json
from collections.abc import Callable, Mapping
from functools import cache
from pathlib import Path
from typing import Any, Final, NamedTuple
from urllib.parse import urlsplit

from idhazh.contracts.source_text_limits import SourceTextLimits
from idhazh.repo_paths import DEFAULT_CONFIG_DIR

#: Pinned to `services/host-probes/src/source-text/declare-source-text-api.ts`
#: by `test_source_text_binding.py`, which asks a real listener for each path.
SOURCE_TEXT_HTTP_VERSION: Final = "2026-12-14"
_ROUTE: Final = f"/api/{SOURCE_TEXT_HTTP_VERSION}"
CLEAN_SOURCE_TEXT_PATH: Final = f"{_ROUTE}/clean-source-text"
FENCE_SOURCE_TEXT_PATH: Final = f"{_ROUTE}/fence-source-text"
CHECK_TURN_MARKER_PATH: Final = f"{_ROUTE}/check-turn-marker"
GET_SOURCE_TEXT_DECLARATION_PATH: Final = f"{_ROUTE}/get-source-text-declaration"

HONO_SERVER_CONFIG: Final = "hono-server.json"
HOST_PROBES_CONFIG: Final = "host-probes.json"
_LOOPBACK_HOSTS: Final = frozenset({"127.0.0.1", "::1"})

#: A cleaned text is at most 1.2 times the text it came from, because the shortest
#: address (`www.a`) is replaced by `[link]`, one character longer; JSON escaping of the
#: answer never exceeds that of the request. The slack covers the envelope and the fence.
_ANSWER_GROWTH: Final = 2
_ANSWER_SLACK_BYTES: Final = 4096


class SourceTextError(RuntimeError):
    """The cleaner gave no usable answer. It never carries text that was sent to it.

    A `RuntimeError` and not a `ValueError` on purpose: a validator that cleans text
    and the callers that treat a `ValueError` as bad input would otherwise take a
    missing listener for a bad article and carry on.
    """


class _Endpoint(NamedTuple):
    hostname: str
    port: int
    limits: SourceTextLimits


#: Set only by the test suite, to a callable returning the origin of a listener it
#: started on an ephemeral port. Production never sets it.
_test_origin: Callable[[], str] | None = None


def use_test_listener(origin: Callable[[], str] | None) -> None:
    global _test_origin
    _test_origin = origin


def _parse_loopback_origin(origin: str) -> tuple[str, int]:
    try:
        parsed = urlsplit(origin)
        port = parsed.port
    except ValueError as error:
        raise SourceTextError("the listener origin is not a valid address") from error
    hostname = parsed.hostname
    if (
        parsed.scheme != "http"
        or hostname not in _LOOPBACK_HOSTS
        or port is None
        or not 1 <= port <= 65535
        or parsed.path not in ("", "/")
        or parsed.query != ""
        or parsed.fragment != ""
        or parsed.username is not None
        or parsed.password is not None
    ):
        raise SourceTextError("the listener origin must be a bare http loopback host and port")
    return hostname, port


def read_listener_address(config_dir: Path = DEFAULT_CONFIG_DIR) -> tuple[str, int]:
    """The machine listener's loopback `(hostname, port)`, as committed config declares it."""
    try:
        raw: Any = json.loads((config_dir / HONO_SERVER_CONFIG).read_text(encoding="utf-8"))
        machine = raw["listeners"]["machine"]
        hostname, port = machine["hostname"], machine["port"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SourceTextError(f"cannot read listeners.machine from {HONO_SERVER_CONFIG}") from error
    if (
        not isinstance(hostname, str)
        or hostname not in _LOOPBACK_HOSTS
        or not isinstance(port, int)
        or isinstance(port, bool)
        or not 1 <= port <= 65535
    ):
        raise SourceTextError("listeners.machine must declare a loopback hostname and port")
    return hostname, port


def read_source_text_limits(config_dir: Path = DEFAULT_CONFIG_DIR) -> SourceTextLimits:
    """The `source_text` block of committed `config/host-probes.json`."""
    try:
        raw: Any = json.loads((config_dir / HOST_PROBES_CONFIG).read_text(encoding="utf-8"))
        return SourceTextLimits.model_validate(raw["source_text"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SourceTextError(f"cannot read source_text from {HOST_PROBES_CONFIG}") from error


@cache
def _committed_endpoint(config_dir: Path) -> _Endpoint:
    hostname, port = read_listener_address(config_dir)
    return _Endpoint(hostname, port, read_source_text_limits(config_dir))


def _endpoint() -> _Endpoint:
    committed = _committed_endpoint(DEFAULT_CONFIG_DIR)
    if _test_origin is None:
        return committed
    hostname, port = _parse_loopback_origin(_test_origin())
    return _Endpoint(hostname, port, committed.limits)


def ask_source_text(path: str, request: Mapping[str, str] | None = None) -> dict[str, Any]:
    """One call to the cleaner: a POST of `request`, or a GET when there is none."""
    endpoint = _endpoint()
    operation = path.rsplit("/", 1)[-1]
    body = None if request is None else json.dumps(request).encode("ascii")
    if body is not None and len(body) > endpoint.limits.max_request_bytes:
        raise SourceTextError(f"{operation}: the request exceeds source_text.max_request_bytes")
    answer_bound = _ANSWER_GROWTH * endpoint.limits.max_request_bytes + _ANSWER_SLACK_BYTES
    connection = http.client.HTTPConnection(
        endpoint.hostname, endpoint.port, timeout=endpoint.limits.request_timeout_seconds
    )
    try:
        connection.request(
            "GET" if body is None else "POST",
            path,
            body=body,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
        with connection.getresponse() as response:
            status = response.status
            raw = response.read(answer_bound + 1)
    except (OSError, http.client.HTTPException) as error:
        raise SourceTextError(
            f"{operation}: no answer from the machine listener ({type(error).__name__}); "
            "run the command with services/host-probes/src/api/run-listener-task.ts"
        ) from error
    finally:
        connection.close()
    if len(raw) > answer_bound:
        raise SourceTextError(f"{operation}: the answer exceeded its bound")
    if status != 200:
        refusal = _code(raw, status)
        raise SourceTextError(f"{operation}: the machine listener refused the request: {refusal}")
    try:
        answer = json.loads(raw)
    except ValueError as error:
        raise SourceTextError(f"{operation}: the answer was not JSON") from error
    if not isinstance(answer, dict):
        raise SourceTextError(f"{operation}: the answer was not an object")
    return answer


def _code(raw: bytes, status: int) -> str:
    """The refusal code the listener named, or the HTTP status when it named none."""
    try:
        code = json.loads(raw)["code"]
    except (ValueError, KeyError, TypeError):
        return f"HTTP {status}"
    if (
        isinstance(code, str)
        and len(code) <= 64
        and code.isascii()
        and code.replace("_", "").isalnum()
    ):
        return code
    return f"HTTP {status}"
