"""Does a pipeline-test draw write a selected-articles file the workers and the planner accept?"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest
from pipeline._builders import captured_article_fetch
from support.paths import CONFIG_DIR, REPO_ROOT
from support.selected_articles import BODY, DAY, PRODUCER_SHA

from idhazh import discover
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.run_plan import PlannedItem
from idhazh.derive_item_ids import derive_item_ids
from idhazh.fetch import FetchResult
from idhazh.read_selected_articles import read_selected_input
from utilities import pipeline_draw, pipeline_test_case

pytestmark = pytest.mark.contract

#: The run the drawn file is built for in these tests.
EXECUTION = 4101

#: Bun parses the file with the planner's own schema, so the verdict is the
#: TypeScript owner's rather than a second Python opinion of it.
_PARSE_WITH_THE_PLANNERS_SCHEMA = """
import { DigestSelectedArticlesArtifactSchema } from './packages/common-contracts/src/index.ts';
DigestSelectedArticlesArtifactSchema.parse(await Bun.stdin.json());
"""


def draw_args(candidate_url: str, feed: str) -> list[str]:
    return [
        "--config-root", str(CONFIG_DIR), "plan", "--execution", "42",
        "--addresses", candidate_url, "--feeds", feed,
    ]


def test_a_named_draw_writes_the_planners_file_with_the_real_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    tests = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    candidate = tests.candidates[0]
    args = draw_args(candidate.url, candidate.source_id)
    assert pipeline_draw.main(args, fetcher=captured_article_fetch) == 0
    selected = read_selected_input(tmp_path / pipeline_test_case.SELECTED_ARTICLES_FILE)
    [item] = selected.plan.items
    [article] = selected.articles.articles
    assert item.item_id.startswith("article-")
    assert item.source_id == candidate.source_id
    assert item.title == candidate.title
    assert selected.plan.run_id == f"{selected.plan.date}-42"
    assert article.worker_assignment == 0
    assert "Northwind Atomics" in article.article_text
    # The workflow appends stdout to `$GITHUB_OUTPUT`, so a stray line would corrupt it.
    assert capsys.readouterr().out.splitlines() == [
        f"date={selected.plan.date}", f"item_ids={item.item_id}"
    ]
    with pytest.raises(ValueError, match="named article and its active catalog feed"):
        pipeline_draw.main(draw_args(candidate.url, "unbound-feed"), fetcher=captured_article_fetch)


def test_a_drawn_page_that_cannot_be_read_fails_the_draw_and_names_it_without_the_page(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    candidate = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json").candidates[0]

    def withdrawn(_url: str) -> FetchResult:
        return FetchResult(FetchOutcome.PERMANENT, status=410, detail="TEXT-THE-HOST-WROTE")

    assert pipeline_draw.main(draw_args(candidate.url, candidate.source_id), fetcher=withdrawn) == 1
    refusal = capsys.readouterr().err
    assert discover.canonicalise(candidate.url) in refusal and "fetch_failed" in refusal
    assert "TEXT-THE-HOST-WROTE" not in refusal
    assert not (tmp_path / pipeline_test_case.SELECTED_ARTICLES_FILE).exists()


@pytest.fixture(scope="module")
def drawn_file() -> dict[str, Any]:
    """Three read pages over two shards, built the way a draw builds its file."""
    urls = [f"https://news.example/story-{number}" for number in range(3)]
    keys = [derive_url_key(url) for url in urls]
    ids = derive_item_ids(keys, maximum=len(urls), timeout=60)
    pages = [
        pipeline_draw.ReadPage(
            item=PlannedItem(
                item_id=item_id, url_key=key, canonical_url=url, source_id="example-feed",
                tier=2, title=f"Story {number}", rank_score=0.0,
            ),
            fetched_at=f"{DAY}T05:06:07Z",
            text=f"Page {number}. {BODY}",
        )
        for number, (url, key, item_id) in enumerate(zip(urls, keys, ids, strict=True))
    ]
    return pipeline_draw.build_selected_articles_file(
        pages, execution=EXECUTION, evaluated_at=f"{DAY}T05:00:00Z", producer_sha=PRODUCER_SHA,
        config_sha256="b" * 64, shard_count=2,
    )


def test_a_worker_takes_the_drawn_articles_assigned_to_its_shard_round_robin(
    tmp_path: Path, drawn_file: dict[str, Any],
) -> None:
    path = tmp_path / "selected-articles.json"
    path.write_text(json.dumps(drawn_file), encoding="utf-8")
    selected = read_selected_input(path)
    ids = [article["item_id"] for article in drawn_file["articles"]]
    assert selected.plan.run_id == f"{DAY}-{EXECUTION}"
    assert [item.item_id for item in selected.plan.items] == ids
    assert [article.item_id for article in selected.shard(0)] == [ids[0], ids[2]]
    assert [article.item_id for article in selected.shard(1)] == [ids[1]]
    assert selected.shard(1)[0].article_text == f"Page 1. {BODY}"


def planner_verdict(file: dict[str, Any]) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["bun", "--no-install", "--no-env-file", "-e", _PARSE_WITH_THE_PLANNERS_SCHEMA],
        cwd=REPO_ROOT, check=False, capture_output=True, timeout=60,
        input=json.dumps(file).encode(),
    )


def test_the_drawn_file_satisfies_the_planners_own_schema(drawn_file: dict[str, Any]) -> None:
    accepted = planner_verdict(drawn_file)
    assert accepted.returncode == 0, accepted.stderr.decode()
    # The check can fail: an id that is well formed but not derived from its address is refused.
    stale = {**drawn_file, "articles": [{**drawn_file["articles"][0], "item_id": "article-00"}]}
    assert planner_verdict(stale).returncode != 0


def test_a_runner_given_no_selected_articles_refuses_with_the_unserved_exit_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    settings = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    test_case = next(one for one in settings.test_cases if one.enabled)
    (tmp_path / pipeline_test_case.TEST_CASES_ROOT / test_case.id / "config").mkdir(parents=True)
    assert pipeline_test_case.run(settings, test_case.id, DAY, 0, 42) == pipeline_test_case.REFUSED
    assert pipeline_test_case.SELECTED_ARTICLES_FILE.as_posix() in capsys.readouterr().err
