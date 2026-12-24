"""Does the pipeline-test client publish only its checked completed files?"""

import dataclasses
import json
from pathlib import Path
from typing import NamedTuple

import pytest
from retention._trees import health_row
from support.git_origin import an_origin, git, quiet_git, write
from support.ledger import writer_identity
from support.paths import CONFIG_DIR

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.item_health import ItemStage
from idhazh.contracts.ledger_name import LedgerName
from idhazh.telemetry.traces import committed_trace_path
from utilities import (
    pipeline_test_ledgers,
    pipeline_test_publish,
)
from utilities.native_publication import PublicationResult, Status
from utilities.publication_git import Repository
from utilities.publication_request import IntegrityError

DATE = "2026-10-09"
EXECUTION = "123"
LATER_EXECUTION = "456"
RETRY = {
    "deadline_seconds": {"default": 300},
    "base_step_seconds": 0.001,
    "ceiling_seconds": 0.001,
    "ceiling_after": 1,
}
SEED = {"seed": "seed\n", "config/push-retry.json": json.dumps(RETRY) + "\n"}


class RunnerOutput(NamedTuple):
    """The repository paths one dispatch's runner wrote: a ledger file and a trace."""

    raw: str
    trace: str


def write_runner_output(checkout: Path, case: str, execution: str) -> RunnerOutput:
    sha = git(checkout, "rev-parse", "HEAD").strip()
    with ledger.use_registry(ledger.overlay_registry(("pipeline-tests", case))):
        [filed] = ledger.persist(
            checkout / "state",
            [health_row(day=DATE, run=int(execution), number=1, stage=ItemStage.PUBLISH)],
            ledger=LedgerName.ITEM_HEALTH,
            covers=DATE,
            identity=writer_identity(f"{DATE}-{execution}", job=ServerJob.WORK).model_copy(
                update={"git_sha": sha}
            ),
        )
        trace = committed_trace_path(
            checkout / "state",
            run_id=f"{DATE}-{execution}",
            attempt=1,
            job=ServerJob.WORK,
            shard=0,
        )
        write(trace, "{}\n")
    return RunnerOutput(
        filed.relative_to(checkout).as_posix(), trace.relative_to(checkout).as_posix()
    )


def clone_checkout(tmp_path: Path, origin: Path, name: str) -> Path:
    checkout = tmp_path / name
    git(tmp_path, "clone", "--quiet", str(origin), str(checkout))
    return checkout


def start_commit_job(
    tmp_path: Path, origin: Path, runner: Path, case: str, name: str
) -> tuple[Path, Path, str]:
    """A fresh checkout of main holding what the runner's gather uploads, and its commit."""
    collector = clone_checkout(tmp_path, origin, name)
    tree = collector / "backend/var/trial-ledgers"
    pipeline_test_ledgers.gather(runner / "state", tree, roots=[case], days=(DATE,))
    return collector, tree, git(collector, "rev-parse", "HEAD").strip()


def land_artifact(
    collector: Path, tree: Path, *, execution: str, code_sha: str
) -> PublicationResult:
    return pipeline_test_publish.land(
        collector,
        tree,
        execution=execution,
        attempt=1,
        code_sha=code_sha,
        config_root=CONFIG_DIR,
    )


def land_first_dispatch(
    tmp_path: Path, origin: Path, runner: Path, case: str
) -> tuple[RunnerOutput, str]:
    """The day's first dispatch writes and lands; return what it wrote and main's tip after it."""
    wrote = write_runner_output(runner, case, EXECUTION)
    collector, tree, sha = start_commit_job(tmp_path, origin, runner, case, "first-commit-job")
    landed = land_artifact(collector, tree, execution=EXECUTION, code_sha=sha)
    assert landed.status is Status.LANDED, dataclasses.asdict(landed)
    return wrote, git(origin, "rev-parse", "main").strip()


def assert_published_bytes(origin: Path, runner: Path, wrote: RunnerOutput) -> None:
    remote = Repository(origin, git_dir=origin)
    for path in wrote:
        entry = remote.entry("main", path)
        assert entry is not None
        assert remote.blob(entry.oid) == (runner / path).read_bytes()


