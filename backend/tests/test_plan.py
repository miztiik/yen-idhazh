"""Shard assignment and run accounting on a saved plan, and the file a pipeline-test draw writes."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest
from pipeline._builders import captured_article_fetch
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, REPO_ROOT
from support.selected_articles import BODY, DAY, PRODUCER_SHA

from idhazh import config, discover
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.run_manifest import RunRecord, RunStatus
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.derive_item_ids import derive_item_ids
from idhazh.fan_out import shard_count
from idhazh.fetch import FetchResult
from idhazh.read_selected_articles import read_selected_input
from idhazh.stages.common import shard_of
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


def built_plan() -> RunPlan:
    return RunPlan.from_json((CONTRACT_FIXTURES_DIR / "run-plan" / "one-day.json").read_text(
        encoding="utf-8"
    ))


def draw_args(candidate_url: str, feed: str) -> list[str]:
    return [
        "--config-root", str(CONFIG_DIR), "plan", "--execution", "42",
        "--addresses", candidate_url, "--feeds", feed,
    ]


def test_a_named_draw_writes_the_planners_file_with_the_real_source_and_no_section(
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
    assert item.item_id.startswith("article-") and item.vertical is None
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


def test_a_single_shard_takes_the_whole_plan() -> None:
    built = built_plan()
    assert shard_of(built, shard=0, shards=1) == list(built.items)


@pytest.mark.parametrize("shards", [2, 3, 4, 8])
def test_every_item_lands_in_exactly_one_shard(shards: int) -> None:
    """A lost item is a missing summary; a duplicated one is two runs of the model."""
    built = built_plan()
    landed = [
        item.item_id
        for shard in range(shards)
        for item in shard_of(built, shard=shard, shards=shards)
    ]
    assert sorted(landed) == sorted(item.item_id for item in built.items)


def test_shards_are_round_robin_so_the_long_articles_spread() -> None:
    """Contiguous blocks would hand one worker a whole vertical, and its timeout."""
    built = built_plan()
    assert len(built.items) >= 3, "the real fixture plan must distinguish blocks from strides"
    assert shard_of(built, shard=0, shards=2) == list(built.items[0::2])
    assert shard_of(built, shard=1, shards=2) == list(built.items[1::2])


def test_a_shard_beyond_the_item_count_is_empty_rather_than_an_error() -> None:
    """Four workers on a two-item day is normal, and two of them must exit cleanly."""
    built = built_plan()
    assert shard_of(built, shard=len(built.items) + 1, shards=len(built.items) + 2) == []


def run_config(**overrides: int) -> RunConfig:
    return config.load().app.run.model_copy(update=overrides)


@pytest.mark.parametrize(
    ("items", "expected"),
    [(0, 1), (1, 1), (5, 1), (6, 2), (10, 2), (11, 3), (15, 3), (16, 4), (149, 4)],
)
def test_the_shard_count_honours_the_configured_shard_size(items: int, expected: int) -> None:
    """`run.shard_size` read as configuration and behaved as decoration.

    Five URLs is what one worker is sized to carry, so a day that needs fewer
    workers must get fewer: every extra job restores the weights again, and that
    restore is the largest fixed cost in the pipeline.
    """
    run = run_config(shard_size=5, max_parallel=4)
    assert shard_count(items, run=run) == expected


def test_the_shard_count_never_exceeds_max_parallel() -> None:
    """The matrix cannot run a job the strategy will not start."""
    run = run_config(shard_size=5, max_parallel=4)
    assert shard_count(10_000, run=run) == run.max_parallel
    assert shard_count(10_000, run=run_config(shard_size=1, max_parallel=2)) == 2


def test_the_shard_count_is_at_least_one_so_an_empty_day_still_runs() -> None:
    """An empty matrix skips every worker, and the run publishes nothing without saying why."""
    assert shard_count(0, run=run_config(shard_size=5, max_parallel=4)) == 1


def test_the_worst_case_day_still_fits_the_configured_fan_out() -> None:
    """The ceiling is what sizes a worker's worst shard, so the two are read together."""
    run = config.load().app.run
    shards = shard_count(run.safety_ceiling_per_run, run=run)
    assert shards == run.max_parallel == 8
    worst_shard = -(-run.safety_ceiling_per_run // shards)
    assert worst_shard == 10, "a worker's worst shard at the 80-item ceiling across eight workers"


def test_the_manifest_records_the_count_it_was_handed_and_never_a_derived_one() -> None:
    """The denominator is carried, not recomputed. That is the whole point of it.

    The plan step records an operator's choice or derives the count from its
    final items. The manifest carries that value unchanged; recounting it from
    anything the run produced would erase a difference the check needs to find
    (`CLAUDE.md` Guardrail #10).

    Null is also a designed state: a plan without a count says nothing rather
    than claiming a run of one shard.
    """
    run = run_config(shard_size=5, max_parallel=4)
    built = built_plan()

    handed = shard_count(len(built.items), run=run)
    recorded = RunRecord(
        run_id=f"{built.date}-1",
        n=1,
        started_at=f"{built.date}T06:00:00Z",
        completed_at=f"{built.date}T06:30:00Z",
        status=RunStatus.COMPLETED,
        commit_sha="0" * 40,
        runner="test-cpu",
        shards=handed,
        items_planned=len(built.items),
        items_succeeded=len(built.items),
        items_failed=0,
        site_bytes=1,
        site_files=1,
    )

    assert recorded.shards == handed
    assert recorded.model_copy(update={"shards": None}).shards is None

    older = recorded.model_dump(mode="json")
    del older["shards"]
    assert RunRecord.model_validate(older).shards is None, (
        "a manifest written before the cell has to read, not fail the build"
    )
