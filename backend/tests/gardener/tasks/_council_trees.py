"""Which trees do the council-run-record parity cases plant?

Temporary: both implementations of the compaction wake these trees, so this file is deleted with
the Python task. Each plant writes through the Python ledger door, wakes the Python compaction
first where a case needs periods packed, and returns the files it left for the wake compared.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Any

from support.ledger import writer_identity

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_name import LedgerName

from .test_compaction_day_typescript_parity import Wake

COUNCIL = LedgerName.COUNCIL_RUN_RECORDS
NIGHTS = ("2026-09-16", "2026-09-17", "2026-09-18")


def _record(
    day: str, *, judge: str = "similarity", step: str = "select_judge_work",
    part: int | None = None, parts: int = 2, outcome: str = "completed", **cells: Any,
) -> CouncilRunRecord:
    held = {
        "date": day, "run_id": f"{day}-1", "judge_id": judge, "evaluation_step": step,
        "work_part_index": part, "work_part_count": parts, "outcome": outcome,
        "started_at": f"{day}T01:00:00Z", "seconds_spent": 12.5,
    }
    return CouncilRunRecord.model_validate(held | cells)


def _filed(
    root: Path, *rows: CouncilRunRecord, producer: str = "tools.council-caller", attempt: int = 1,
) -> Path:
    (written,) = ledger.persist(
        root / ledger.STATE_DIRNAME, list(rows), ledger=COUNCIL, covers=rows[0].date,
        identity=writer_identity(
            rows[0].run_id, attempt=attempt, job=ServerJob.SAVE_COUNCIL_RESULTS, producer=producer,
        ),
    )
    return written


def contested_nights(root: Path, wake: Wake) -> list[Path]:
    """Two writers file one step, a second attempt files one part of two, and rows are old."""
    first, second, third = NIGHTS
    combine = "combine_judge_results"
    return [
        _filed(root, _record(first), _record(first, judge="other-judge", outcome="nothing_to_do")),
        _filed(root, _record(first, seconds_spent=99.0), producer="tools.other-caller"),
        _filed(root, *(_record(second, step="evaluate_work_part", part=part) for part in (0, 1))),
        _filed(
            root, _record(second, step="evaluate_work_part", part=0, seconds_spent=40.0), attempt=2
        ),
        _filed(
            root,
            _record(third, version="2026-10-04"),
            _record(third, step="evaluate_work_part", part=0, version="2026-11-05", model_calls=3),
            _record(
                third, step=combine, outcome="failed", fault="raised",
                refused_ledger="pair-verdicts",
            ),
            _record(third, judge="idle-judge", parts=0, outcome="nothing_to_do"),
        ),
    ]


def a_month_of_nights(root: Path, wake: Wake) -> list[Path]:
    """The three nights packed, and every day after looked at, up to the day September closes."""
    contested_nights(root, wake)
    wake(on=date(2026, 11, 14))
    found = [ledger.compact_file(root / ledger.STATE_DIRNAME, COUNCIL, Period.DAILY, night)
             for night in NIGHTS]
    assert all(path is not None for path in found), "the planting wake packed every night"
    return [path for path in found if path is not None]


def a_year_of_nights(root: Path, wake: Wake) -> list[Path]:
    """September 2026 to January 2027 closed month by month, so 2026 packs on the wake compared.

    A month closes on a wake after the one that packed its last day, so each wake closes what
    the wake before it packed.
    """
    contested_nights(root, wake)
    for on in (date(2026, 9, 20), date(2026, 11, 20), date(2027, 2, 20), date(2027, 3, 20)):
        wake(on=on)
    state = root / ledger.STATE_DIRNAME
    found = [ledger.compact_file(state, COUNCIL, Period.MONTHLY, f"2026-{month:02d}")
             for month in (9, 10, 11, 12)]
    return [path for path in found if path is not None]
