"""How much did Linux throttle the CPU cgroup during a measured interval?"""

from __future__ import annotations

import logging
import os
import sys
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Final

_MEMBERSHIP: Final = Path("/proc/self/cgroup")
_MOUNT: Final = Path("/sys/fs/cgroup")
# Bound kernel reads, including on an unexpected mount.
_MAX_BYTES: Final = 4096
_STAT_KEYS: Final = ("nr_throttled", "throttled_usec")
_LOG = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CpuThrottle:
    source: tuple[int, int]
    nr_throttled: int
    throttled_usec: int

    def since(self, opening: CpuThrottle | None) -> tuple[int | None, int | None]:
        if opening is None or self.source != opening.source:
            return None, None
        count = self.nr_throttled - opening.nr_throttled
        usec = self.throttled_usec - opening.throttled_usec
        return (count, usec) if count >= 0 and usec >= 0 else (None, None)


def parse_cpu_stat(text: str, *, source: tuple[int, int]) -> CpuThrottle | None:
    values: dict[str, int] = {}
    for line in text.splitlines():
        key, _, value = line.partition(" ")
        if key in _STAT_KEYS:
            if key in values or not value.isascii() or not value.isdecimal():
                raise ValueError(f"invalid cgroup cpu.stat field {key}")
            values[key] = int(value)
    if not all(key in values for key in _STAT_KEYS):
        return None
    return CpuThrottle(source, values["nr_throttled"], values["throttled_usec"])


def _read(stream: BinaryIO) -> str:
    data = stream.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise ValueError("cgroup evidence exceeded its byte bound")
    return data.decode("utf-8")


def sample() -> CpuThrottle | None:
    """Observe the process's own cgroup v2, not an unrelated mount-root group."""
    if not sys.platform.startswith("linux"):
        return None
    try:
        with _MEMBERSHIP.open("rb") as members:
            groups = _read(members)
        name = next((line[3:] for line in groups.splitlines() if line.startswith("0::")), None)
        if name is None:
            return None
        group = PurePosixPath(name)
        if group.root != "/" or ".." in group.parts:
            return None
        with _MOUNT.joinpath(*group.parts[1:], "cpu.stat").open("rb") as stats:
            held = os.fstat(stats.fileno())
            return parse_cpu_stat(_read(stats), source=(held.st_dev, held.st_ino))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as error:
        _LOG.warning("Cgroup CPU throttling unavailable: %s", type(error).__name__)
        return None
