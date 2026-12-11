"""What does an installer read of the runtime release a job selected?"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from typing import Final

# Official protocol endpoint and platform spelling, not a release policy.
RELEASE_DOWNLOAD: Final = "https://github.com/ggml-org/llama.cpp/releases/download"
CPU_ARCHIVE: Final = re.compile(r"llama-(b\d+)-bin-ubuntu-x64\.tar\.gz")


@dataclass(frozen=True)
class RuntimeRelease:
    """The transient selection a job hands to every installer.

    `tools/select-runtime-release` writes it; the installer only reads it, so a
    lookup never happens here.
    """

    build: str
    asset: str
    sha256: str | None

    def __post_init__(self) -> None:
        match = CPU_ARCHIVE.fullmatch(self.asset)
        if match is None or match[1] != self.build:
            raise ValueError("runtime release must name its build's Ubuntu x64 CPU archive")
        if self.sha256 is not None and not re.fullmatch(r"[0-9a-f]{64}", self.sha256):
            raise ValueError("runtime release sha256 must be a lowercase SHA-256 digest")

    @property
    def url(self) -> str:
        return f"{RELEASE_DOWNLOAD}/{self.build}/{self.asset}"

    def to_json(self) -> str:
        return json.dumps(asdict(self), separators=(",", ":"))

    @classmethod
    def from_json(cls, text: str) -> RuntimeRelease:
        value = json.loads(text)
        if not isinstance(value, dict) or set(value) != {"build", "asset", "sha256"}:
            raise ValueError("runtime release must declare build, asset and sha256")
        if (
            not isinstance(value["build"], str) or not isinstance(value["asset"], str)
            or (value["sha256"] is not None and not isinstance(value["sha256"], str))
        ):
            raise ValueError("runtime release fields must be strings, with nullable sha256")
        return cls(**value)
