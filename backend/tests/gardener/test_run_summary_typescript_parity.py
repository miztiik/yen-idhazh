"""Does the TypeScript summary renderer print the page the Python summary prints, for every ending of a shard and every row a task can have?

Temporary. The `run-tasks` job still writes its job summary with `idhazh.gardener.run_summary`. `services/gardener` holds
`renderShardSummary`, which replaces it, and nothing calls it until the job flips, so until then this file is what says
the replacement writes the page the original does.

Every case is a shard's last event and the finished event of each task that ran, built through the Python models. The
Python summary renders them, and the TypeScript harness reads the same JSON the models dump, turns each task into the
counts its reply carries, and renders it. The two pages must be equal, byte for byte. The cases cover each landing word
and each stop word, each way a task can end and every fault and recovery note, a compaction's every period list, a
collection's nouns, the sizes on both sides of each unit and of an exact tie, and the downloads against their budget.
Where Python rounded half to even (`1.25` reads `1.2`) the TypeScript must too.

Delete this file, and the harness it runs, `services/gardener/test/print-shard-summary.ts`, with the Python summary
when the job flips.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Final

import pytest

from idhazh.contracts.collection_prune import Recovery, StopReason
from idhazh.contracts.gardener_events import ShardPublished, ShardStop, TaskFinished, TaskOutcome
from idhazh.contracts.gardener_fault import GardenerFault, RecoveryNote
from idhazh.contracts.knobs.gardener import PrunableCollection
from idhazh.contracts.shard_landing import ShardLanding
from idhazh.gardener import report, run_summary
from idhazh.gardener.outcome import EXIT_INTEGRITY, EXIT_OK, EXIT_PUSH_REFUSED, EXIT_TASK_FAILED

from ._typescript_harness import SERVICE, run_harness
from .test_run_summary import AGED, RECORD, a_shard, a_task, failing, passing, periods

pytestmark = [pytest.mark.contract, pytest.mark.slow]

HARNESS: Final = SERVICE / "test" / "print-shard-summary.ts"
MB: Final = 1024 * 1024
#: The most stale paths the TypeScript event names. It counts the rest.
MOST_NAMED: Final = 20

Case = tuple[str, ShardPublished, Sequence[TaskFinished]]


def told(task: str, outcome: TaskOutcome, **changed: Any) -> TaskFinished:
    """A task's ending whose `next` is the sentence the Python report gives it, as every real one carries."""
    fault = changed.get("fault")
    return a_task(task, outcome, next=report.next_step(outcome, fault), **changed)


def stopped(**changed: Any) -> ShardPublished:
    """A shard that came to rest nowhere: no landing and no try, refused by a check unless `changed` says another stop."""
    said: dict[str, Any] = {
        "landing": None,
        "push_try": None,
        "stopped_because": ShardStop.CHECK_REFUSED,
        "exit_code": EXIT_INTEGRITY,
    }
    return a_shard((), **{**said, **changed})


def the_endings() -> list[Case]:
    two = ["state/compact/x/index/daily.json", "state/compact/x/index/monthly.json"]
    old = (told("old-days", TaskOutcome.DONE, taken=[AGED], bytes_freed=6),)
    thrown = {
        "stopped_because": ShardStop.LISTING_FAILED,
        "error": "ValueError",
        "exit_code": EXIT_TASK_FAILED,
    }
    return [
        ("landed", a_shard(()), ()),
        ("landed on a later try", a_shard((), push_try=4), ()),
        ("already on main", a_shard((), landing=ShardLanding.ALREADY_ON_MAIN, push_try=2), ()),
        ("stale, one path", a_shard((), landing=ShardLanding.STALE, stale_paths=two[:1]), ()),
        ("stale, two paths", a_shard((), landing=ShardLanding.STALE, stale_paths=two), ()),
        (
            "stale, many paths",
            a_shard(
                (),
                landing=ShardLanding.STALE,
                stale_paths=[f"state/old/{n:02}.txt" for n in range(30)],
            ),
            (),
        ),
        ("lost", a_shard((), landing=ShardLanding.LOST, push_try=6), ()),
        (
            "refused",
            a_shard((), landing=ShardLanding.REFUSED, push_try=6, exit_code=EXIT_PUSH_REFUSED),
            (),
        ),
        ("a check refused it, record written", stopped(), ()),
        ("a check refused it after a task", stopped(record=None), old),
        ("a check refused it before any task", stopped(record=None, downloaded_bytes=None), ()),
        (
            "a listing that failed",
            stopped(
                record=None,
                downloaded_bytes=None,
                **{**thrown, "where": "idhazh.gardener.period_inputs:134"},
            ),
            (),
        ),
        (
            "a listing that failed, no place",
            stopped(record=None, downloaded_bytes=None, **thrown),
            (),
        ),
        (
            "a crash",
            stopped(
                record=None,
                downloaded_bytes=None,
                **{**thrown, "stopped_because": ShardStop.CRASHED, "error": "RuntimeError"},
            ),
            (),
        ),
        (
            "a crash with a place",
            stopped(
                record=None,
                downloaded_bytes=None,
                **{
                    **thrown,
                    "stopped_because": ShardStop.CRASHED,
                    "error": "RuntimeError",
                    "where": "idhazh.gardener.runner:302",
                },
            ),
            (),
        ),
    ]


