"""Does a pipeline-test runner build the work command the dispatch asked for?"""

from __future__ import annotations

from pathlib import Path

import pytest
from support.paths import CONFIG_DIR
from support.selected_articles import DAY

from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from utilities import pipeline_test_case

pytestmark = pytest.mark.workflow

#: Any run, shard and config root do: the assertions read them back out of the command.
SHARD = 3
DISPATCH_COUNT = SHARD + 2
CASE = "production-settings"


def work_command(*, faithfulness: bool) -> list[str]:
    return pipeline_test_case.work_command(
        date=DAY,
        test_case_id=CASE,
        dispatch_count=DISPATCH_COUNT,
        shard=SHARD,
        faithfulness=faithfulness,
    )


def value_after(command: list[str], flag: str) -> str:
    return command[command.index(flag) + 1]


def test_the_scorer_is_skipped_unless_the_dispatch_asks_for_it() -> None:
    skipped = work_command(faithfulness=False)
    scored = work_command(faithfulness=True)

    assert value_after(skipped, "--faithfulness") == "false"
    assert value_after(scored, "--faithfulness") == "true"
    assert skipped[:-1] == scored[:-1]
    assert value_after(scored, "services/digest-worker/scripts/run-private-digest-shard.ts") == "trial"
    assert value_after(scored, "--shard") == str(SHARD)
    assert value_after(scored, "--date") == DAY
    assert value_after(scored, "--test-case") == CASE
    assert value_after(scored, "--dispatch-count") == str(DISPATCH_COUNT)


def test_a_runner_given_no_selected_articles_refuses_with_the_unserved_exit_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.chdir(tmp_path)
    settings = PipelineTestsConfig.read(CONFIG_DIR / "pipeline-tests.json")
    test_case = next(one for one in settings.test_cases if one.enabled)
    (tmp_path / pipeline_test_case.TEST_CASES_ROOT / test_case.id / "config").mkdir(parents=True)
    assert pipeline_test_case.run(settings, test_case.id, DAY, 0, 42) == pipeline_test_case.REFUSED
    assert pipeline_test_case.SELECTED_ARTICLES_FILE.as_posix() in capsys.readouterr().err

