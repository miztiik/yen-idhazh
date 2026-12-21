"""Do historical threshold rows retain their evidence and identities through native compaction?"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from datetime import date, timedelta
from pathlib import Path
from typing import Any, cast

import pytest
from support.ledger import seed_native_judge_raw
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh import ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import Compression, Format, Period, WriterIdentity
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.ledger_name import LedgerName
from idhazh.gardener.context import TaskContext
from idhazh.gardener.file_listing import FileListing
from idhazh.gardener.period_inputs import paths_for_task
from idhazh.gardener.tasks import compaction
from idhazh.ledger import json_lines, parquet, published_columns
from idhazh.ledger.arrow_schema import Column, ColumnType
from idhazh.ledger.judge_contract import JudgeRowContext, admit_rows, describe_ledger
from idhazh.ledger.parquet import read_footer_schema
from idhazh.ledger.persist import load_registered_stored

pytestmark = pytest.mark.contract

WHICH = LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY


def _legacy_night() -> dict[str, Any]:
    return dict(json.loads(read_text(
        CONTRACT_FIXTURES_DIR / "story-similarity-threshold-history-row"
        / "a-night-that-held-both-thresholds.json"
    )))


def _night(**changes: Any) -> dict[str, Any]:
    raw = _legacy_night()
    [row] = admit_rows(WHICH, [(
        raw, JudgeRowContext(mode="stored", date=raw["date"], run_id=raw["run_id"], attempt=1),
    )])
    return row | changes


def _feedback() -> dict[str, Any]:
    return dict(json.loads(read_text(
        CONTRACT_FIXTURES_DIR / "story-similarity-judge-feedback" / "frozen-upper-proposal.json"
    )))


def _text(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _draw(day: str, run_id: str, attempt: int) -> str:
    return _text({
        "version": "2026-11-29", "date": day, "run_id": run_id, "attempt": attempt,
        "lower_threshold": 0.704, "lower_anchor": 0.7, "half_width": 0.03,
        "merge_floor": 0.937, "pair_budget": 10,
        "slices": [
            {"bucket": "fully_dissimilar", "low": -1, "high": 0.67},
            {"bucket": "lower_thin", "low": 0.67, "high": 0.73},
            {"bucket": "middle_coarse", "low": 0.73, "high": 0.907},
            {"bucket": "upper_thin", "low": 0.907, "high": 0.967},
            {"bucket": "fully_similar", "low": 0.967, "high": 1},
        ],
    })


def _sample() -> dict[str, Any]:
    return {
        "sample_status": "measured", "pairs_drawn": 4, "pairs_returned": 3,
        "slice_outcomes": _text({"slices": [{
            "bucket": "fully_dissimilar", "low": -1, "high": 0.67,
            "available": 5, "drawn": 4, "yes": 1, "no": 1, "unclear": 0,
            "split": 1, "refused": 0,
        }]}),
        "evaluated_cutoff": 0.87, "sample_tp": 0, "sample_fp": 0, "sample_fn": 1, "sample_tn": 1,
    }


def _writer(row: dict[str, Any], attempt: int) -> WriterIdentity:
    return WriterIdentity(
        run_id=row["run_id"], attempt=attempt, job=ServerJob.SAVE_COUNCIL_RESULTS,
        shard=0, producer="tests.threshold_history", git_sha="a" * 40,
    )


def _admit(row: dict[str, Any], attempt: int) -> dict[str, Any]:
    [admitted] = admit_rows(WHICH, [(
        row, JudgeRowContext(
            mode="write", date=row["date"], run_id=row["run_id"], attempt=attempt,
        ),
    )])
    return admitted


def _file_history(state: Path, row: dict[str, Any], attempt: int) -> Path:
    [path] = seed_native_judge_raw(
        state, WHICH, [_admit(row, attempt)], identity=_writer(row, attempt),
    )
    return path


def _load(paths: list[Path]) -> list[ledger.StoredRow[dict[str, Any]]]:
    held = load_registered_stored(paths, ledger=WHICH, model=describe_ledger(WHICH))
    assert all(isinstance(item.row, dict) for item in held)
    return cast("list[ledger.StoredRow[dict[str, Any]]]", held)


def _rewrite(
    path: Path, metadata: dict[bytes, bytes], rows: list[dict[str, Any]],
    columns: Sequence[Column],
) -> None:
    # Hash every original physical cell, including retired diagnostics and writer identity.
    envelope = metadata | {
        b"content_sha256": hashlib.sha256(json_lines.rows_bytes(rows)).hexdigest().encode("ascii"),
    }
    path.write_bytes(parquet.render(
        columns, rows, envelope=envelope, compression=Compression.SNAPPY,
    ))


def _compact_history_day(root: Path, day: str) -> Path:
    task = "compact-content-similarity-judge-threshold-history"
    policy = CompactionPolicy.model_validate_json(
        read_text(CONFIG_DIR / "gardener" / f"{task}.json")
    ).model_copy(update={"yearly_prune_enable": False})
    today = date.fromisoformat(day) + timedelta(days=policy.compact_after_days + 1)
    state = root / ledger.STATE_DIRNAME
    outcome = compaction.run(TaskContext(
        state_dir=state, repo_root=root, today=today, policy=policy,
        run_id=f"{today}-1", attempt=1, job=ServerJob.RUN_TASKS, shard=0, git_sha="a" * 40,
        owned_folders=tuple(policy.owns),
        listing=FileListing.from_disk(
            root, policy.owns, paths=paths_for_task(root, task, policy, None, today=today),
        ),
        first_ledger_year=day[:4],
    ))
    packed = ledger.compact_path(state, policy.ledger, Period.DAILY, day, fmt=Format.PARQUET)
    assert packed.relative_to(root) in {Path(path) for path in outcome.written}
    return packed


def test_frozen_feedback_preserves_original_inputs_and_retry_after_compaction(tmp_path: Path) -> None:
    feedback = _feedback()
    proposal = feedback["upper"]["proposal"]
    original = proposal["proposal_attempt"]
    row = _night(
        date=original["date"], run_id=original["run_id"], judge_feedback=_text(feedback),
    )
    state = tmp_path / ledger.STATE_DIRNAME
    first = _file_history(state, row, original["attempt"])
    [stored] = _load([first])
    assert stored.row["judge_feedback"] == row["judge_feedback"]
    assert stored.identity.attempt == original["attempt"]
    packed = _compact_history_day(tmp_path, row["date"])
    assert _load([packed]) == [stored]

    retry = _file_history(state, row, original["attempt"] + 1)
    [repeated] = _load([retry])
    assert repeated.row == stored.row
    assert repeated.identity.attempt == original["attempt"] + 1
    assert json.loads(repeated.row["judge_feedback"]) == feedback
    assert feedback["upper"]["status"] == "checking" and proposal["confirmation_attempts"] == []
    invalid_retry = json.loads(row["judge_feedback"])
    invalid_retry["upper"]["status"] = "recommend"
    invalid_retry["upper"]["proposal"]["confirmation_attempts"] = [
        original | {"attempt": original["attempt"] + 1},
    ]
    with pytest.raises(ValueError, match="native judge contract refused"):
        _file_history(
            state, row | {"judge_feedback": _text(invalid_retry)}, original["attempt"] + 1,
        )
    repacked = _compact_history_day(tmp_path, row["date"])
    assert _load([repacked]) == [repeated]


def test_stored_draw_binds_original_attempt_and_drops_only_invalid_feedback(
    tmp_path: Path, caplog: pytest.LogCaptureFixture,
) -> None:
    day, run_id = "2026-11-18", "2026-11-18-1"
    row = _night(date=day, run_id=run_id, draw_sampling=_draw(day, run_id, 2), **_sample())
    state = tmp_path / ledger.STATE_DIRNAME
    raw = _file_history(state, row, 2)
    [stored] = _load([raw])
    metadata, cells = parquet.read(raw.read_bytes())
    columns = describe_ledger(WHICH).file_columns
    _rewrite(raw, metadata, [cells[0] | {"draw_sampling": _draw(day, run_id, 1)}], columns)
    with pytest.raises(ValueError, match="native judge contract refused"):
        _load([raw])
    _rewrite(raw, metadata, [cells[0] | {"judge_feedback": '{"invalid":true}'}], columns)
    assert _load([raw]) == [stored]
    packed = _compact_history_day(tmp_path, day)
    assert _load([packed]) == [stored]
    assert stored.row["draw_sampling"] == row["draw_sampling"]
    assert stored.identity.attempt == 2
    assert "ignored invalid judge_feedback" in caplog.text


@pytest.mark.parametrize("future", ["hold_digest", "proposal_run", "confirmation_attempt"])
def test_future_feedback_refuses_write_but_stored_raw_and_compact_warn_and_clear(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, future: str,
) -> None:
    day, run_id, attempt = "2026-11-27", "2026-11-29-9", 2
    feedback = _feedback()
    proposal = feedback["upper"]["proposal"]
    if future == "hold_digest":
        feedback["lower"]["evidence_attempts"] = [
            {"date": "2026-11-28", "run_id": run_id, "attempt": attempt},
        ]
    elif future == "proposal_run":
        reference = {"date": day, "run_id": "2026-11-29-10", "attempt": 1}
        proposal["proposal_attempt"] = proposal["discovery_attempts"][-1] = reference
    else:
        discovery = proposal["discovery_attempts"][:1]
        proposal["proposal_attempt"] = discovery[0]
        proposal["discovery_attempts"] = discovery
        proposal["confirmation_attempts"] = [{"date": day, "run_id": run_id, "attempt": 3}]
        feedback["upper"]["status"] = "recommend"
    row = _night(
        date=day, run_id=run_id, draw_sampling=_draw(day, run_id, attempt), **_sample(),
    )
    hint = _text(feedback)
    state = tmp_path / ledger.STATE_DIRNAME
    with pytest.raises(ValueError, match="native judge contract refused"):
        _file_history(state, row | {"judge_feedback": hint}, attempt)
    raw = _file_history(state, row, attempt)
    [expected] = _load([raw])
    metadata, cells = parquet.read(raw.read_bytes())
    _rewrite(raw, metadata, [cells[0] | {"judge_feedback": hint}], describe_ledger(WHICH).file_columns)
    warning = f"ignored invalid judge_feedback date={day} run={run_id} attempt={attempt}"
    caplog.clear()
    assert _load([raw]) == [expected]
    assert warning in caplog.text
    envelope = ledger.read_envelope(raw)
    packed = ledger.persist_period(
        state, [ledger.StoredRow(identity=expected.identity, row=expected.row | {"judge_feedback": hint})],
        model=describe_ledger(WHICH), ledger=WHICH, period=Period.DAILY, covers=day,
        identity=envelope.identity.model_copy(update={"run_id": "2026-11-30-1", "attempt": 3}),
        built_from=1, fmt=Format.PARQUET,
    )
    caplog.clear()
    assert _load([packed]) == [expected]
    assert warning in caplog.text
    assert expected.row["judge_feedback"] is None
    assert expected.row["draw_sampling"] == row["draw_sampling"]
    assert expected.identity.attempt == attempt != ledger.read_envelope(packed).identity.attempt


def test_compaction_mixes_pre_diagnostics_and_populated_retired_layouts(tmp_path: Path) -> None:
    declaration = describe_ledger(WHICH)
    legacy = _legacy_night()
    day, first_run = legacy["date"], legacy["run_id"]
    state = tmp_path / ledger.STATE_DIRNAME
    old_path = _file_history(state, _night(), 1)
    metadata, [native] = parquet.read(old_path.read_bytes())
    native_names = {column.name for column in declaration.columns}
    retired = legacy.keys() - native_names
    scalar_types = {str: ColumnType.STRING, int: ColumnType.INT64, float: ColumnType.FLOAT64}
    old_columns = tuple(
        column for column in declaration.file_columns
        if column.name in legacy or column.name not in native_names
    ) + tuple(
        Column(name, scalar_types[type(legacy[name])], True) for name in sorted(retired)
    )
    old_cells = {column.name: (legacy | native)[column.name] for column in old_columns}
    _rewrite(old_path, metadata, [old_cells], old_columns)
    _, old_schema = read_footer_schema(old_path)
    assert set(legacy) <= set(old_schema.names)
    added = native_names - legacy.keys()
    [old] = _load([old_path])
    assert old.row == {name: value for name, value in legacy.items() if name not in retired} | dict.fromkeys(added)

    second_run = "2026-11-19-2"
    readings = {
        "score_pool_histogram": _text({"stamp": "b" * 64, "edges": [-1.0, 0.0, 1.0], "counts": [3, 5]}),
        "score_drift_baseline": _text({"sources": [], "required_days": 7, "share_floor": 1e-6}),
        "score_drift_status": "insufficient_baseline",
        "draw_sampling": _draw(day, second_run, 2),
    }
    assert not set(readings).intersection(old_schema.names)
    current = _night(version=declaration.schema_version)
    empty_diagnostics = _admit(current, 2)
    assert {name: empty_diagnostics[name] for name in added} == dict.fromkeys(added)
    populated = _admit(current | readings | {
        "run_id": second_run, "pairs_dealt": legacy["pairs_dealt"] + 1,
        "pairs_abandoned": legacy["pairs_abandoned"] + 1,
    }, 2)
    new_path = _file_history(state, populated, 2)
    _, new_schema = read_footer_schema(new_path)
    assert set(new_schema.names) - set(old_schema.names) == added
    assert set(old_schema.names) - set(new_schema.names) == retired
    assert all(new_schema.field(name) == old_schema.field(name) for name in set(old_schema.names) - retired)
    assert all(new_schema.field(name).nullable for name in added)
    assert all(str(new_schema.field(name).type) == "string" for name in readings)

    metadata, cells = parquet.read(new_path.read_bytes())
    retired_cells = {name: legacy[name] for name in retired} | {
        "pairs_timed_out": 1,
        "merge_floor_support": '{"first_date":null,"nights_used":0,"usable_at_or_above":0,"usable_below":0,"width":0.03}',
    }
    columns = (*declaration.file_columns, *(
        Column(name, scalar_types[type(value)], True) for name, value in retired_cells.items()
    ))
    historical = [row | retired_cells for row in cells]
    _rewrite(new_path, metadata, historical, columns)
    assert ledger.read_envelope(new_path).row_schema_version == declaration.schema_version
    assert published_columns.check(tmp_path, [WHICH]) == 0
    original_bytes = new_path.read_bytes()

    # Retired cells remain covered by the original digest before native admission drops them.
    envelope = parquet.read(original_bytes)[0]
    new_path.write_bytes(parquet.render(
        columns, [historical[0] | {"pairs_timed_out": 2}],
        envelope=envelope, compression=Compression.SNAPPY,
    ))
    with pytest.raises(ValueError, match="original content digest"):
        _load([new_path])
    _rewrite(new_path, metadata, [historical[0] | {"attempt": 3}], columns)
    with pytest.raises(ValueError, match="identity differs from its raw writer"):
        _load([new_path])
    _rewrite(
        new_path, metadata, [historical[0] | {"lower_mvoe": 0.0}],
        (*columns, Column("lower_mvoe", ColumnType.FLOAT64, True)),
    )
    assert published_columns.check(tmp_path, [WHICH]) == 1
    with pytest.raises(ValueError, match="native judge contract refused"):
        _load([new_path])
    new_path.write_bytes(original_bytes)
    assert ledger.door_key(WHICH) == ("date", "run_id")
    before = _load([old_path, new_path])
    by_run = {held.row["run_id"]: held for held in before}
    assert by_run[first_run].identity.attempt == 1
    assert by_run[second_run].identity.attempt == 2

    packed = _compact_history_day(tmp_path, day)
    assert not old_path.exists() and not new_path.exists()
    footer = ledger.read_footer(packed)
    assert footer.envelope.built_from == footer.rows == 2
    assert footer.envelope.row_schema_version == declaration.schema_version != legacy["version"]
    _, packed_schema = read_footer_schema(packed)
    assert not set(retired_cells).intersection(packed_schema.names)
    assert published_columns.check(tmp_path, [WHICH]) == 0
    assert {held.row["run_id"]: held for held in _load([packed])} == by_run
    bounded = ledger.load_stored_days(state, WHICH, [day], model=declaration)
    by_bounded_run = {}
    for held in bounded:
        assert isinstance(held.row, dict)
        by_bounded_run[held.row["run_id"]] = held
    assert by_bounded_run == by_run
    assert by_run[second_run].row == populated