def the_pictures() -> list[Case]:
    manual = [
        told(
            "compact-gardener",
            TaskOutcome.FAILED,
            stopped_because=StopReason.FAILED,
            fault=GardenerFault.MANUAL_ACTION,
            error="ManualActionError",
            where="idhazh.gardener.tasks._absent_indexes:111",
        )
    ]
    return [
        ("a passing shard", a_shard(passing()), passing()),
        (
            "a failing shard",
            a_shard(failing(), exit_code=EXIT_TASK_FAILED, downloaded_bytes=0),
            failing(),
        ),
        (
            "a manual action",
            a_shard(manual, exit_code=EXIT_TASK_FAILED, downloaded_bytes=0),
            manual,
        ),
        (
            "a defect beside a manual action",
            a_shard([*failing(), *manual], exit_code=EXIT_TASK_FAILED),
            [*failing(), *manual],
        ),
    ]


def the_rows() -> list[Case]:
    cases: list[Case] = []
    for outcome in TaskOutcome:
        cases.append((f"a {outcome} task", a_shard((told("t", outcome),)), (told("t", outcome),)))
        taken = told(
            "t",
            outcome,
            taken=[AGED, "state/a.txt"],
            written=["state/b.txt"],
            bytes_freed=2048,
            dry_run=outcome is TaskOutcome.DRY_RUN,
        )
        cases.append((f"a {outcome} task that did work", a_shard((taken,)), (taken,)))
    for fault in GardenerFault:
        stopped_task = told(
            "t",
            TaskOutcome.FAILED,
            stopped_because=StopReason.FAILED,
            fault=fault,
            error="KeyError",
            where="idhazh.gardener.runner:302",
            resume_from="2026-09-20",
        )
        cases.append(
            (
                f"a task a {fault} fault stopped",
                a_shard((stopped_task,), exit_code=EXIT_TASK_FAILED),
                (stopped_task,),
            )
        )
    deferred = told(
        "t",
        TaskOutcome.DEFERRED,
        stopped_because=StopReason.DEFERRED,
        fault=GardenerFault.API_UNAVAILABLE,
        resume_from="a_b.c-d",
        error="ConnectionError",
    )
    cases.append(
        ("a deferred task with an underscore in its member", a_shard((deferred,)), (deferred,))
    )
    for name, collection in (
        ("runs", PrunableCollection.WORKFLOW_RUNS),
        ("artifacts", PrunableCollection.WORKFLOW_ARTIFACTS),
    ):
        task = told(
            "t", TaskOutcome.DONE, collection=collection, taken=["1", "2", "3"], bytes_freed=5_000
        )
        cases.append((f"a collection of {name}", a_shard((task,)), (task,)))
    one = told("t", TaskOutcome.DONE, collection=PrunableCollection.WORKFLOW_RUNS, taken=["1"])
    cases.append(("a collection with one member", a_shard((one,)), (one,)))
    return cases


def the_sizes() -> list[Case]:
    sizes = [
        1,
        2,
        1023,
        1024,
        1025,
        1280,
        1536,
        1792,
        5 * 1024 + 256,
        MB - 1,
        MB,
        MB + 1,
        MB + MB // 4,
        MB + 3 * MB // 4,
        10_000_000,
        5_000_000_000,
    ]
    cases: list[Case] = []
    for size in sizes:
        for dry in (False, True):
            task = told(
                "t",
                TaskOutcome.DRY_RUN if dry else TaskOutcome.DONE,
                taken=["state/a.txt"],
                bytes_freed=size,
                dry_run=dry,
            )
            cases.append((f"{size} bytes freed, dry run {dry}", a_shard((task,)), (task,)))
    return cases


