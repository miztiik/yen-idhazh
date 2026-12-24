"""How does a trusted Python caller ask Host Probes to file this job's host fingerprint?"""

from __future__ import annotations

import json
import logging
import os
import sys
from collections.abc import Mapping
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import Field, TypeAdapter

from idhazh.contracts.base import DateStamp, Model, RelPath, Sha256
from idhazh.contracts.file_envelope import UnitId, WriterIdentity
from idhazh.contracts.host_fingerprint import HOST_HARDWARE_VERSION, HostHardwareRow
from idhazh.publication_paths import IntegrityError, relative, safe_file
from idhazh.telemetry.host import process_start_ticks

ORIGIN_ENV = "IDHAZH_MACHINE_API_ORIGIN"
STATE_ROOT_ENV = "IDHAZH_MACHINE_API_STATE_ROOT"
FINGERPRINT_PATH = f"/api/{HOST_HARDWARE_VERSION}/capture-host-fingerprint"
LOG = logging.getLogger(__name__)


class RecordedFile(Model):
    """The native writer's receipt names a stored-row digest, not a byte hash."""

    path: RelPath
    file_id: UUID
    unit_id: UnitId
    covers: DateStamp
    content_sha256: Sha256
    row_count: Literal[1]


class Captured(Model):
    status: Literal["written"]
    row: HostHardwareRow
    files: tuple[RecordedFile]
    unavailable: dict[str, str]


class CaptureDisabled(Model):
    status: Literal["disabled"]
    row: None
    files: tuple[()]
    unavailable: dict[str, str]


CAPTURE_RESPONSE: TypeAdapter[Captured | CaptureDisabled] = TypeAdapter(
    Annotated[Captured | CaptureDisabled, Field(discriminator="status")]
)


class MachineApiError(RuntimeError):
    """A measurement command failed, without changing the measured task's outcome."""


class MachineApi:
    def __init__(self, origin: str, *, timeout_ms: int, max_response_bytes: int) -> None:
        address = urlsplit(origin)
        port = address.port
        hostname = address.hostname
        if (
            address.scheme != "http" or hostname not in ("127.0.0.1", "::1") or not port
            or address.username or address.password or address.path or address.query
            or address.fragment or timeout_ms <= 0 or max_response_bytes <= 0
        ):
            raise MachineApiError("invalid owned machine listener settings")
        self.hostname = hostname
        self.port = port
        self.timeout = timeout_ms / 1000
        self.max_response_bytes = max_response_bytes

    @classmethod
    def for_job(cls) -> MachineApi | None:
        if origin := os.environ.get(ORIGIN_ENV):
            try:
                return cls(
                    origin, timeout_ms=int(os.environ["IDHAZH_MACHINE_API_TIMEOUT_MS"]),
                    max_response_bytes=int(os.environ["IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES"]),
                )
            except (ValueError, KeyError) as error:
                raise MachineApiError("invalid owned machine listener settings") from error
        return None

    def _post(self, path: str, payload: Mapping[str, object]) -> bytes:
        conn = HTTPConnection(self.hostname, self.port, timeout=self.timeout)
        try:
            conn.request("POST", path, json.dumps(payload), {"Content-Type": "application/json"})
            with conn.getresponse() as response:
                if response.status != 200:
                    operation = path.rsplit("/", 1)[-1]
                    # Native errors are bounded; their status is sufficient here.
                    raise MachineApiError(f"{operation} returned HTTP {response.status}")
                data = response.read(self.max_response_bytes + 1)
        except (OSError, HTTPException) as error:
            raise MachineApiError(f"{path.rsplit('/', 1)[-1]} could not complete") from error
        finally:
            conn.close()
        if len(data) > self.max_response_bytes:
            raise MachineApiError("machine response exceeded its byte bound")
        return data

    def fingerprint(
        self, date: str, identity: WriterIdentity, *, ask_placement: bool = True,
    ) -> Captured | CaptureDisabled:
        return CAPTURE_RESPONSE.validate_json(
            self._post(FINGERPRINT_PATH, fingerprint_request(
                date, identity, ask_placement=ask_placement,
            )),
        )


def unavailable(task: str, stage: str, error: Exception) -> None:
    detail = str(error) if isinstance(error, MachineApiError) else type(error).__name__
    warn(f"{stage} unavailable for {task}: {detail}")


def warn(message: str) -> None:
    """Report trusted instrument status even when the caller omits unstructured logs."""
    if os.environ.get("GITHUB_ACTIONS") == "true":
        print(f"::warning title=Task Performance::{message}", file=sys.stderr)
    else:
        LOG.warning("Task Performance: %s", message)


def fingerprint_request(
    date: str, identity: WriterIdentity, *, ask_placement: bool = True,
) -> dict[str, object]:
    pid = os.getpid()
    ticks = process_start_ticks(pid)
    return {
        "date": date,
        "writer": identity.model_dump(mode="json"),
        "target": {"pid": pid, "start_ticks": str(ticks)} if ticks is not None else None,
        **({} if ask_placement else {"ask_placement": False}),
    }


def job_runtime_expected() -> bool:
    return os.environ.get("IDHAZH_MACHINE_APIS_READY") == "true"


def private_state(repo: Path) -> Path:
    root = relative(os.environ[STATE_ROOT_ENV])
    parts = root.split("/")
    if (
        len(parts) != 4 or parts[:2] != ["backend", "var"]
        or not parts[2].startswith("machine-task-") or parts[3] != "state"
    ):
        raise IntegrityError("machine recording state is not job private")
    safe_file(repo, f"{root}/.machine-output", exists=False)
    return repo / root
