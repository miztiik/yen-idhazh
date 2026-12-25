"""Does the retirement ledger read back one row per address from stale or torn files?"""

from __future__ import annotations

from pathlib import Path

import pytest

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.feed_health import derive_endpoint_key
from idhazh.contracts.feed_retirement import FeedRetirementRow, RetirementCause
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName

DATE = "2026-09-02"
KEY = derive_endpoint_key("https://trade.example-press.net/feed")


def retirement(*, on: str = DATE, run: int = 6) -> FeedRetirementRow:
    return FeedRetirementRow(
        version=FeedRetirementRow.schema_version(),
        feed_id="trade-press",
        endpoint_key=KEY,
        retired_on=on,
        decided_by_run=f"{DATE}-{run}",
        cause=RetirementCause.HTTP_410,
        evidence_run_ids=tuple(f"{DATE}-{n}" for n in range(1, 6)),
    )


def saved_identity(run: int = 6) -> WriterIdentity:
    """The writer identity a saved retirement row carries."""
    return WriterIdentity(
        run_id=f"{DATE}-{run}",
        attempt=1,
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
