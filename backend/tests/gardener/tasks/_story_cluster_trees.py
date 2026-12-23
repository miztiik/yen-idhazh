"""Which trees do the story-cluster parity cases plant?

Temporary: both implementations of the compaction wake these trees, so this file is deleted with
the Python task. The rows are built by the story-cluster compaction test's own helpers; each
plant returns the files it left for the wake compared.
"""

from __future__ import annotations

import hashlib
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import FileEnvelope, Period, WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import json_lines, parquet
from idhazh.ledger.persist import file_columns

from .test_compaction_day_typescript_parity import Wake
from .test_story_clusters_compaction import (
    _DAY,
    _OPEN,
    _change,
    _cluster,
    _digest,
    _record,
    _row,
)

STORY = LedgerName.STORY_CLUSTERS


def _latest(state: Path, day: str) -> StoryClustersRow:
    return ledger.load_days(state, STORY, [day], model=StoryClustersRow)[-1]


def a_late_cluster_revision(root: Path, wake: Wake) -> list[Path]:
    """Two days are packed with a death and a merge, then a retry files a day's next revision."""
    state = root / ledger.STATE_DIRNAME
    born = _OPEN + timedelta(hours=1)
    expired = _cluster("expired", _OPEN)
    merged = _cluster("merged", _OPEN + timedelta(minutes=30))
    survivor = _cluster("survivor", born)
    first = _digest(born, 1)
    initial = (expired, merged, survivor)
    _record(state, _row(first, born, initial, tuple(_change(c, "active", born) for c in initial)))

    cutoff = expired.expires_at
    deaths = (
        _change(expired, "expired", cutoff),
        _change(merged, "merged", cutoff, survivor=survivor),
    )
    ending = _row(_digest(cutoff, 1), cutoff, (survivor,), deaths, _latest(state, first.date))
    _record(state, ending, attempt=2)
    wake(on=date(2026, 12, 10))

    later = survivor.expires_at
    revision = _row(
        _digest(later, 2), later, (), (_change(survivor, "expired", later),),
        _latest(state, ending.date),
    )
    late = _record(state, revision, run_suffix="43")
    packed = [ledger.compact_file(state, STORY, Period.DAILY, day)
              for day in (first.date, ending.date)]
    return [*(path for path in packed if path is not None), late]


def eleven_cluster_revisions(root: Path, wake: Wake) -> list[Path]:
    """One day holds eleven revisions, whose numbers sort unlike their digits."""
    previous: StoryClustersRow | None = None
    written = []
    for revision in range(1, 12):
        instant = _OPEN + timedelta(minutes=revision * 10)
        previous = _row(
            _digest(instant, revision), instant, previous=previous,
            encode_elapsed_ms=45898.0 if revision == 5 else 215.9,
        )
        written.append(
            _record(root / ledger.STATE_DIRNAME, previous, run_suffix=str(revision))
        )
    return written


def conflicting_cluster_observations(root: Path, wake: Wake) -> list[Path]:
    """A retried delivery files one day's row twice, and the next day's revision two ways."""
    state = root / ledger.STATE_DIRNAME
    first = _row(_digest(_OPEN, 1), _OPEN)
    later = _OPEN + timedelta(days=1)
    second = _digest(later, 1)
    return [
        _record(state, first),
        _record(state, first, run_suffix="99"),
        _record(state, _row(second, later)),
        _record(state, _row(second, later, base="d" * 40), run_suffix="99"),
    ]


def a_cluster_file_its_writer_does_not_vouch_for(root: Path, wake: Wake) -> list[Path]:
    """One file's rows name a different assembly commit from the writer that filed them."""
    state = root / ledger.STATE_DIRNAME
    row = _row(_digest(_OPEN, 1), _OPEN)
    (unvouched,) = ledger.persist(
        state, [row], ledger=STORY, covers=row.date,
        identity=WriterIdentity(
            run_id=f"{row.date}-7", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
            producer="idhazh.stages.assemble", git_sha="b" * 40,
        ),
    )
    return [_record(state, row), unvouched]


def _opening_row(days_on: int) -> StoryClustersRow:
    at = _OPEN + timedelta(days=days_on)
    return _row(_digest(at, 1), at)


def _restamp(path: Path, *, cells: dict[str, Any] | None = None, stamp: str | None = None) -> None:
    """Change a written file's cells or its row schema stamp, with a digest of its rows."""
    metadata, rows = parquet.read(path.read_bytes())
    changed = [row | (cells or {}) for row in rows]
    held = {**metadata, b"content_sha256": hashlib.sha256(json_lines.rows_bytes(changed)).hexdigest().encode()}
    if stamp is not None:
        held[b"schema_version"] = stamp.encode()
    path.write_bytes(parquet.render(
        file_columns(StoryClustersRow), changed, envelope=held,
        compression=FileEnvelope.from_metadata(held).compression,
    ))


def cluster_files_no_reader_takes(root: Path, wake: Wake) -> list[Path]:
    """Beside a good day: a row dated another day, two rows in one file, an unread row version."""
    state = root / ledger.STATE_DIRNAME
    good = _record(state, _opening_row(0))
    misdated = _record(state, _opening_row(1))
    _restamp(misdated, cells={"date": _DAY.isoformat()})
    pair = _opening_row(2)
    (doubled,) = ledger.persist(
        state, [pair, pair], ledger=STORY, covers=pair.date,
        identity=WriterIdentity(
            run_id=f"{pair.date}-42", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
            producer="idhazh.stages.assemble", git_sha="a" * 40,
        ),
    )
    old_stamp = _record(state, _opening_row(3))
    _restamp(old_stamp, stamp="2026-12-10")
    return [good, misdated, doubled, old_stamp]
