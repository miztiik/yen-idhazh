"""Which runners a pipeline-test dispatch starts, and what one of them runs.

`jobs` prints the matrix the plan job hands to GitHub: one entry for every
runner of every test case `config/pipeline-tests.json` switches on. `run` is
what one of those runners does once its model server is healthy: every shard
it holds, all at once against that one server, through the two production
commands a work job runs - `work`, then `record` - and then the run is filed
beside the test case's config for the upload to take.

Every test case works the same selected-articles file, so every test case
records the same item ids. The plan job wrote that file once, in the planner's
format, and every runner is handed it unchanged: a runner minting its own would
be a runner reading different articles. `work` and `record` take the articles
the file assigns to their shard, as a production worker does. Nothing here files
a plan, and no plan is read from a ledger.

**The exit code is the contract.** `2` means this program was asked for something
it cannot serve - a test case the config does not declare or does not switch
on, a runner that holds no shard, or a dispatch with no selected-articles file -
and any other non-zero code is the one the pipeline itself returned. A person
reading the run page can then tell a typo from a test case that really failed.

The faithfulness scorer is skipped unless `--faithfulness` is passed. It is a
second model download per runner, and this workflow checks that a model walks
the production path; it does not assess summary quality. The flag does not start
the scorer: the workflow runs this program inside the scorer's process, and
every shard inherits its binding through the environment.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Final

from idhazh.contracts.pipeline_tests import PipelineTestsConfig

#: What a call this program cannot serve exits with.
REFUSED = 2

#: The commit a local or direct invocation names when it is not told one.
#: Workflow runners always pass the checked-out commit.
UNNAMED_COMMIT: Final = "0" * 40

#: Where each test case's tree lives: the config root the config step writes,
#: and the run this program files beside it. The config writer and the report
#: import it from here, so the three programs cannot name two folders.
TEST_CASES_ROOT = Path("backend/var/test-cases")

#: The one selected-articles file every test case runs, written by the plan job's
#: page-planning script before any runner starts. The workflow names the same path
#: in that step and in the upload, because a workflow cannot import it.
SELECTED_ARTICLES_FILE = Path("backend/var/pipeline-tests/selected-articles.json")

#: Where a run writes, before the test case takes it.
RUN_ROOT = Path("backend/var/run")

#: The key the plan job publishes the matrix under.
JOBS_KEY = "jobs"


def jobs(settings: PipelineTestsConfig) -> str:
    """The `key=value` line the plan job appends to `$GITHUB_OUTPUT`.

    Compact JSON, because a step output is one line.
    """
    matrix = [
        {"test_case": test_case.id, "runner": runner} for test_case, runner in settings.runs()
    ]
    return f"{JOBS_KEY}={json.dumps(matrix, separators=(',', ':'))}"


def _stage(
    stage: str,
    *,
    date: str,
    execution: int,
    config_root: Path,
    shard: int,
    commit: str = UNNAMED_COMMIT,
) -> list[str]:
    """One production command, on the interpreter that started this program."""
    return [
        sys.executable,
        "-m",
        "idhazh",
        stage,
        "--date",
        date,
        "--execution",
        str(execution),
        "--config",
        config_root.as_posix(),
        "--commit",
        commit,
        "--shard",
        str(shard),
        "--selected-articles",
        SELECTED_ARTICLES_FILE.as_posix(),
    ]


def work_command(
    *,
    date: str,
    execution: int,
    config_root: Path,
    shard: int,
    commit: str = UNNAMED_COMMIT,
    faithfulness: bool = False,
) -> list[str]:
    """The `work` command for one shard: the production one, with the scorer skipped unless asked.

    The flag is the only difference, so a run that scores works the same shard,
    day, config and commit as one that does not.
    """
    command = _stage(
        "work", date=date, execution=execution, config_root=config_root, shard=shard, commit=commit
    )
    return command if faithfulness else [*command, "--no-faithfulness"]


def _refuse(message: str) -> int:
    print(message, file=sys.stderr)
    return REFUSED


def run(
    settings: PipelineTestsConfig,
    test_case_id: str,
    date: str,
    runner: int,
    execution: int,
    commit: str = UNNAMED_COMMIT,
    faithfulness: bool = False,
) -> int:
    """Work every shard this runner holds at once, record each, and file the run.

    A process per shard, because a shard is a process with its own memory in
    production too, and these share one server the way production's one shard
    does. `record` runs even when a shard failed: it keeps the rows of every item
    that did settle. A runner whose shard failed files no run, so the report
    names its articles as missing rather than reading half a run as a result.
    """
    test_case = next((one for one in settings.test_cases if one.id == test_case_id), None)
    if test_case is None:
        return _refuse(
            f"unknown test case {test_case_id} - config/pipeline-tests.json declares no such id"
        )
    if not test_case.enabled:
        return _refuse(f"test case {test_case.id} is switched off in config/pipeline-tests.json")
    test_case_root = TEST_CASES_ROOT / test_case.id
    config_root = test_case_root / "config"
    if not config_root.is_dir():
        return _refuse(
            f"test case {test_case.id} has no config - the config step writes "
            f"{config_root.as_posix()}"
        )
    held = settings.shards_on(test_case, runner)
    if not held:
        return _refuse(f"runner {runner} of test case {test_case.id} holds no shard")
    # `idhazh work` reads the file in its own process, so an absent one would
    # fail there about a path a reader of the log has to go and find. This names
    # what is missing.
    if not SELECTED_ARTICLES_FILE.is_file():
        return _refuse(
            "no selected articles to run - the plan job writes "
            f"{SELECTED_ARTICLES_FILE.as_posix()} before every test case"
        )

    run_root = RUN_ROOT / date
    shutil.rmtree(run_root, ignore_errors=True)
    shutil.rmtree(test_case_root / "run", ignore_errors=True)
    run_root.mkdir(parents=True)

    shards = settings.shard_count()
    started = time.monotonic()
    working = [
        subprocess.Popen(
            work_command(
                date=date,
                execution=execution,
                config_root=config_root,
                shard=shard,
                commit=commit,
                faithfulness=faithfulness,
            )
        )
        for shard in held
    ]
    failed = [code for code in (worker.wait() for worker in working) if code != 0]
    for shard in held:
        recorded = subprocess.run(
            _stage(
                "record",
                date=date,
                execution=execution,
                config_root=config_root,
                shard=shard,
                commit=commit,
            ),
            check=False,
        )
        if recorded.returncode != 0:
            print(f"::warning::shard {shard} of {test_case.id} recorded no rows", file=sys.stderr)
    print(
        f"test case {test_case.id} runner {runner} worked shards {list(held)} of {shards} "
        f"in {int(time.monotonic() - started)} seconds"
    )
    if failed:
        return failed[0]
    shutil.move(run_root, test_case_root / "run")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-root", type=Path, default=Path("config"))
    verbs = parser.add_subparsers(dest="verb", required=True)
    verbs.add_parser("jobs", help="Print the matrix of runners the enabled test cases need.")
    one = verbs.add_parser("run", help="Work the shards one runner of a test case holds.")
    one.add_argument("test_case", help="an id config/pipeline-tests.json switches on")
    one.add_argument("date", help="the day the selected articles were written for")
    one.add_argument("--runner", type=int, default=0, help="which of the test case's runners")
    one.add_argument(
        "--execution", type=int, required=True, help="the run this dispatch belongs to"
    )
    one.add_argument(
        "--commit",
        default=UNNAMED_COMMIT,
        help="the commit the runner checked out; workflow dispatches pass the real SHA",
    )
    one.add_argument(
        "--faithfulness",
        action="store_true",
        help="let work score summaries (the caller starts the scorer around this program)",
    )
    args = parser.parse_args(argv)

    settings = PipelineTestsConfig.from_json(
        (args.config_root / "pipeline-tests.json").read_text(encoding="utf-8")
    )
    if args.verb == "jobs":
        print(jobs(settings))
        return 0
    return run(
        settings,
        args.test_case,
        args.date,
        args.runner,
        args.execution,
        commit=args.commit,
        faithfulness=args.faithfulness,
    )


if __name__ == "__main__":
    raise SystemExit(main())