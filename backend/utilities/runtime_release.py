"""Which published Ubuntu x64 CPU archive will this run install?"""

from __future__ import annotations

import json
import os
import re
import urllib.request
from dataclasses import asdict, dataclass
from typing import Final

# Official protocol endpoints and platform spelling, not a release policy.
RELEASES_API: Final = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=20"
RELEASE_DOWNLOAD: Final = "https://github.com/ggml-org/llama.cpp/releases/download"
CPU_ARCHIVE: Final = re.compile(r"llama-(b\d+)-bin-ubuntu-x64\.tar\.gz")


@dataclass(frozen=True)
class RuntimeRelease:
    """The transient selection passed unchanged from planning to every installer."""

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


def select_runtime_release(releases: list[dict[str, object]]) -> RuntimeRelease:
    """Choose the newest published release carrying the required CPU archive."""
    for release in sorted(releases, key=lambda row: str(row.get("published_at", "")), reverse=True):
        if release.get("draft") or not release.get("published_at"):
            continue
        assets = release.get("assets")
        if not isinstance(assets, list):
            raise ValueError("release metadata has no asset list")
        matches = [
            asset for asset in assets
            if isinstance(asset, dict) and CPU_ARCHIVE.fullmatch(str(asset.get("name", "")))
        ]
        if not matches:
            continue
        if len(matches) != 1:
            raise ValueError("release metadata has multiple Ubuntu x64 CPU archives")
        asset = matches[0]
        match = CPU_ARCHIVE.fullmatch(asset["name"])
        assert match is not None
        if release.get("tag_name") != match[1]:
            raise ValueError("release tag and CPU archive build disagree")
        digest = asset.get("digest")
        if digest is not None and (
            not isinstance(digest, str) or not digest.startswith("sha256:")
        ):
            raise ValueError("release metadata contains an unsupported archive digest")
        return RuntimeRelease(match[1], asset["name"], None if digest is None else digest[7:])
    raise ValueError("published release metadata contains no Ubuntu x64 CPU archive")


def resolve_runtime_release(timeout: int) -> RuntimeRelease:
    """Authenticate only the bounded metadata lookup, never the archive transfer."""
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        raise SystemExit("GITHUB_TOKEN must be set to look the release up")
    request = urllib.request.Request(
        RELEASES_API,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        releases = json.load(response)
    if not isinstance(releases, list):
        raise ValueError("release metadata must be a list")
    return select_runtime_release(releases)
