"""How does one verified native model stay inside its owner's lifetime?"""

from __future__ import annotations

import ipaddress
import os
import shutil
import subprocess
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Final, NoReturn

if TYPE_CHECKING:
    from idhazh.contracts.model_server_pin import ModelServerPin
    from idhazh.contracts.task_performance import TaskPerformanceOutcome

_METRICS_READ_TIMEOUT_SECONDS: Final = 30
SERVING_COUNTERS_PATH: Final = Path("llama-metrics.prom")


class NativeListenerEvidenceTooLargeError(RuntimeError):
    """The bounded kernel listener evidence could not be inspected."""


def owns_listener(pid: int, port: int, limit: int, *, host: str | None = None) -> bool:
    """Prove listener ownership by inode, and optionally require the exact sole bind."""
    inodes: set[str] = set()
    with os.scandir(f"/proc/{pid}/fd") as entries:
        for entry in entries:
            try:
                target = str(Path(entry.path).readlink())
            except FileNotFoundError:
                continue
            if target.startswith("socket:[") and target.endswith("]"):
                inodes.add(target[8:-1])
    expected = None
    if host is not None:
        address = ipaddress.ip_address(host)
        packed = address.packed
        # Linux prints each address word as a host-endian integer in /proc/net/tcp{,6}.
        encoded_address = "".join(
            f"{int.from_bytes(packed[offset:offset + 4], sys.byteorder):08X}"
            for offset in range(0, len(packed), 4)
        )
        expected = ("tcp" if address.version == 4 else "tcp6", encoded_address, True)
    listeners: list[tuple[str, str, bool]] = []
    for table in ("tcp", "tcp6"):
        with Path(f"/proc/{pid}/net/{table}").open("rb") as stream:
            encoded = stream.read(limit + 1)
        if len(encoded) > limit:
            raise NativeListenerEvidenceTooLargeError("native listener evidence is too large")
        for row in encoded.decode("ascii").splitlines()[1:]:
            fields = row.split()
            if len(fields) <= 9 or fields[3] != "0A":
                continue
            address_hex, port_hex = fields[1].rsplit(":", 1)
            if int(port_hex, 16) != port:
                continue
            owned = fields[9] in inodes
            if expected is None and owned:
                return True
            listeners.append((table, address_hex, owned))
    return expected is not None and listeners == [expected]


def parent_bound_command(command: list[str]) -> list[str]:
    """Arm parent-death protection before exec, even if the owner exits during startup."""
    wrapper = shutil.which("setpriv") if sys.platform.startswith("linux") else None
    if wrapper is None:
        raise OSError("Native parent-death protection requires Linux setpriv.")
    return [
        wrapper, "--pdeathsig=KILL", "--", sys.executable,
        str(Path(__file__).resolve()), str(os.getpid()), *command,
    ]


def _exec_owned_native_child(args: list[str]) -> NoReturn:
    try:
        expected_parent = int(args[0])
        command = args[1:]
        if expected_parent > 0 and os.getppid() == expected_parent and command:
            os.execv(command[0], command)
    except (OSError, ValueError, IndexError):
        pass
    raise SystemExit(1)


def reap_owned_child(
    process: subprocess.Popen[bytes], *, shutdown_seconds: float, forced_exit_seconds: float,
) -> bool:
    """Reap only our child. Return whether graceful shutdown required escalation."""
    try:
        if process.poll() is not None:
            return False
        process.terminate()
        process.wait(timeout=shutdown_seconds)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=forced_exit_seconds)
        return True
    except BaseException:
        # A second cancellation during graceful shutdown must not abandon the child.
        process.kill()
        process.wait(timeout=forced_exit_seconds)
        raise
    return False


def _utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def observation_unavailable(reason: str) -> None:
    print(f"::warning title=Model serving observation::{reason}", file=sys.stderr)


def capture_serving_observation(
    pin: ModelServerPin, base: str, model_id: str, outcome: TaskPerformanceOutcome,
    counters_path: Path, *, enabled: bool, owns_port: Callable[[], bool],
    observe_context_peak: bool = False,
) -> dict[str, object] | None:
    """The shared counters-only operation; the owning caller decides when to stop."""
    from idhazh.llm.serving_metrics import CAPTURE_BYTES, retain_serving_capture

    if not enabled:
        observation_unavailable("metrics_configured_off")
        return None
    if not owns_port():
        observation_unavailable("metrics_listener_unverified")
        return None
    try:
        # curl applies its whole-request deadline; no redirects, ambient proxy or retries.
        flags = [
            "--fail", "--silent", "--show-error", "--noproxy", "*",
            "--max-time", str(_METRICS_READ_TIMEOUT_SECONDS),
            "--max-filesize", str(CAPTURE_BYTES),
        ]
        reply = subprocess.run(
            ["curl", "--disable", *flags, base + "/metrics"], stdout=subprocess.PIPE, check=False,
        )
    except OSError:
        observation_unavailable("metrics_unreadable")
        return None
    if reply.returncode != 0:
        observation_unavailable("metrics_unreadable")
        return None
    if not owns_port():
        observation_unavailable("metrics_listener_changed_during_read")
        return None
    if len(reply.stdout) > CAPTURE_BYTES:
        observation_unavailable("metrics_exceed_capture_bound")
        return None
    try:
        measurement: dict[str, object] | None = retain_serving_capture(
            counters_path, reply.stdout, subject_id=model_id, outcome=outcome,
            started_at=pin.started_at, finished_at=_utc_now(),
            observe_context_peak=observe_context_peak,
        )
    except ValueError:
        observation_unavailable("prompt_pair_invalid")
        return None
    if measurement is None:
        observation_unavailable("serving_pairs_incomplete")
    return measurement


if __name__ == "__main__":
    _exec_owned_native_child(sys.argv[1:])
