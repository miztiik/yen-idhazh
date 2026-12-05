"""Bounded ledger reads for model-guardrails canary runs and settled verdicts."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

from idhazh import ledger
from idhazh.contracts.base import DateStamp
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow


def load_canary_runs(state_dir: Path, dates: Sequence[DateStamp]) -> list[CanaryRunRow]:
    if not dates:
        return []
    return ledger.load_days(
        state_dir,
        LedgerName.MODEL_GUARDRAILS_CANARY_RUNS,
        list(dates),
        model=CanaryRunRow,
    )


def load_canary_verdicts(state_dir: Path, dates: Sequence[DateStamp]) -> list[CanaryVerdictRow]:
    if not dates:
        return []
    return ledger.load_days(
        state_dir,
        LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS,
        list(dates),
        model=CanaryVerdictRow,
    )


def unjudged_runs_for_date(state_dir: Path, date: DateStamp) -> list[CanaryRunRow]:
    """Return all canary runs on `date` that do not yet have a settled verdict."""
    runs = load_canary_runs(state_dir, [date])
    if not runs:
        return []
    verdicts = load_canary_verdicts(state_dir, [date])
    judged = {(row.date, row.canary_run_id, row.canary_id) for row in verdicts}
    return [row for row in runs if (row.date, row.run_id, row.canary_id) not in judged]
