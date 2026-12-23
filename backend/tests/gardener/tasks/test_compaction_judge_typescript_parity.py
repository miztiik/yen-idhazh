"""Do the TypeScript steps pack the similarity-judge ledgers, and refuse their files, as Python does?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

Each judge ledger is admitted row by row against the date, run and attempt its file stored,
so a row refused makes its file unreadable and the pass sets it aside. Each case is planted,
woken on both sides and compared as the day parity test compares.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Final

import pytest

from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_name import LedgerName

from ._judge_trees import (
    DAYS,
    MONTH_WAKES,
    PAIRS,
    THRESHOLDS,
    YEAR_WAKES,
    a_cell_changed_after_writing,
    a_chat_verdict_with_a_first_token,
    a_date_cell_of_another_day,
    a_draw_of_another_attempt,
    a_late_judgement_into_a_closed_month,
    judged_days,
    retired_threshold_cells,
    unreadable_judge_feedback,
)
from .test_compaction_day_typescript_parity import (
    EXHAUSTED,
    Case,
    Planted,
    assert_same_wake,
    wake_every_case,
)

pytestmark = [pytest.mark.contract, pytest.mark.slow]

#: Enough periods for each planting wake to reach the day before its own.
CAUGHT_UP: Final = {"max_periods_per_run": 200}
YEARLY: Final = {**CAUGHT_UP, "yearly_keep_months": 36, "yearly_prune_enable": True}
DECEMBER: Final = (Period.MONTHLY, "2026-12")
GOOD_DAY: Final = (DAYS[1],)


def _lifecycle(which: LedgerName, noun: str) -> dict[str, Case]:
    return {
        f"{noun} of two layouts and reruns pack by day": Case(
            which, judged_days(which), EXHAUSTED, DAYS, CAUGHT_UP, today=date(2027, 2, 3)
        ),
        f"{noun} close their month": Case(
            which, judged_days(which, wakes=MONTH_WAKES[:1]), EXHAUSTED, (), CAUGHT_UP,
            today=date(2027, 2, 20), coarser=(DECEMBER,),
        ),
        f"a late file reopens a month of {noun}": Case(
            which, a_late_judgement_into_a_closed_month(which), EXHAUSTED, (),
            today=date(2027, 1, 10), coarser=(DECEMBER,),
        ),
        f"{noun} pack their year": Case(
            which, judged_days(which, wakes=YEAR_WAKES), EXHAUSTED, (), YEARLY, today=date(2027, 4, 10),
            coarser=((Period.YEARLY, "2026"),),
        ),
    }


def _damaged(which: LedgerName, noun: str) -> dict[str, Case]:
    return {
        f"a {noun} cell changed after writing": Case(
            which, a_cell_changed_after_writing(which), EXHAUSTED, GOOD_DAY, CAUGHT_UP, today=date(2027, 1, 2)
        ),
        f"a {noun} date cell of another day": Case(
            which, a_date_cell_of_another_day(which), EXHAUSTED, GOOD_DAY, CAUGHT_UP, today=date(2027, 1, 2)
        ),
    }


CASES: Final[dict[str, Case]] = {
    **_lifecycle(PAIRS, "pair verdicts"),
    **_lifecycle(THRESHOLDS, "threshold rows"),
    **_damaged(PAIRS, "pair verdict"),
    **_damaged(THRESHOLDS, "threshold"),
    "a chat verdict carrying a first token": Case(
        PAIRS, a_chat_verdict_with_a_first_token, EXHAUSTED, GOOD_DAY, CAUGHT_UP, today=date(2027, 1, 2)
    ),
    "a threshold draw of another attempt": Case(
        THRESHOLDS, a_draw_of_another_attempt, EXHAUSTED, GOOD_DAY, CAUGHT_UP, today=date(2027, 1, 2)
    ),
    "invalid stored judge feedback": Case(
        THRESHOLDS, unreadable_judge_feedback, EXHAUSTED, DAYS[:1], today=date(2026, 12, 23)
    ),
    "retired threshold cells": Case(
        THRESHOLDS, retired_threshold_cells, EXHAUSTED, DAYS[:1], today=date(2026, 12, 23)
    ),
}


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    return wake_every_case(CASES, tmp_path_factory.mktemp("compaction-judge-parity"))


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_steps_pack_judge_rows_as_python_does(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    assert_same_wake(CASES[name], wakes[0][name], wakes[1][name], caplog)
