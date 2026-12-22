"""Does the TypeScript owner exit with the code the Python publisher exits with, say what it means, and log it at the same level?

Temporary. The `run-tasks` job still exits with `backend/utilities/gardener_publish.py`'s code. `services/gardener` holds
`exitCodeOf`, which replaces it, and nothing calls it until the job flips, so until then this file is what says the
replacement answers as the original does.

Every way a shard can end is crossed with a task that failed or not and a download over its budget or not. The Python
side takes each part's code from the Python itself: what the runner earns for its tasks (`failed or over budget`), what
the push loop earns for each landing word, and what the publisher earns for a stop, and combines them with the Python
`worst`. The TypeScript owner answers the same table through `exitCodeOf`, and the code, its meaning and the level the
last event is logged at must all be equal.

Delete this file, and the harness it runs, `services/gardener/test/print-shard-exit.ts`, with the Python publisher when
the job flips.
"""

from __future__ import annotations

import itertools
import logging
from typing import Final

import pytest

from idhazh.contracts.gardener_events import ShardStop
from idhazh.contracts.shard_landing import ShardLanding
from idhazh.gardener.outcome import (
    EXIT_INTEGRITY,
    EXIT_OK,
    EXIT_PUSH_REFUSED,
    EXIT_TASK_FAILED,
    MEANS,
    worst,
)
from utilities import gardener_publish

from ._typescript_harness import SERVICE, run_harness
from .test_run_summary import a_shard

pytestmark = [pytest.mark.contract, pytest.mark.slow]

HARNESS: Final = SERVICE / "test" / "print-shard-exit.ts"

#: What the push loop earns for each way a commit came to rest on main, or did not: only main's refusal is not success.
PUSH_CODES: Final = {
    ShardLanding.LANDED: EXIT_OK,
    ShardLanding.ALREADY_ON_MAIN: EXIT_OK,
    ShardLanding.STALE: EXIT_OK,
    ShardLanding.LOST: EXIT_OK,
    ShardLanding.REFUSED: EXIT_PUSH_REFUSED,
}

LEVELS: Final = {logging.ERROR: "error", logging.WARNING: "warning", logging.INFO: "info"}


def python_code(
    landing: ShardLanding | None, stop: ShardStop | None, *, failed: bool, over_budget: bool
) -> int:
    """The code the publisher exits with: the worst of what its tasks and what its landing or stop earned."""
    tasks = EXIT_TASK_FAILED if failed or over_budget else EXIT_OK
    if stop is ShardStop.CHECK_REFUSED:
        return worst(tasks, EXIT_INTEGRITY)
    if stop is ShardStop.CRASHED:
        return gardener_publish._CRASHED_EXIT
    if stop is ShardStop.LISTING_FAILED:
        return EXIT_TASK_FAILED
    assert landing is not None
    return worst(tasks, PUSH_CODES[landing])


ENDINGS: Final = [
    *((landing, None) for landing in ShardLanding),
    *((None, stop) for stop in ShardStop),
]
CASES: Final = [
    (landing, stop, failed, over_budget)
    for (landing, stop), failed, over_budget in itertools.product(
        ENDINGS, (False, True), (False, True)
    )
]


def test_both_exit_with_the_worst_code_each_part_earned() -> None:
    request = [
        {
            "landing": None if landing is None else landing.value,
            "stopped_because": None if stop is None else stop.value,
            "failed": failed,
            "over_budget": over_budget,
        }
        for landing, stop, failed, over_budget in CASES
    ]

    answers = run_harness(HARNESS, request)

    assert len(answers) == len(CASES) == 32
    for (landing, stop, failed, over_budget), answer in zip(CASES, answers, strict=True):
        code = python_code(landing, stop, failed=failed, over_budget=over_budget)
        published = a_shard(
            (),
            landing=landing,
            push_try=None if landing is None else 1,
            stopped_because=stop,
            stale_paths=["state/a.txt"] if landing is ShardLanding.STALE else [],
            exit_code=code,
            error="ValueError" if stop in (ShardStop.LISTING_FAILED, ShardStop.CRASHED) else None,
        )
        where = (landing, stop, failed, over_budget)
        assert answer["exit_code"] == code, where
        assert answer["means"] == MEANS[code], where
        assert answer["severity"] == LEVELS[gardener_publish._level_of(published)], where
