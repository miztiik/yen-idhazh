"""On what machine, with which libraries, was one parity reading taken?

A number about arithmetic is a claim about the machine as much as about the code (Guardrail #10),
and the committed vectors record neither: which CPU kernels ran is not in them. So every reading
carries the CPU's model and flags, the image the runner reports, the versions of both runtimes and
the encoder identity the service reported through its binding - never the binding itself, which
holds a lease.
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

#: Where a Linux machine describes its processors. Other systems fall back to `platform`.
CPUINFO: Final = Path("/proc/cpuinfo")
#: What a hosted runner exports to say which image and commit the reading was taken on.
RUNNER_VARIABLES: Final = (
    "ImageOS",
    "ImageVersion",
    "RUNNER_OS",
    "RUNNER_ARCH",
    "GITHUB_SHA",
)


def parse_cpuinfo(text: str) -> dict[str, Any]:
    """The first processor's model name and flag set; the others of a machine share them."""
    model = ""
    flags: list[str] = []
    for line in text.splitlines():
        name, _, value = line.partition(":")
        name, value = name.strip(), value.strip()
        if name == "model name" and not model:
            model = value
        elif name == "flags" and not flags:
            flags = sorted(value.split())
        if model and flags:
            break
    return {"model_name": model, "flags": flags}


def _version_of(command: str) -> str | None:
    found = shutil.which(command)
    if found is None:
        return None
    run = subprocess.run([found, "--version"], capture_output=True, text=True, check=False)
    return run.stdout.strip() or None


def read_conditions(
    *,
    python_versions: Mapping[str, str],
    service_identity: Mapping[str, Any],
    reader_runtimes: Mapping[str, str],
) -> dict[str, Any]:
    """Everything a later reader needs to know the machine and the libraries by."""
    cpu = (
        parse_cpuinfo(CPUINFO.read_text(encoding="utf-8"))
        if CPUINFO.is_file()
        else {"model_name": platform.processor() or "unknown", "flags": []}
    )
    return {
        "measured_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cpu": cpu,
        "logical_cpus": os.cpu_count(),
        "platform": platform.platform(),
        "runner": {name: os.environ[name] for name in RUNNER_VARIABLES if name in os.environ},
        "python": platform.python_version(),
        "python_libraries": dict(python_versions),
        "node": _version_of("node"),
        "bun": _version_of("bun"),
        "service_encoder": dict(service_identity),
        "reader_runtimes": dict(reader_runtimes),
    }