@pytest.mark.parametrize("wrong_execution", [False, True])
def test_pipeline_collector_checks_executed_raw_identity_and_declared_case(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    wrong_execution: bool,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, producer = an_origin(tmp_path, SEED)
    case = pipeline_test_ledgers._roots(CONFIG_DIR)[0]
    wrote = write_runner_output(producer, case, EXECUTION)
    collector, tree, source = start_commit_job(tmp_path, origin, producer, case, "collector")
    if wrong_execution:
        with pytest.raises(IntegrityError, match="another invocation"):
            land_artifact(collector, tree, execution="other", code_sha=source)
        assert git(origin, "rev-parse", "main").strip() == source
        return
    result = land_artifact(collector, tree, execution=EXECUTION, code_sha=source)
    assert result.status is Status.LANDED, dataclasses.asdict(result)
    assert_published_bytes(origin, producer, wrote)


def test_pipeline_collector_lands_only_its_own_files_when_the_artifact_carries_an_earlier_dispatch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, first = an_origin(tmp_path, SEED)
    case = pipeline_test_ledgers._roots(CONFIG_DIR)[0]
    _, landed = land_first_dispatch(tmp_path, origin, first, case)
    second = clone_checkout(tmp_path, origin, "second-runner")
    wrote = write_runner_output(second, case, LATER_EXECUTION)
    collector, tree, sha = start_commit_job(tmp_path, origin, second, case, "second-commit-job")
    result = land_artifact(collector, tree, execution=LATER_EXECUTION, code_sha=sha)
    assert result.status is Status.LANDED, dataclasses.asdict(result)
    assert set(git(origin, "diff", "--name-only", landed, "main").split()) == set(wrote)
    assert_published_bytes(origin, second, wrote)


def test_pipeline_collector_lands_nothing_when_the_artifact_holds_only_earlier_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, first = an_origin(tmp_path, SEED)
    case = pipeline_test_ledgers._roots(CONFIG_DIR)[0]
    _, landed = land_first_dispatch(tmp_path, origin, first, case)
    second = clone_checkout(tmp_path, origin, "second-runner")
    collector, tree, sha = start_commit_job(tmp_path, origin, second, case, "second-commit-job")
    result = land_artifact(collector, tree, execution=LATER_EXECUTION, code_sha=sha)
    assert result.exit_code == 0, dataclasses.asdict(result)
    assert git(origin, "rev-parse", "main").strip() == landed


@pytest.mark.parametrize(
    ("as_owner", "refusal"),
    [
        (False, "trace belongs to another executed invocation"),
        (True, "immutable artifact identity already has different bytes"),
    ],
)
def test_pipeline_collector_refuses_a_committed_trace_offered_with_different_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, as_owner: bool, refusal: str
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, first = an_origin(tmp_path, SEED)
    case = pipeline_test_ledgers._roots(CONFIG_DIR)[0]
    first_sha = git(first, "rev-parse", "HEAD").strip()
    wrote, landed = land_first_dispatch(tmp_path, origin, first, case)
    second = clone_checkout(tmp_path, origin, "second-runner")
    trace = second / wrote.trace
    write(trace, trace.read_text(encoding="utf-8") + "{}\n")
    collector, tree, sha = start_commit_job(tmp_path, origin, second, case, "second-commit-job")
    execution, code_sha = (EXECUTION, first_sha) if as_owner else (LATER_EXECUTION, sha)
    with pytest.raises(IntegrityError, match=refusal):
        land_artifact(collector, tree, execution=execution, code_sha=code_sha)
    assert git(origin, "rev-parse", "main").strip() == landed


def test_pipeline_collector_refuses_a_conflict_on_newer_main(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, runner = an_origin(tmp_path, SEED)
    case = pipeline_test_ledgers._roots(CONFIG_DIR)[0]
    wrote = write_runner_output(runner, case, EXECUTION)
    collector, tree, source = start_commit_job(tmp_path, origin, runner, case, "collector")
    write(runner / wrote.trace, '{"from": "another collector"}\n')
    git(runner, "add", "--", wrote.trace)
    git(runner, "commit", "--quiet", "-m", "a competing trial trace")
    git(runner, "push", "--quiet", "origin", "HEAD:refs/heads/main")
    moved = git(origin, "rev-parse", "main").strip()

    result = land_artifact(collector, tree, execution=EXECUTION, code_sha=source)

    assert result.status is Status.INTEGRITY_REFUSED, dataclasses.asdict(result)
    assert result.refusal_paths == (wrote.trace,)
    assert result.push_count == 0
    assert git(origin, "rev-parse", "main").strip() == moved
    assert result.observed_tip == moved
    assert result.candidate is None and result.base is None
