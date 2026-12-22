"""How do the launcher and lazy pool workers announce only their own process pins?"""

import json
import os
import re
import sys
from http.client import HTTPConnection, HTTPException
from multiprocessing import resource_tracker
from pathlib import Path
from typing import TypedDict
from uuid import UUID

# The private Digest/Host Probes wire contract never carries more instances.
_MAX_PROCESSES = 16
_MAX_JOURNAL_BYTES = _MAX_PROCESSES * 256
_REGISTER_PATH = "/api/2026-12-11/register-task-process"


class _Pin(TypedDict):
    pid: int
    start_ticks: str


class _Entry(TypedDict):
    role: str
    slot: int
    pin: _Pin | None


def process_directory() -> Path | None:
    if sys.platform != "linux":
        return None
    name = os.environ.get("IDHAZH_TEXT_ANALYSIS_PROCESS_DIR", "")
    temp = os.environ.get("RUNNER_TEMP")
    if temp and re.fullmatch(r"idhazh-text-analysis\.[A-Za-z0-9]+", name):
        return Path(temp) / name
    return None


def _pin(pid: int | None) -> _Pin | None:
    if pid is None:
        return None
    try:
        # proc_pid_stat(5): starttime is field 22, after the parenthesized comm.
        with Path(f"/proc/{pid}/stat").open("rb") as source:
            data = source.read(_MAX_JOURNAL_BYTES + 1)
        name, _, tail = data.rpartition(b")")
        cells = tail.split()
        if (
            len(data) > _MAX_JOURNAL_BYTES or not name.startswith(f"{pid} (".encode("ascii"))
            or len(cells) <= 19 or not cells[19].isdigit() or len(cells[19]) > 20
        ):
            return None
        return {"pid": pid, "start_ticks": cells[19].decode("ascii")}
    except OSError:
        return None


def _announce(directory: Path, role: str, pid: int | None) -> _Entry | None:
    from fcntl import LOCK_EX, flock

    pin = _pin(pid)
    with (directory / "pins.jsonl").open("a+b") as journal:
        flock(journal, LOCK_EX)
        journal.seek(0)
        data = journal.read(_MAX_JOURNAL_BYTES + 1)
        lines = data.splitlines()
        if len(data) > _MAX_JOURNAL_BYTES or len(lines) > _MAX_PROCESSES:
            return None
        if len(lines) == _MAX_PROCESSES:
            journal.write(b'{"overflow":true}\n')
            return None
        entries = [json.loads(line) for line in lines]
        if not all(
            isinstance(item, dict) and isinstance(item.get("role"), str) for item in entries
        ):
            raise ValueError("Invalid owned process journal")
        slot = sum(item["role"] == role for item in entries)
        entry: _Entry = {"role": role, "slot": slot, "pin": pin}
        journal.write(json.dumps(entry, separators=(",", ":")).encode("ascii") + b"\n")
        return entry


def announce_listener(directory: Path, *, tracker: bool = False) -> None:
    try:
        # The spawn context's semaphores already started its own tracker;
        # never start one or look up runner-wide children to obtain a reading.
        pid = getattr(resource_tracker._resource_tracker, "_pid", None) if tracker else os.getpid()
        role = "text-analysis-resource-tracker" if tracker else "text-analysis-api"
        _announce(directory, role, pid)
    except (OSError, ValueError):
        # Digest will retain partial coverage for missing launch evidence.
        return


def announce_worker(directory: Path, timeout_ms: int) -> None:
    """Publish the expected slot before registering; telemetry cannot break pool startup."""
    try:
        entry = _announce(directory, "text-analysis-worker", os.getpid())
        if entry is None:
            return
        with (directory / "profile.json").open("rb") as source:
            data = source.read(_MAX_JOURNAL_BYTES + 1)
        if len(data) > _MAX_JOURNAL_BYTES:
            return
        profile = json.loads(data)
        if not isinstance(profile, dict) or set(profile) != {"handle", "host", "port"}:
            return
        handle, host, port = profile["handle"], profile["host"], profile["port"]
        if (
            not isinstance(handle, str) or host not in ("127.0.0.1", "::1")
            or type(port) is not int or not 1 <= port <= 65535
        ):
            return
        handle = UUID(handle)
        conn = HTTPConnection(host, port, timeout=timeout_ms / 1000)
        try:
            conn.request(
                "POST", _REGISTER_PATH, json.dumps({"handle": str(handle), "process": entry}),
                {"Content-Type": "application/json"},
            )
            # Returning after the response makes the collector's opening read
            # precede this worker's first article, not its first timer tick.
            with conn.getresponse() as response:
                response.read(_MAX_JOURNAL_BYTES)
        finally:
            conn.close()
    except (OSError, ValueError, TypeError, HTTPException):
        # The journal lets Digest distinguish a missed registration from no spawn.
        return
