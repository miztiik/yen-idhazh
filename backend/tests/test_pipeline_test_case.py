"""Does a pipeline-test runner build the work command the dispatch asked for?"""

from __future__ import annotations

from pathlib import Path

import pytest
from support.selected_articles import DAY, PRODUCER_SHA

from utilities import pipeline_test_case

pytestmark = pytest.mark.workflow

#: Any run, shard and config root do: the assertions read them back out of the command.
EXECUTION = 4101
SHARD = 3
CONFIG_ROOT = Path("backend/var/test-cases/production-settings/config")


def work_command(*, faithfulness: bool) -> list[str]:
    return pipeline_test_case.work_command(
        date=DAY,
        execution=EXECUTION,
        config_root=CONFIG_ROOT,
        shard=SHARD,
        commit=PRODUCER_SHA,
        faithfulness=faithfulness,
    )


def value_after(command: list[str], flag: str) -> str:
    return command[command.index(flag) + 1]


def test_the_scorer_is_skipped_unless_the_dispatch_asks_for_it() -> None:
    skipped = work_command(faithfulness=False)
    scored = work_command(faithfulness=True)

    assert skipped.count("--no-faithfulness") == 1
    assert "--no-faithfulness" not in scored
    # The flag is the only difference, so both name the same shard, day, config root and commit.
    assert [word for word in skipped if word != "--no-faithfulness"] == scored
    assert value_after(scored, "idhazh") == "work"
    assert value_after(scored, "--shard") == str(SHARD)
    assert value_after(scored, "--date") == DAY
    assert value_after(scored, "--config") == CONFIG_ROOT.as_posix()
    assert value_after(scored, "--commit") == PRODUCER_SHA
