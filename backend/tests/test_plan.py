"""Verify shard assignment and run accounting on a saved plan."""

from __future__ import annotations

from pathlib import Path

import pytest
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR

from idhazh import config
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.run_manifest import RunRecord, RunStatus
from idhazh.contracts.run_plan import RunPlan
from idhazh.fan_out import shard_count
from idhazh.stages.common import shard_of
from utilities import pipeline_draw

pytestmark = pytest.mark.contract


def built_plan() -> RunPlan:
    return RunPlan.from_json((CONTRACT_FIXTURES_DIR / "run-plan" / "one-day.json").read_text(
        encoding="utf-8"
    ))


def test_a_named_draw_records_the_real_source_without_assigning_a_section(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(tmp_path)
    tests = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    candidate = tests.candidates[0]
    args = [
        "--config-root", str(CONFIG_DIR), "plan", "--execution", "42",
        "--addresses", candidate.url, "--feeds",
    ]
    assert pipeline_draw.main([*args, candidate.source_id]) == 0
    recorded = RunPlan.from_json((tmp_path / pipeline_draw.PLAN_FILE).read_text(encoding="utf-8"))
    [item] = recorded.items
    assert recorded.fixed_input and recorded.selected_input is None
    assert item.item_id.startswith("article-") and item.vertical is None
    assert item.source_id == candidate.source_id
    with pytest.raises(ValueError, match="named article and its active catalog feed"):
        pipeline_draw.main([*args, "unbound-feed"])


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
