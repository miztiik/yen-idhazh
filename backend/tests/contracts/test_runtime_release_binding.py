"""Does the installer read exactly what the TypeScript runtime selection publishes?"""

from __future__ import annotations

import json
import shutil
import subprocess

import pytest
from support.paths import REPO_ROOT

from utilities.runtime_release import RuntimeRelease

pytestmark = pytest.mark.contract

# The real step composition, with the one network read answered from stdin.
_PUBLISH_SCRIPT = """
import { describeRuntimeRelease } from "./src/describe-runtime-release.ts";
const listing = await Bun.stdin.json();
process.stdout.write(await describeRuntimeRelease({ GITHUB_TOKEN: "binding" }, async () => listing));
"""


def _published(listing: list[dict[str, object]]) -> dict[str, str]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the runtime selection binding gate"
    completed = subprocess.run(
        [bun, "--no-install", "--eval", _PUBLISH_SCRIPT],
        cwd=REPO_ROOT / "tools" / "select-runtime-release",
        input=json.dumps(listing),
        text=True,
        capture_output=True,
        check=True,
        timeout=60,
    )
    return dict(line.split("=", 1) for line in completed.stdout.splitlines())


@pytest.mark.parametrize("digest", [None, "sha256:" + "c" * 64])
def test_installer_reads_back_the_release_the_typescript_selection_publishes(
    digest: str | None,
) -> None:
    asset = "llama-b123-bin-ubuntu-x64.tar.gz"
    published = _published([{
        "tag_name": "b123",
        "published_at": "2026-12-11T00:00:00Z",
        "draft": False,
        "assets": [{"name": asset, "digest": digest}],
    }])
    release = RuntimeRelease("b123", asset, None if digest is None else "c" * 64)
    assert list(published) == ["llama_cpp_build", "llama_cpp_release"]
    assert published["llama_cpp_build"] == release.build
    assert published["llama_cpp_release"] == release.to_json()
    assert RuntimeRelease.from_json(published["llama_cpp_release"]) == release
