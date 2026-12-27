"""Can a failed story-facts upload cost a Work shard anything else?"""

from __future__ import annotations

import re

import pytest
from support.paths import REPO_ROOT, read_text

pytestmark = pytest.mark.workflow


def _steps(workflow: str) -> list[str]:
    """Each step of one named workflow file, with its own keys only, in file order."""
    text = read_text(REPO_ROOT / ".github" / "workflows" / workflow)
    steps = []
    for block in re.split(r"(?m)^      - ", text)[1:]:
        first, *rest = block.split("\n")
        keys = [first]
        for line in rest:
            if line.startswith("        "):
                keys.append(line)
            elif line.strip() and not line.lstrip().startswith("#"):
                break
        steps.append("\n".join(keys))
    return steps


@pytest.mark.parametrize("workflow", ["digest.yml", "digest-work.yml"])
def test_the_facts_upload_runs_after_the_receipts_and_cannot_fail_the_shard(workflow: str) -> None:
    steps = _steps(workflow)
    (facts,) = [at for at, step in enumerate(steps) if "name: story-facts-" in step]
    (receipts,) = [at for at, step in enumerate(steps) if "name: work-receipts-" in step]
    assert facts > receipts
    assert "continue-on-error: true" in steps[facts]
    limit = re.search(r"timeout-minutes: (\d+)", steps[facts])
    assert limit is not None and int(limit[1]) <= 5
