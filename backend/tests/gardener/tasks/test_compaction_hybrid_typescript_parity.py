"""Do the TypeScript steps settle hybrid council and story-cluster rows as Python does?

Temporary: it runs both implementations of the compaction, so it is deleted with the
Python task when the TypeScript one takes it over.

A council night's rows come from several judges, steps and runners, and a story-cluster day
keeps every revision; a story-cluster file is also refused when its writer does not vouch for
it. Each case is planted, woken on both sides and compared as the day parity test compares.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Final

import pytest

from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_name import LedgerName

from ._council_trees import NIGHTS, a_month_of_nights, a_year_of_nights, contested_nights
from ._story_cluster_trees import (
    a_cluster_file_its_writer_does_not_vouch_for,
    a_late_cluster_revision,
    cluster_files_no_reader_takes,
    conflicting_cluster_observations,
    eleven_cluster_revisions,
)
from .test_compaction_day_typescript_parity import (
    EXHAUSTED,
    Case,
    Planted,
    assert_same_wake,
    wake_every_case,
)

pytestmark = [pytest.mark.contract, pytest.mark.slow]

COUNCIL: Final = LedgerName.COUNCIL_RUN_RECORDS
STORY: Final = LedgerName.STORY_CLUSTERS
#: Enough periods for each planting wake to reach the day before its own.
CAUGHT_UP: Final = {"max_periods_per_run": 200}
YEARLY: Final = {**CAUGHT_UP, "yearly_keep_months": 36, "yearly_prune_enable": True}

CASES: Final[dict[str, Case]] = {
    "contested council nights": Case(COUNCIL, contested_nights, EXHAUSTED, NIGHTS),
    "a council month closes": Case(
        COUNCIL, a_month_of_nights, EXHAUSTED, (), CAUGHT_UP, today=date(2026, 11, 15),
        coarser=((Period.MONTHLY, "2026-09"),),
    ),
    "a council year packs": Case(
        COUNCIL, a_year_of_nights, EXHAUSTED, (), YEARLY, today=date(2027, 4, 10),
        coarser=((Period.YEARLY, "2026"),),
    ),
    "a late cluster revision into a packed day": Case(
        STORY, a_late_cluster_revision, EXHAUSTED, ("2026-12-08",), today=date(2026, 12, 11)
    ),
    "eleven cluster revisions in one day": Case(
        STORY, eleven_cluster_revisions, EXHAUSTED, ("2026-12-07",), today=date(2026, 12, 9)
    ),
    "conflicting cluster observations": Case(
        STORY, conflicting_cluster_observations, (StopReason.FAILED, "2026-12-08"),
        ("2026-12-07",), today=date(2026, 12, 10),
    ),
    "a cluster file its writer does not vouch for": Case(
        STORY, a_cluster_file_its_writer_does_not_vouch_for, EXHAUSTED, ("2026-12-07",),
        today=date(2026, 12, 9),
    ),
    "cluster files no reader takes": Case(
        STORY, cluster_files_no_reader_takes, EXHAUSTED, ("2026-12-07",), today=date(2026, 12, 12)
    ),
}


@pytest.fixture(scope="module")
def wakes(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Planted], dict[str, Any]]:
    return wake_every_case(CASES, tmp_path_factory.mktemp("compaction-hybrid-parity"))


@pytest.mark.parametrize("name", CASES)
def test_the_typescript_steps_settle_hybrid_rows_as_python_does(
    name: str, wakes: tuple[dict[str, Planted], dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    assert_same_wake(CASES[name], wakes[0][name], wakes[1][name], caplog)
