"""Which trees do the similarity-judge parity cases plant?

Temporary: both implementations of the compaction wake these trees, so this file is deleted with
the Python task. Rows are written by the native judge writer, and a damaged file is a written file
whose cells are changed as a hand edit would leave them.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Collection, Mapping, Sequence
from datetime import date
from functools import cache
from pathlib import Path
from typing import Any, Final

from support.ledger import COMPACTION, seed_native_judge_raw
from support.paths import CONTRACT_FIXTURES_DIR, read_text

from idhazh import ledger
from idhazh.contracts.file_envelope import FileEnvelope, WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import json_lines, parquet
from idhazh.ledger.arrow_schema import Column, ColumnType
from idhazh.ledger.judge_contract import JudgeRowContext, admit_rows, describe_ledger

from ._closed_by_hand import close_by_hand
from .test_compaction_day_typescript_parity import Plant, Wake

PAIRS: Final = LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS
THRESHOLDS: Final = LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY
DAYS: Final = ("2026-12-21", "2026-12-31", "2027-01-31")
#: The planting wakes that pack the three days, then close December, then January 2027.
MONTH_WAKES: Final = (date(2027, 2, 3), date(2027, 2, 20))
YEAR_WAKES: Final = (*MONTH_WAKES, date(2027, 3, 20))
_FIXTURES: Final = {
    PAIRS: "story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json",
    THRESHOLDS: "story-similarity-threshold-history-row/a-night-that-held-both-thresholds.json",
}
#: The newer cells of one night: the current layout holds reasons the older one had no column for.
_REASONED: Final[dict[LedgerName, dict[str, Any]]] = {
    PAIRS: {
        "verdict": "NO", "verdict_swapped": "UNCLEAR", "readings_agree": False,
        "verdict_reason": "Different events.", "verdict_swapped_reason": "Not enough context.",
    },
    THRESHOLDS: {
        "canary_answers": '{"different-1":["NO","UNCLEAR",null,null,812,0]}',
        "canary_reasons": '{"different-1":["Different events.","Not enough context."]}',
    },
}
_REASON_COLUMNS: Final = frozenset({"verdict_reason", "verdict_swapped_reason", "canary_reasons"})
#: Each raw file already written, by what was written: its path under a tree and its bytes.
_SEEDED: Final[dict[str, tuple[Path, bytes]]] = {}


@cache
def _admitted_fixture(which: LedgerName) -> dict[str, Any]:
    raw = json.loads(read_text(CONTRACT_FIXTURES_DIR / _FIXTURES[which]))
    context = JudgeRowContext(mode="stored", date=raw["date"], run_id=raw["run_id"], attempt=1)
    (row,) = admit_rows(which, [(raw, context)])
    return row


def _judged(which: LedgerName, day: str, **cells: Any) -> dict[str, Any]:
    version = describe_ledger(which).schema_version
    return _admitted_fixture(which) | {"date": day, "run_id": f"{day}-1", "version": version} | cells


def _seed(
    root: Path, which: LedgerName, row: dict[str, Any], *, attempt: int = 1,
    producer: str = "tests.judge-lifecycle",
) -> Path:
    """One write per distinct row and writer; a repeat copies it, as starting the writer is slow."""
    identity = WriterIdentity(
        run_id=row["run_id"], attempt=attempt, job="run-tasks", shard=0, producer=producer,
        git_sha="a" * 40,
    )
    key = json.dumps([which.value, row, identity.model_dump(mode="json")], sort_keys=True)
    if key not in _SEEDED:
        (path,) = seed_native_judge_raw(root / ledger.STATE_DIRNAME, which, [row], identity=identity)
        _SEEDED[key] = (path.relative_to(root), path.read_bytes())
    where, data = _SEEDED[key]
    path = root / where
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def _rewrite(
    path: Path, which: LedgerName, cells: Mapping[str, Any] | None = None, *,
    added: Mapping[str, float] | None = None, dropped: Collection[str] = (), keep_digest: bool = False,
) -> None:
    """Change every row's stored cells, and record the digest of the change unless `keep_digest`."""
    metadata, rows = parquet.read(path.read_bytes())
    changes = {**(cells or {}), **(added or {})}
    changed = [{n: v for n, v in (row | changes).items() if n not in dropped} for row in rows]
    columns = [column for column in describe_ledger(which).file_columns if column.name not in dropped]
    columns += [
        Column(name, ColumnType.INT64 if isinstance(value, int) else ColumnType.FLOAT64, True)
        for name, value in (added or {}).items()
    ]
    stamped = dict(metadata)
    if not keep_digest:
        stamped[b"content_sha256"] = hashlib.sha256(json_lines.rows_bytes(changed)).hexdigest().encode()
    path.write_bytes(parquet.render(
        columns, changed, envelope=stamped, compression=FileEnvelope.from_metadata(stamped).compression,
    ))


