"""Which shard report can local Council settlement trust from the saved events?"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from idhazh import event_lines
from idhazh.contracts.base import Model
from idhazh.contracts.council_events import (
    CouncilExit,
    CouncilProgram,
    Diagnostic,
    JudgeDeclared,
    NightPlanned,
    NightPublished,
    ProgramFinished,
    RowsCollected,
    RunIdentified,
    UnitFinished,
)
from idhazh.contracts.council_invocation import Cell, ShardReport, ShardReportState
from idhazh.contracts.council_run_record import EvaluationStep, ShardOutcome

_EVENTS = {
    event_lines.name_of(kind): kind
    for kind in (
        Diagnostic,
        JudgeDeclared,
        NightPlanned,
        NightPublished,
        ProgramFinished,
        RowsCollected,
        RunIdentified,
        UnitFinished,
    )
}
_STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


def read_events(path: Path) -> tuple[Model, ...]:
    """Read only one invocation file, refusing unknown fields and unsafe text."""
    if not path.exists():
        return ()
    events: list[Model] = []
    with path.open(encoding="utf-8") as source:
        for line in source:
            data = json.loads(line)
            if not isinstance(data, dict):
                raise ValueError("event must be an object")
            name = data.pop("event", None)
            kind = _EVENTS.get(name) if isinstance(name, str) else None
            stamp = data.pop("at", None)
            level = data.pop("level", None)
            if (
                kind is None
                or not isinstance(stamp, str)
                or _STAMP.fullmatch(stamp) is None
                or level not in ("debug", "info", "warning", "error", "critical")
            ):
                raise ValueError("invalid event envelope")
            datetime.fromisoformat(stamp)
            has_exit_fields = "label" in data or "sentence" in data
            label, sentence = data.pop("label", None), data.pop("sentence", None)
            event = kind.model_validate_json(json.dumps(data), strict=True)
            if isinstance(event, ProgramFinished):
                if label != event.label or sentence != event.sentence:
                    raise ValueError("invalid exit label or sentence")
            elif has_exit_fields:
                raise ValueError("unexpected exit fields")
            events.append(event)
    return tuple(events)


@dataclass
class ReportedCell:
    cell: Cell
    unit: UnitFinished | None = None
    program: ProgramFinished | None = None
    verification: ProgramFinished | None = None
    invalid: bool = False

    def normalized(self) -> ShardReport:
        exit_report = self.program if self.program is not None else self.verification
        state: ShardReportState = (
            "invalid"
            if self.invalid
            else "refused"
            if exit_report is not None and exit_report.code is CouncilExit.REFUSED
            else "missing"
            if self.unit is None or self.program is None
            else "reported"
        )
        return ShardReport(
            shard=self.cell.shard,
            shards=self.cell.shards,
            report_state=state,
            outcome=self.unit.outcome if state == "reported" and self.unit is not None else None,
            code=exit_report.code if exit_report is not None else None,
        )


def reported(cell: Cell, root: Path, run_id: str) -> ReportedCell:
    result = ReportedCell(cell)
    try:
        for event in read_events(cell.event_path(root)):
            if isinstance(event, UnitFinished):
                if (
                    result.unit is not None
                    or event.run_id != run_id
                    or event.judge_id != cell.tenant
                    or event.date != cell.date
                    or event.evaluation_step is not EvaluationStep.EVALUATE_WORK_PART
                    or event.work_part_index != cell.shard
                    or event.work_part_count != cell.shards
                ):
                    raise ValueError("unit does not match its planned cell")
                result.unit = event
            elif isinstance(event, ProgramFinished):
                if event.program is CouncilProgram.VERIFY_WORK:
                    if result.verification is not None:
                        raise ValueError("duplicate verification result")
                    result.verification = event
                elif event.program is CouncilProgram.SHARD and result.program is None:
                    result.program = event
                else:
                    raise ValueError("unexpected program result")
            elif not isinstance(event, Diagnostic):
                raise ValueError("unexpected judging event")
        if (
            result.verification is not None
            and result.verification.code is not CouncilExit.OK
            and (result.unit is not None or result.program is not None)
        ):
            raise ValueError("work followed rejected verification")
        if (
            result.unit is not None
            and result.program is not None
            and result.program.code is CouncilExit.OK
            and result.unit.outcome in ("failed", ShardOutcome.STOPPED_ON_DEADLINE)
        ):
            raise ValueError("failed unit cannot report a successful exit")
    except (ValueError, OSError):
        result.invalid = True
        result.unit = None
        result.program = None
        result.verification = None
    return result
