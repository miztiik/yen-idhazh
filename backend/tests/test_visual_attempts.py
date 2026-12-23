"""Read and settle recorded visual attempts without inventing unknown evidence."""

from pathlib import Path

import pytest
from pydantic import ValidationError
from support.ledger import writer_identity

from idhazh import completed_writes, ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.visual import PlanDecision, VisualType
from idhazh.contracts.visual_decision import NoneReason, VisualDecision, VisualKind, VisualState
from idhazh.contracts.visual_telemetry import ValidatorCheck, VisualAttemptRow
from idhazh.elements import ExtractionHealth
from idhazh.ledger import staging
from idhazh.telemetry import visual_attempts

pytestmark = [pytest.mark.visual, pytest.mark.contract]

DATE = "2026-08-21"
RUN = f"{DATE}-1"
LEDGER = LedgerName.VISUAL_DESIGN_ATTEMPTS


def refused_decision(at: str) -> VisualDecision:
    return VisualDecision(
        version=VisualDecision.schema_version(),
        kind=VisualKind.NONE,
        item_id="energy-01",
        url_key="a" * 64,
        model_id="fixture-model",
        decided_at=at,
        drafted_chart=True,
        planned_type=VisualType.BAR,
        none_reason=NoneReason.VALIDATION_FAILED,
        rejection_reason=ValidatorCheck.ELEMENT_EXISTS,
        downgrade_depth=0,
        deepest_downgrade_depth=1,
        gate_floor_applied=True,
    )


def stored(tmp_path: Path, decision: VisualDecision, *, attempt: int = 1) -> VisualAttemptRow:
    paths = visual_attempts.record(
        tmp_path, decision, date=DATE,
        identity=writer_identity(RUN, attempt=attempt, job=ServerJob.WORK),
        extraction=ExtractionHealth(True, 12, None),
    )
    assert len(paths) == 1
    assert paths[0].suffix == ".parquet"
    assert paths[0].relative_to(tmp_path).as_posix().startswith(
        "raw/visual-design-attempts/2026/08/21/"
    )
    return ledger.load(paths, model=VisualAttemptRow)[0]


def test_distinct_actual_attempts_survive_reader_settlement_and_lossless_packing(
    tmp_path: Path,
) -> None:
    first = refused_decision(f"{DATE}T12:00:00Z")
    second = refused_decision(f"{DATE}T12:00:01Z")
    expected = [stored(tmp_path, first), stored(tmp_path, second, attempt=2)]
    rows = ledger.load_days(tmp_path, LEDGER, [DATE], model=VisualAttemptRow)
    assert {row.visual_id for row in rows} == {row.visual_id for row in expected}
    for row in rows:
        assert row.planned_type is VisualType.BAR and row.rendered_type is None
        assert row.rejection_reason is ValidatorCheck.ELEMENT_EXISTS
        assert row.downgrade_depth == 1 and row.gate_floor_applied is True
    raw = ledger.list_raw_files(tmp_path, LEDGER, days=[DATE])
    held = ledger.load_stored([file.path for file in raw], model=VisualAttemptRow)
    compact = ledger.persist_period(
        tmp_path, held, ledger=LEDGER, covers=DATE, period=Period.DAILY,
        built_from=len(raw), model=VisualAttemptRow, identity=writer_identity(RUN),
    )
    assert ledger.load([compact], model=VisualAttemptRow) == rows
    assert {row.visual_id for row in ledger.load_days(
        tmp_path, LEDGER, [DATE], model=VisualAttemptRow,
    )} == {row.visual_id for row in expected}


def test_completed_attempt_is_collected_even_when_later_work_fails(tmp_path: Path) -> None:
    with completed_writes.collect() as writes:
        with pytest.raises(RuntimeError, match="later item"):
            expected = stored(tmp_path, refused_decision(f"{DATE}T12:00:00Z"))
            raise RuntimeError("later item failed")
    assert writes
    assert ledger.load_days(tmp_path, LEDGER, [DATE], model=VisualAttemptRow) == [expected]
    assert staging.staged_path(LEDGER) == "state/raw/visual-design-attempts"
    assert staging.REGISTRY[LEDGER].job_labels == frozenset({"work"})


def test_old_attempts_remain_readable_without_invented_outcome_evidence() -> None:
    old = VisualAttemptRow(
        version="2026-10-27T11:32", date=DATE, run_id=RUN, item_id="energy-01",
        decision=PlanDecision.NONE, none_reason=NoneReason.MODEL_DECLINED,
        state=VisualState.ABSENT,
    )
    read = VisualAttemptRow.from_csv_row(old.csv_row())
    assert read == old
    assert read.planned_type is read.rendered_type is None
    assert read.gate_floor_applied is None
    with pytest.raises(ValidationError):
        VisualAttemptRow.model_validate(old.model_dump() | {"planned_type": "bar"})
