"""Unit-tier tests for the source-health folds, and one ledger gate beside them.

Everything under the first headings is a fold over rows held in memory: no
network, no clock, no file. That is the point of the module under test - what a
page says about an address has to be checkable without standing up a run.

The one exception is the last section. Two stale checkouts filing one retirement
is a fact about files, so it is proved against files.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.feed_health import (
    FeedHealthRow,
    FetchOutcome,
    RobotsOutcome,
    derive_endpoint_key,
)
from idhazh.contracts.feed_retirement import FeedRetirementRow, RetirementCause
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.telemetry import source_health

DATE = "2026-09-02"
FEED_URL = "https://trade.example-press.net/feed"
OTHER_URL = "https://blog.example-lab.org/feed"
KEY = derive_endpoint_key(FEED_URL)
OTHER_KEY = derive_endpoint_key(OTHER_URL)


def row(
    n: int,
    outcome: FetchOutcome,
    *,
    status: int | None = None,
    items: int = 0,
    key: str | None = KEY,
    feed_id: str = "trade-press",
    robots: RobotsOutcome | None = None,
) -> FeedHealthRow:
    """One feed's account of one run. `n` is the run, oldest first."""
    return FeedHealthRow(
        version=FeedHealthRow.schema_version(),
        run_id=f"{DATE}-{n}",
        date=DATE,
        feed_id=feed_id,
        checked_at=f"2026-09-02T{n:02d}:00:00Z",
        outcome=outcome,
        status=status,
        items=items,
        endpoint_key=key,
        robots_outcome=robots,
    )


def answered(n: int, **kwargs: object) -> FeedHealthRow:
    """A read that carried entries."""
    return row(n, FetchOutcome.OK, status=200, items=7, **kwargs)  # type: ignore[arg-type]


# --- the permission fold ------------------------------------------------------


def test_a_row_that_cannot_say_which_address_it_asked_is_no_evidence() -> None:
    """Every row committed before 2026-09-02 carries an empty `endpoint_key`.

    Backfilling one from today's config was refused when the column landed: the
    configured URL may have moved since, so a guess would put one address's
    answer on another's record. An unkeyed row therefore evidences nothing here.
    """
    history = [
        row(n, FetchOutcome.ROBOTS_DENIED, robots=RobotsOutcome.DENIED, key=None)
        for n in (1, 2)
    ]
    assert source_health.endpoint_records(history) == {}


def test_two_addresses_keep_two_records() -> None:
    """The record is per address, so one refused feed cannot mark a sibling."""
    history = [
        row(1, FetchOutcome.ROBOTS_DENIED, robots=RobotsOutcome.DENIED),
        answered(1, key=OTHER_KEY, feed_id="lab-blog", robots=RobotsOutcome.ALLOWED),
    ]
    records = source_health.endpoint_records(history)
    assert records[KEY].permission is RobotsOutcome.DENIED
    assert records[OTHER_KEY].permission is RobotsOutcome.ALLOWED


@pytest.mark.parametrize(
    "answer", [RobotsOutcome.ALLOWED, RobotsOutcome.DENIED, RobotsOutcome.UNREACHABLE]
)
def test_permission_is_the_newest_answer_on_record(answer: RobotsOutcome) -> None:
    """A refusal and a robots file nobody could read stay two different values.

    One is a publisher's stated policy and the other is our own failed read, so
    the record keeps whichever answer is newest and never merges them.
    """
    history = [row(1, FetchOutcome.OK, status=200, items=4, robots=RobotsOutcome.ALLOWED)]
    history.append(row(2, FetchOutcome.ROBOTS_DENIED, robots=answer))
    assert source_health.endpoint_records(history)[KEY].permission is answer
    tied = [
        history[0].model_copy(update={"checked_at": f"{DATE}T12:00:00Z"}),
        history[1].model_copy(update={"checked_at": f"{DATE}T12:00:00.123Z"}),
    ]
    ambiguous = source_health.endpoint_records(tied)[KEY]
    assert ambiguous.permission_known is (answer is RobotsOutcome.ALLOWED)
    if answer is not RobotsOutcome.ALLOWED:
        assert ambiguous.permission is None


def test_an_address_nobody_recorded_permission_for_has_no_permission() -> None:
    """Absent is unknown, never denied.

    Every row written before the column existed carries an empty cell, so
    reading those as refusals would mark every address denied.
    """
    record = source_health.endpoint_records([row(1, FetchOutcome.TRANSIENT, status=503)])[KEY]
    assert record.permission is None
    assert record.permission_known


def test_a_rest_disturbs_no_permission() -> None:
    """A run that did not ask cannot have established anything."""
    history = [
        row(1, FetchOutcome.ROBOTS_DENIED, robots=RobotsOutcome.DENIED),
        row(2, FetchOutcome.SKIPPED),
    ]
    assert source_health.endpoint_records(history)[KEY].permission is RobotsOutcome.DENIED


def test_permission_returns_on_the_run_the_publisher_allows_us_again() -> None:
    """Reversible, which is what separates it from a retirement."""
    history = [
        row(1, FetchOutcome.ROBOTS_DENIED, robots=RobotsOutcome.DENIED),
        answered(2, robots=RobotsOutcome.ALLOWED),
    ]
    assert source_health.endpoint_records(history)[KEY].permission is RobotsOutcome.ALLOWED


# --- feed_reliability: the clamp bounds --------------------------------------


def test_every_read_that_carried_entries_scores_one() -> None:
    rows = [row(n, FetchOutcome.OK, items=3) for n in range(1, 5)]
    assert source_health.feed_reliability(rows, floor=0.5) == 1.0


