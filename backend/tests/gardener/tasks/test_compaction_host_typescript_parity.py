"""Do the TypeScript steps pack host fingerprints, and refuse to lose one, as Python does?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

A host file the pass cannot verify is never set aside: the pass stops at its period and
nothing moves. Each case is planted, woken on both sides and compared as the day parity test
compares.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Final

import pytest

from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_name import LedgerName

from ._host_trees import (
    a_capture_filed_under_another_day,
    a_late_capture_beside_a_kept_reading,
    a_late_capture_over_a_kept_reading,
    a_raw_file_nobody_can_read,
    a_retired_clock_cell,
    a_retired_clock_cell_changed_after_writing,
    an_unknown_column_in_a_day_file,
    an_unknown_column_in_a_month_file,
    an_unknown_column_in_a_raw_file,
    hardware_days_for_a_year,
    mixed_days_for_a_year,
)
from .test_compaction_day_typescript_parity import (
    EXHAUSTED,
    Case,
    Planted,
    assert_same_wake,
    wake_every_case,
)
from .test_host_compaction import DAY

pytestmark = [pytest.mark.contract, pytest.mark.slow]

HOST: Final = LedgerName.HOST_FINGERPRINT
#: Enough periods for each planting wake to reach the day before its own.
CAUGHT_UP: Final = {"max_periods_per_run": 200}
YEARLY: Final = {**CAUGHT_UP, "yearly_keep_months": 36, "yearly_prune_enable": True}
NOVEMBER: Final = (Period.MONTHLY, "2026-11")
YEAR: Final = (Period.YEARLY, "2026")

CASES: Final[dict[str, Case]] = {
    "a raw host file nobody can read": Case(
        HOST, a_raw_file_nobody_can_read, (StopReason.FAILED, DAY), (), today=date(2026, 11, 30)
    ),
    "hardware-only host days pack into a year": Case(
        HOST, hardware_days_for_a_year, EXHAUSTED, (), YEARLY, today=date(2027, 4, 10), coarser=(YEAR,)
    ),
    "kept and archived host readings pack into a year": Case(
        HOST, mixed_days_for_a_year, EXHAUSTED, (), YEARLY, today=date(2027, 4, 10), coarser=(YEAR,)
    ),
    "an unknown column in a raw host file": Case(
        HOST, an_unknown_column_in_a_raw_file, (StopReason.FAILED, DAY), (), today=date(2026, 11, 28)
    ),
    "an unknown column in a packed host day": Case(
        HOST, an_unknown_column_in_a_day_file, (StopReason.DEFERRED, "2026-11"), (), CAUGHT_UP,
        today=date(2027, 1, 20),
    ),
    # Python checks every month file's footer before it reads a row, so it counts none as looked at.
    "an unknown column in a packed host month": Case(
        HOST, an_unknown_column_in_a_month_file, (StopReason.FAILED, "2026"), (), YEARLY,
        today=date(2027, 4, 10), seen_ahead=1,
    ),
    "a late capture that would supersede a kept reading": Case(
        HOST, a_late_capture_over_a_kept_reading, (StopReason.FAILED, "2026-11"), (),
        today=date(2026, 12, 20),
    ),
    "a late capture of another task": Case(
        HOST, a_late_capture_beside_a_kept_reading, EXHAUSTED, (), today=date(2026, 12, 20),
        coarser=(NOVEMBER,),
    ),
    "a retired clock cell": Case(HOST, a_retired_clock_cell, EXHAUSTED, (DAY,), today=date(2026, 11, 28)),
    "a retired clock cell changed after writing": Case(
        HOST, a_retired_clock_cell_changed_after_writing, (StopReason.FAILED, DAY), (),
        today=date(2026, 11, 28),
    ),
    "a capture filed under another day": Case(
        HOST, a_capture_filed_under_another_day, (StopReason.FAILED, DAY), (), today=date(2026, 11, 28)
    ),
}


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    return wake_every_case(CASES, tmp_path_factory.mktemp("compaction-host-parity"))


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_steps_keep_host_evidence_as_python_does(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    assert_same_wake(CASES[name], wakes[0][name], wakes[1][name], caplog)