def the_downloads() -> list[Case]:
    within = [None, 0, 1, 524_288, MB + MB // 4, 13_002_342, 128 * MB - 1, 128 * MB]
    over = [
        128 * MB + 1,
        128 * MB + MB // 4,
        141_557_760,
        129 * MB + 3 * MB // 4,
        1024 * MB + 5,
        10 * 1024 * MB,
    ]
    return [
        *((f"downloaded {size}", a_shard((), downloaded_bytes=size), ()) for size in within),
        *(
            (
                f"downloaded {size}, over",
                a_shard((), downloaded_bytes=size, over_budget=True, exit_code=EXIT_TASK_FAILED),
                (),
            )
            for size in over
        ),
    ]


def the_compactions() -> list[Case]:
    lists = {
        "days_packed": ["2026-09-20"],
        "days_retaken": ["2026-09-21", "2026-09-22"],
        "months_closed": ["2026-08"],
        "years_packed": ["2025"],
        "years_expired": ["2020", "2021"],
        "months_dropped": ["2026-01", "2026-02"],
        "raw_days_dropped": ["2026-03-01"],
        "empty_periods": ["2026-09-25", "2026-09"],
        "lost_days": ["2026-09-23"],
        "set_aside_paths": ["state/raw/x/2026/09/a.parquet"],
    }
    cases: list[Case] = []
    for each, listed in lists.items():
        for dry in (False, True):
            outcome = TaskOutcome.DRY_RUN if dry else TaskOutcome.DONE
            task = told("compact", outcome, periods=periods(**{each: listed}), dry_run=dry)
            cases.append(
                (f"a compaction that did {each}, dry run {dry}", a_shard((task,)), (task,))
            )
    everything = told("compact", TaskOutcome.DONE, periods=periods(**lists))
    cases.append(("a compaction that did everything", a_shard((everything,)), (everything,)))
    both = told("compact", TaskOutcome.DRY_RUN, dry_run=True, periods=periods(**lists))
    cases.append(("a dry compaction that did everything", a_shard((both,)), (both,)))
    return cases


def the_recoveries() -> list[Case]:
    cases: list[Case] = []
    every_note = [
        Recovery(note=note, subject=f"2026-09-{index + 10}")
        for index, note in enumerate(RecoveryNote)
    ]
    twice = [
        Recovery(note=note, subject=f"2026-08-{index + 10}")
        for index, note in enumerate(RecoveryNote)
    ]
    task = told(
        "compact",
        TaskOutcome.DONE,
        periods=periods(days_packed=["2026-09-10"]),
        recovered=[*every_note, *twice, every_note[0]],
    )
    cases.append(("every recovery note, some of them repeated", a_shard((task,)), (task,)))
    cases.append(("two tasks that handled the same note", a_shard((task, task)), (task, task)))
    return cases


def all_cases() -> list[Case]:
    return [
        *the_pictures(),
        *the_endings(),
        *the_rows(),
        *the_sizes(),
        *the_downloads(),
        *the_compactions(),
        *the_recoveries(),
    ]


def for_typescript(shard: ShardPublished) -> dict[str, Any]:
    """The JSON the models dump, as the TypeScript event holds it: the first twenty stale paths, and how many there were.

    The one difference between the two events, declared on purpose: Python listed every path main changed.
    """
    said: dict[str, Any] = shard.model_dump(mode="json")
    if len(shard.stale_paths) > MOST_NAMED:
        said |= {
            "stale_paths": said["stale_paths"][:MOST_NAMED],
            "stale_count": len(shard.stale_paths),
        }
    return said


def test_both_render_every_shard_alike() -> None:
    cases = all_cases()
    assert len(cases) > 100
    assert len({name for name, _, _ in cases}) == len(cases)
    request = [
        {
            "shard": for_typescript(shard),
            "finished": [each.model_dump(mode="json") for each in finished],
        }
        for _, shard, finished in cases
    ]

    pages: list[str] = run_harness(HARNESS, request)

    assert len(pages) == len(cases)
    differing = [
        name
        for (name, shard, finished), page in zip(cases, pages, strict=True)
        if page != run_summary.markdown(shard, finished)
    ]
    assert differing == []


def test_a_ceiling_and_a_pass_that_freed_nothing_read_alike() -> None:
    """The kinds of ending the table above covers by word, named once more by what the page says of each."""
    ceiling = told(
        "t", TaskOutcome.CEILING, stopped_because=StopReason.CEILING, taken=[AGED], bytes_freed=6
    )
    shard = a_shard((ceiling,), exit_code=EXIT_OK)

    (page,) = run_harness(
        HARNESS,
        [{"shard": shard.model_dump(mode="json"), "finished": [ceiling.model_dump(mode="json")]}],
    )

    assert page == run_summary.markdown(shard, (ceiling,))
    assert "| `t` | ceiling | deleted 1 file, freed 6 bytes |" in page
    assert f"`{RECORD}`" in page