def _three_days(root: Path, which: LedgerName) -> list[Path]:
    """The first day holds two layouts, two attempts of one unit and another unit's later attempt."""
    newer = _judged(which, DAYS[0], **_REASONED[which])
    latest = newer | {"config_versions": '{"latest.json":"2026-12-21"}'}
    older = _seed(root, which, _judged(which, DAYS[0]))
    _rewrite(older, which, dropped=_REASON_COLUMNS)
    return [
        older,
        _seed(root, which, newer, attempt=2),
        _seed(root, which, latest, attempt=2),
        _seed(root, which, newer, attempt=3, producer="tests.judge-lifecycle-other"),
        *(_seed(root, which, _judged(which, day)) for day in DAYS[1:]),
    ]


def judged_days(which: LedgerName, *, wakes: Sequence[date] = ()) -> Plant:
    def plant(root: Path, wake: Wake) -> list[Path]:
        files = _three_days(root, which)
        for woken in wakes:
            wake(on=woken)
        return files

    return plant


def a_late_judgement_into_a_closed_month(which: LedgerName) -> Plant:
    """December closed by hand, then a later attempt of one of its days."""

    def plant(root: Path, wake: Wake) -> list[Path]:
        scratch = root / "scratch"
        older = _seed(scratch, which, _judged(which, DAYS[0]))
        _rewrite(older, which, dropped=_REASON_COLUMNS)
        packed = close_by_hand(
            root, which, "2026-12", [older, _seed(scratch, which, _judged(which, DAYS[1]))],
            identity=COMPACTION, quiet=("2027-01-01", "2027-01-08"),
        )
        late = _judged(which, DAYS[0], config_versions='{"late.json":"2026-12-21"}')
        return [packed, _seed(root, which, late, attempt=2)]

    return plant


def _beside_a_good_day(root: Path, which: LedgerName, damaged: Path) -> list[Path]:
    return [damaged, _seed(root, which, _judged(which, DAYS[1]))]


def a_chat_verdict_with_a_first_token(root: Path, wake: Wake) -> list[Path]:
    """A chat policy never records first-token diagnostics, so the row is refused."""
    path = _seed(root, PAIRS, _judged(PAIRS, DAYS[0]))
    _rewrite(path, PAIRS, {"judge_policy_version": "2026-12-21"})
    return _beside_a_good_day(root, PAIRS, path)


def a_draw_of_another_attempt(root: Path, wake: Wake) -> list[Path]:
    path = _seed(root, THRESHOLDS, _judged(THRESHOLDS, DAYS[0]))
    draw = {
        "version": "2026-11-29", "date": DAYS[0], "run_id": f"{DAYS[0]}-1", "attempt": 2,
        "lower_threshold": 0.704, "lower_anchor": 0.7, "half_width": 0.03, "merge_floor": 0.937,
        "pair_budget": 10,
        "slices": [
            {"bucket": "fully_dissimilar", "low": -1, "high": 0.67},
            {"bucket": "lower_thin", "low": 0.67, "high": 0.73},
            {"bucket": "middle_coarse", "low": 0.73, "high": 0.907},
            {"bucket": "upper_thin", "low": 0.907, "high": 0.967},
            {"bucket": "fully_similar", "low": 0.967, "high": 1},
        ],
    }
    _rewrite(path, THRESHOLDS, {"draw_sampling": json.dumps(draw, sort_keys=True, separators=(",", ":"))})
    return _beside_a_good_day(root, THRESHOLDS, path)


def a_cell_changed_after_writing(which: LedgerName) -> Plant:
    def plant(root: Path, wake: Wake) -> list[Path]:
        path = _seed(root, which, _judged(which, DAYS[0]))
        _rewrite(path, which, {"config_versions": '{"changed.json":"2026-12-21"}'}, keep_digest=True)
        return _beside_a_good_day(root, which, path)

    return plant


def a_date_cell_of_another_day(which: LedgerName) -> Plant:
    def plant(root: Path, wake: Wake) -> list[Path]:
        path = _seed(root, which, _judged(which, DAYS[0]))
        _rewrite(path, which, {"date": "2026-12-20"})
        return _beside_a_good_day(root, which, path)

    return plant


def unreadable_judge_feedback(root: Path, wake: Wake) -> list[Path]:
    path = _seed(root, THRESHOLDS, _judged(THRESHOLDS, DAYS[0]))
    _rewrite(path, THRESHOLDS, {"judge_feedback": '{"invalid":true}'})
    return [path]


def retired_threshold_cells(root: Path, wake: Wake) -> list[Path]:
    path = _seed(root, THRESHOLDS, _judged(THRESHOLDS, DAYS[0]))
    held = json.loads(read_text(CONTRACT_FIXTURES_DIR / _FIXTURES[THRESHOLDS]))
    retired = (
        "above_upper_pairs_available", "above_upper_same_story_estimated", "below_lower_pairs_usable",
        "lower_move", "upper_pull_spread", "decode_seconds_total",
    )
    _rewrite(path, THRESHOLDS, added={name: held[name] for name in retired})
    return [path]
