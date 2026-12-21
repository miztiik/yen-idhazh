"""Does a pipeline-test draw write the request the planner's page-planning script accepts?"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT
from support.selected_articles import DAY, PRODUCER_SHA

from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from utilities import pipeline_draw, pipeline_test_case

pytestmark = pytest.mark.contract

#: The run the drawn request is made for in these tests.
EXECUTION = 4101

#: Bun parses the request with the planner's own schema, so the verdict is the
#: TypeScript owner's rather than a second Python opinion of it.
_PARSE_WITH_THE_PLANNERS_SCHEMA = """
import { GivenPagesRequestSchema } from './services/feed-ingest-plan/src/declare-given-pages-request.ts';
GivenPagesRequestSchema.parse(await Bun.stdin.json());
"""


def planner_verdict(request: bytes) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["bun", "--no-install", "--no-env-file", "-e", _PARSE_WITH_THE_PLANNERS_SCHEMA],
        cwd=REPO_ROOT, check=False, capture_output=True, timeout=60, input=request,
    )


def test_a_draw_writes_the_request_the_planners_schema_accepts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    seed = str(EXECUTION)
    pick = ["--config-root", str(CONFIG_DIR), "pick", "--seed", seed, "--execution", seed]
    assert pipeline_draw.main([*pick, "--commit", PRODUCER_SHA]) == 0
    tests = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    drawn = tests.draw(seed)
    written = (tmp_path / pipeline_draw.GIVEN_PAGES_REQUEST_FILE).read_bytes()
    assert json.loads(written) == {
        "execution": EXECUTION,
        "commit": PRODUCER_SHA,
        "shard_count": tests.shard_count(),
        "pages": [
            {"feed_id": page.source_id, "url": page.url, "title": page.title} for page in drawn
        ],
    }
    accepted = planner_verdict(written)
    assert accepted.returncode == 0, accepted.stderr.decode()
    # The check can fail: a page that names its feed the way the config does is refused.
    request = json.loads(written)
    request["pages"][0]["source_id"] = request["pages"][0].pop("feed_id")
    assert planner_verdict(json.dumps(request).encode()).returncode != 0
    # The workflow appends stdout to `$GITHUB_OUTPUT`, so a stray line would corrupt it.
    assert capsys.readouterr().out.splitlines() == [
        f"seed={seed}",
        "addresses=" + " ".join(page.url for page in drawn),
        "feeds=" + " ".join(page.source_id for page in drawn),
    ]


def test_a_runner_given_no_selected_articles_refuses_with_the_unserved_exit_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    settings = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    test_case = next(one for one in settings.test_cases if one.enabled)
    (tmp_path / pipeline_test_case.TEST_CASES_ROOT / test_case.id / "config").mkdir(parents=True)
    assert pipeline_test_case.run(settings, test_case.id, DAY, 0, 42) == pipeline_test_case.REFUSED
    assert pipeline_test_case.SELECTED_ARTICLES_FILE.as_posix() in capsys.readouterr().err
