"""Does a failed local settlement leave safe events and keep other judges' work?"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest

from idhazh import config, ledger
from idhazh.contracts.council_events import UnitFinished
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.ledger_name import LedgerName
from idhazh.council import event_log, registry, session

from ._config import configuration, prepared_selection
from ._tenants import TENANT_SOURCE, a_venue, forget

HOSTILE = "HOSTILE_PUBLICATION_TEXT ::error:: $(touch should-not-exist)"
RUN_ID = "2026-10-09-123"
DATES = ("2026-10-08", "2026-10-09")


def test_raising_judge_keeps_later_judges_dates_and_completed_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    package = "event_settlement_tenants"
    slugs = ("first", "second-failed", "third")
    source = TENANT_SOURCE.replace(
        """        self.settled.append(date)
        return ShardResult(outcome=ShardOutcome.NOTHING_TO_DO)""",
        f"""        self.settled.append(date)
        atomic_write.write_atomic(
            state_dir / "experiments" / self.judge_id / (date + ".json"), "completed\\n"
        )
        if self.judge_id.endswith("failed") and date == "2026-10-08":
            raise RuntimeError({HOSTILE!r})
        return ShardResult(outcome=ShardOutcome.COMPLETED)""",
    )
    a_venue(
        tmp_path,
        package=package,
        slugs={slug: (1, (f"state/experiments/{slug}",)) for slug in slugs},
        source=source,
    )
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.setattr(registry, "TENANT_PACKAGE", package)
    monkeypatch.setattr(session, "COUNCIL_ROOT", tmp_path / "council")
    target = configuration(tmp_path, slugs)
    state = tmp_path / "state"
    revision = "a" * 40
    forget(package)
    try:
        with caplog.at_level(logging.INFO, logger=event_log.logger.name):
            council = config.load_council(target)
            selected = prepared_selection(
                target, dates=DATES, run_id=RUN_ID, commit_sha=revision
            )
            caplog.clear()
            with pytest.raises(RuntimeError, match="HOSTILE_PUBLICATION_TEXT"):
                session.settle(
                    council,
                    date=DATES[0],
                    run_id=RUN_ID,
                    state_dir=state,
                    commit_sha=revision,
                    selection=selected,
                )
            session.settle(
                council,
                date=DATES[1],
                run_id=RUN_ID,
                state_dir=state,
                commit_sha=revision,
                selection=selected,
            )
        for slug in slugs:
            for date in DATES:
                assert (state / "experiments" / slug / f"{date}.json").read_text() == "completed\n"
        formatter = event_log.OneJsonLine()
        lines = [
            formatter.format(record)
            for record in caplog.records
            if record.name == event_log.logger.name
        ]
        assert all("\n" not in line and "\r" not in line for line in lines)
        assert not any(HOSTILE.split()[0] in line or "::error::" in line for line in lines)
        events = [json.loads(line) for line in lines]
        (failed,) = (event for event in events if event.get("outcome") == "failed")
        assert failed.pop("event") == "unit-finished"
        assert failed.pop("at").endswith("Z")
        assert failed.pop("level") == "error"
        unit = UnitFinished.model_validate(failed)
        assert (unit.judge_id, unit.date, unit.error) == ("second-failed", DATES[0], "RuntimeError")
        assert unit.where is not None and unit.where.startswith("idhazh.council.")

        recorded = ledger.load_days(state, LedgerName.COUNCIL_RUN_RECORDS, DATES, model=CouncilRunRecord)
        assert len(recorded) == 12
        assert [
            (row.judge_id, row.date, row.fault) for row in recorded if row.outcome == "failed"
        ] == [("second-failed", DATES[0], "raised")]
        assert sum(row.date == DATES[1] for row in recorded) == 6
    finally:
        forget(package)
