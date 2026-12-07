"""Does local settlement normalize only the events for its actual shard?"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import pytest

from idhazh import cli, config, event_lines
from idhazh.contracts.base import Model
from idhazh.contracts.council_events import (
    CouncilExit,
    CouncilProgram,
    Diagnostic,
    ProgramFinished,
    UnitFinished,
)
from idhazh.contracts.council_invocation import Cell, Selection
from idhazh.contracts.council_run_record import EvaluationStep, ShardOutcome
from idhazh.council import event_log, outcome, registry, run_summary, session, work_files

from ._config import configuration
from ._tenants import a_venue, forget
from .test_events import HOSTILE
from .test_selected_runs import INDEPENDENT_SOURCE

DATE = "2026-10-10"
RUN = "2026-10-11-123"
CELL = Cell(tenant="one-judge", date=DATE, shard=0, shards=1, runs_model=False)


def authorize(tmp_path: Path, repo: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    package = "report_file_plugins"
    a_venue(tmp_path, package=package, slugs={"one-judge": (1, ())}, source=INDEPENDENT_SOURCE)
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.setattr(registry, "TENANT_PACKAGE", package)
    forget(package)
    root = configuration(repo, ("one-judge",))
    selected = Selection.model_validate(
        {
            "run_id": RUN,
            "attempt": 1,
            "git_sha": "a" * 40,
            "mode": "manual",
            "anchor_date": DATE,
            "window": (DATE,),
            "judges": ({"tenant": "one-judge", "status": "active", "dates": (DATE,), "shards": 1},),
        }
    )
    monkeypatch.setattr(session, "COUNCIL_ROOT", repo / "backend" / "var" / "council")
    monkeypatch.setenv("COUNCIL_SELECTION", selected.to_json())
    session.prepare(config.load_council(root), run_id=RUN, selection=selected)
    return root


def unit(outcome: ShardOutcome | str = ShardOutcome.COMPLETED) -> UnitFinished:
    return UnitFinished.model_validate(
        {
            "date": CELL.date,
            "run_id": RUN,
            "judge_id": CELL.tenant,
            "evaluation_step": EvaluationStep.EVALUATE_WORK_PART,
            "work_part_index": CELL.shard,
            "work_part_count": CELL.shards,
            "outcome": outcome,
        }
    )


def write_events(path: Path, *events: Model) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.Logger("summary-fixture")
    handler = event_log.EventFile(path, encoding="utf-8")
    handler.setFormatter(event_log.OneJsonLine())
    logger.addHandler(handler)
    try:
        for event in events:
            event_lines.emit(event, logger=logger, force=True)
    finally:
        logger.removeHandler(handler)
        handler.close()


@pytest.mark.parametrize("code", list(CouncilExit))
def test_partial_reports_keep_the_explicit_exit_without_claiming_success(
    code: CouncilExit,
    tmp_path: Path,
) -> None:
    path = CELL.event_path(tmp_path)
    write_events(path, ProgramFinished(program=CouncilProgram.SHARD, code=code))
    (event,) = run_summary.read_events(path)
    assert isinstance(event, ProgramFinished) and event.sentence == code.sentence
    normalized = run_summary.reported(CELL, tmp_path, RUN).normalized()
    assert normalized.report_state == ("refused" if code is CouncilExit.REFUSED else "missing")
    assert normalized.code is code and normalized.outcome is None


@pytest.mark.parametrize(
    "change",
    [
        {"event": HOSTILE},
        {"message": HOSTILE},
        {"at": HOSTILE},
        {"level": HOSTILE},
        {"label": HOSTILE},
        {"sentence": HOSTILE},
    ],
)
def test_unknown_and_hostile_event_data_is_rejected(
    change: dict[str, object],
    tmp_path: Path,
) -> None:
    path = tmp_path / "hostile.jsonl"
    write_events(path, Diagnostic(kind="exception"))
    line = json.loads(path.read_text("utf-8"))
    line.update(change)
    path.write_text(json.dumps(line) + "\n", encoding="utf-8", newline="\n")
    with pytest.raises(ValueError):
        run_summary.read_events(path)


def test_hidden_progress_still_rides_the_bundle(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    root = tmp_path / "events"
    path = CELL.event_path(root)
    monkeypatch.setenv("COUNCIL_EVENT_FILE", str(path))
    event_log.install("ERROR")
    try:
        with caplog.at_level(logging.ERROR, logger=event_log.logger.name):
            event_log.emit(unit())
            assert outcome.finish(CouncilProgram.SHARD, 0) == 0
    finally:
        monkeypatch.delenv("COUNCIL_EVENT_FILE")
        event_log.install()
    assert "unit-finished" not in caplog.text
    assert [type(event) for event in run_summary.read_events(path)] == [UnitFinished, ProgramFinished]
    report = run_summary.reported(CELL, root, RUN).normalized()
    assert report.report_state == "reported" and report.outcome is ShardOutcome.COMPLETED


def test_bundle_writer_is_isolated_from_registered_logger_handlers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    path = tmp_path / "events.jsonl"
    monkeypatch.setenv("COUNCIL_EVENT_FILE", str(path))
    registered = logging.getLogger("idhazh.council.event_log.transport")
    previous = registered.propagate
    registered.propagate = True
    registered.addHandler(caplog.handler)
    try:
        event_log.install()
        with caplog.at_level(logging.INFO), event_log.capture() as captured:
            event_log.emit(unit(outcome="failed"), level=logging.ERROR)
        assert len(caplog.records) == 1
        assert len(captured) == 1
        assert len(run_summary.read_events(path)) == 1
    finally:
        registered.removeHandler(caplog.handler)
        registered.propagate = previous
        monkeypatch.delenv("COUNCIL_EVENT_FILE")
        event_log.install()


def test_event_transport_write_failure_is_not_silently_ignored(tmp_path: Path) -> None:
    logger = logging.Logger("closed-transport")
    handler = event_log.EventFile(tmp_path / "closed.jsonl", encoding="utf-8")
    handler.setFormatter(event_log.OneJsonLine())
    logger.addHandler(handler)
    assert handler.stream is not None
    handler.stream.close()
    try:
        with pytest.raises(ValueError):
            event_lines.emit(unit(), logger=logger, force=True)
    finally:
        logger.removeHandler(handler)
        with pytest.raises(ValueError):
            handler.close()


@pytest.mark.parametrize("layout", ["flat", "named"])
def test_actual_verification_and_execution_share_one_report(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    layout: str,
) -> None:
    repo = tmp_path / "repo"
    planner = repo / "backend" / "var" / "council"
    monkeypatch.setenv(
        "COUNCIL_EVENT_FILE",
        str(planner / "outgoing" / "planner" / "events" / "planner.jsonl"),
    )
    event_log.install()
    target = authorize(tmp_path, repo, monkeypatch)
    selected = Selection.model_validate_json(os.environ["COUNCIL_SELECTION"])
    assert work_files.read_preparation(planner, selected, CELL.tenant, DATE) is not None
    worker = tmp_path / "worker"
    download = worker / "incoming"
    if layout == "named":
        download /= f"council-selection-{DATE}"
    download.parent.mkdir(parents=True)
    monkeypatch.setattr(session, "COUNCIL_ROOT", worker)
    root = worker / "outgoing" / f"shard-{CELL.tenant}-{DATE}-0" / "events"
    monkeypatch.setenv("COUNCIL_EVENT_FILE", str(CELL.event_path(root)))
    event_log.install()
    (planner / "outgoing" / "planner").rename(download)
    args = [
        "council-shard",
        "--config",
        str(target),
        "--tenant",
        CELL.tenant,
        "--date",
        DATE,
        "--run-id",
        RUN,
        "--commit",
        selected.git_sha,
        "--shard",
        "0",
        "--shards",
        "1",
    ]
    assert cli.main([*args, "--verify-only"]) == 0
    assert cli.main(args) == 0
    exits = [
        event.program
        for event in run_summary.read_events(CELL.event_path(root))
        if isinstance(event, ProgramFinished)
    ]
    assert exits == [CouncilProgram.VERIFY_WORK, CouncilProgram.SHARD]
    result = run_summary.reported(CELL, root, RUN).normalized()
    assert result.report_state == "reported" and result.code is CouncilExit.OK


@pytest.mark.parametrize("code", list(CouncilExit))
def test_verification_never_substitutes_for_the_actual_shard_exit(
    tmp_path: Path,
    code: CouncilExit,
) -> None:
    write_events(CELL.event_path(tmp_path), ProgramFinished(program=CouncilProgram.VERIFY_WORK, code=code))
    result = run_summary.reported(CELL, tmp_path, RUN)
    assert not result.invalid and result.unit is None and result.program is None
    normalized = result.normalized()
    assert normalized.report_state == ("refused" if code is CouncilExit.REFUSED else "missing")
    assert normalized.code is code


@pytest.mark.parametrize(
    "programs",
    [
        (CouncilProgram.VERIFY_WORK, CouncilProgram.VERIFY_WORK),
        (CouncilProgram.SHARD, CouncilProgram.SHARD),
        (CouncilProgram.PREPARE,),
    ],
)
def test_duplicate_or_unrelated_program_exits_are_invalid(
    tmp_path: Path,
    programs: tuple[CouncilProgram, ...],
) -> None:
    write_events(
        CELL.event_path(tmp_path),
        *(ProgramFinished(program=program, code=CouncilExit.OK) for program in programs),
    )
    assert run_summary.reported(CELL, tmp_path, RUN).normalized().report_state == "invalid"


@pytest.mark.parametrize("code", [CouncilExit.FAILED, CouncilExit.REFUSED])
def test_work_after_rejected_verification_cannot_report_success(
    tmp_path: Path,
    code: CouncilExit,
) -> None:
    write_events(
        CELL.event_path(tmp_path),
        ProgramFinished(program=CouncilProgram.VERIFY_WORK, code=code),
        unit(),
        ProgramFinished(program=CouncilProgram.SHARD, code=CouncilExit.OK),
    )
    assert run_summary.reported(CELL, tmp_path, RUN).normalized().report_state == "invalid"


@pytest.mark.parametrize("defect", ["wrong-run", "duplicate", "contradictory", "truncated"])
def test_corrupt_or_mismatched_reports_are_rejected(defect: str, tmp_path: Path) -> None:
    reported = unit(outcome="failed" if defect == "contradictory" else "completed")
    if defect == "wrong-run":
        reported = reported.model_copy(update={"run_id": "2026-10-11-999"})
    events: list[Model] = [reported]
    if defect == "duplicate":
        events.append(reported)
    events.append(ProgramFinished(program=CouncilProgram.SHARD, code=CouncilExit.OK))
    path = CELL.event_path(tmp_path)
    write_events(path, *events)
    if defect == "truncated":
        with path.open("a", encoding="utf-8", newline="\n") as output:
            output.write('{"event":')
    result = run_summary.reported(CELL, tmp_path, RUN)
    assert result.invalid and result.unit is None and result.program is None