def test_no_read_carried_entries_falls_to_the_floor_and_no_lower() -> None:
    """Four dead reads is a raw reliability of zero, clamped up to the floor.

    The clamp is the factor's promise: it reduces a score, it never removes a
    feed. At a floor of 0.5 the worst a record can do is a two-to-one cut.
    """
    rows = [row(n, FetchOutcome.OK, items=0) for n in range(1, 5)]  # ok-with-zero is a bad read
    assert source_health.feed_reliability(rows, floor=0.5) == 0.5


def test_a_ratio_above_the_floor_is_that_ratio_unclamped() -> None:
    """Three of four evidence-bearing reads carried entries: 0.75, left alone."""
    rows = [row(n, FetchOutcome.OK, items=1) for n in range(1, 4)]
    rows.append(row(4, FetchOutcome.OK, items=0))
    assert source_health.feed_reliability(rows, floor=0.5) == pytest.approx(0.75)


def test_a_ratio_below_the_floor_clamps_up_to_the_floor() -> None:
    """One of four carried entries: 0.25 raw, clamped up to the floor of 0.5."""
    rows = [row(1, FetchOutcome.OK, items=1)]
    rows.extend(row(n, FetchOutcome.OK, items=0) for n in range(2, 5))
    assert source_health.feed_reliability(rows, floor=0.5) == 0.5


def test_a_rest_and_a_robots_answer_carry_no_evidence_either_way() -> None:
    """A skipped run and a robots refusal drop out of the denominator.

    Neither asked the feed whether it works, so one good fetch beside them scores
    the same 1.0 as one good fetch alone.
    """
    rows = [
        row(1, FetchOutcome.OK, items=2),
        row(2, FetchOutcome.SKIPPED, items=0),
        row(3, FetchOutcome.ROBOTS_DENIED, items=0),
    ]
    assert source_health.feed_reliability(rows, floor=0.5) == 1.0


def test_a_feed_with_only_preserving_rows_is_unknown_not_bad() -> None:
    """No evidence-bearing read at all scores 1.0, so an untested feed is unpunished."""
    rows = [row(1, FetchOutcome.SKIPPED, items=0), row(2, FetchOutcome.ROBOTS_DENIED, items=0)]
    assert source_health.feed_reliability(rows, floor=0.5) == 1.0


def test_no_rows_at_all_scores_one() -> None:
    assert source_health.feed_reliability([], floor=0.5) == 1.0


def test_a_failed_read_is_evidence_and_counts_against_the_feed() -> None:
    """A failed fetch did not preserve the streak, so it sits in the denominator.
    Three good fetches and one failed read is 0.75, not the 1.0 it would be if the
    failed read were set aside like a rest.
    """
    rows = [row(n, FetchOutcome.OK, items=1) for n in range(1, 4)]
    rows.append(row(4, FetchOutcome.TRANSIENT, items=0))
    assert source_health.feed_reliability(rows, floor=0.5) == pytest.approx(0.75)


def test_the_floor_comes_from_the_argument() -> None:
    """A lower floor moves the clamp: at 0.2, four dead reads score 0.2."""
    rows = [row(n, FetchOutcome.OK, items=0) for n in range(1, 5)]
    assert source_health.feed_reliability(rows, floor=0.2) == 0.2


# --- the retirement reader, and two stale checkouts --------------------------


def retirement(
    feed_id: str = "trade-press", key: str = KEY, *, on: str = DATE, run: int = 6
) -> FeedRetirementRow:
    return FeedRetirementRow(
        version=FeedRetirementRow.schema_version(),
        feed_id=feed_id,
        endpoint_key=key,
        retired_on=on,
        decided_by_run=f"{DATE}-{run}",
        cause=RetirementCause.HTTP_410,
        evidence_run_ids=tuple(f"{DATE}-{n}" for n in range(1, 6)),
    )


def saved_identity(run: int = 6, *, attempt: int = 1) -> WriterIdentity:
    """The writer identity a saved retirement row carries."""
    return WriterIdentity(
        run_id=f"{DATE}-{run}",
        attempt=attempt,
        job=ServerJob.PLAN,
        shard=0,
        producer="stages.plan",
        git_sha="a" * 40,
    )


def test_two_stale_checkouts_filing_one_address_read_back_as_the_first(tmp_path: Path) -> None:
    """Two runs that could not see each other both file one address, and one row is read.

    Each job reads a checkout frozen at the commit its run was triggered at, so
    neither can see the file the other pushed, and each files its own. Both
    files are there after the push; the reader keeps the earlier retirement.
    They are written newest first, so a reader that took directory order or
    write order would keep the wrong one.
    """
    later = retirement(on="2026-09-03", run=9)
    earlier = retirement(on=DATE, run=6)
    for row, run in ((later, 9), (earlier, 6)):
        ledger.persist(
            tmp_path,
            [row],
            ledger=LedgerName.FEED_RETIREMENTS,
            covers=row.retired_on,
            identity=saved_identity(run),
        )

    assert ledger.load_retirements(tmp_path) == [earlier]


def test_a_retirement_file_that_cannot_be_read_is_skipped(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """An unreadable file costs the reader that file and nothing else.

    Refusing to start would cost the reader the day, so the file is skipped and
    named.
    """
    written = ledger.persist(
        tmp_path,
        [retirement()],
        ledger=LedgerName.FEED_RETIREMENTS,
        covers=DATE,
        identity=saved_identity(),
    )
    (written[0].parent / "torn.parquet").write_bytes(b"PAR1 and nothing after it")

    with caplog.at_level("WARNING"):
        rows = ledger.load_retirements(tmp_path)

    assert [row.endpoint_key for row in rows] == [KEY]
    assert "torn.parquet" in caplog.text


def test_reading_a_ledger_that_was_never_written_is_empty(tmp_path: Path) -> None:
    assert ledger.load_retirements(tmp_path) == []
