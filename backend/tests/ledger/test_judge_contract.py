"""Does native judge admission preserve the Python owner's columns and compact bytes?"""

from __future__ import annotations

import hashlib
import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from support.ledger import seed_native_judge_raw
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, REPO_ROOT

from idhazh import ledger as door
from idhazh.contracts.base import Contract, ServerJob
from idhazh.contracts.file_envelope import (
    FileEnvelope,
    Format,
    Period,
    Tier,
    WriterIdentity,
    envelope_from_metadata,
)
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.similarity_holdout_pair import SimilarityHoldoutPair
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    RETIRED_THRESHOLD_COLUMNS,
    StorySimilarityThresholdHistoryRow,
)
from idhazh.gardener.context import TaskContext
from idhazh.gardener.file_listing import FileListing
from idhazh.gardener.tasks import compaction
from idhazh.ledger import json_lines, keys, live_snapshot, parquet, published_columns, stored_output
from idhazh.ledger.arrow_schema import Column, ColumnType, columns_of
from idhazh.ledger.judge_contract import JudgeRowContext, admit_rows, describe_ledger
from idhazh.ledger.persist import (
    _rendered,
    file_columns,
    load_registered_stored,
    load_stored,
    render_period,
)
from idhazh.ledger.raw_files import settle_registered_rows, settle_rows

pytestmark = pytest.mark.contract

CASES = (
    (
        LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS,
        StorySimilarityPairVerdict,
        "story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json",
    ),
    (
        LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY,
        StorySimilarityThresholdHistoryRow,
        "story-similarity-threshold-history-row/a-night-that-held-both-thresholds.json",
    ),
)


def _fixture(name: str) -> dict[str, Any]:
    return dict(json.loads(CONTRACT_FIXTURES_DIR.joinpath(*name.split("/")).read_text("utf-8")))


def test_holdout_still_writes_reads_and_compacts_with_its_python_contract(tmp_path: Path) -> None:
    which = LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS
    row = SimilarityHoldoutPair.model_validate(
        _fixture("similarity-holdout-pair/two-stories-a-person-marked-apart.json")
    )
    assert keys.door_contract(which) is SimilarityHoldoutPair
    writer = WriterIdentity(
        run_id=f"{row.marked_on}-1", attempt=1, job="run-tasks", shard=0,
        producer="judge-contract-test", git_sha="a" * 40,
    )
    files = door.persist(
        tmp_path, [row], ledger=which, covers=row.marked_on, identity=writer,
        fmt=Format.PARQUET,
    )
    stored = load_registered_stored(files, ledger=which, model=SimilarityHoldoutPair)
    assert [held.row for held in stored] == [row]
    compact = door.persist_period(
        tmp_path, stored, model=SimilarityHoldoutPair, ledger=which,
        period=Period.DAILY, covers=row.marked_on, identity=writer, built_from=len(files),
        fmt=Format.PARQUET,
    )
    assert [
        held.row for held in load_registered_stored(
            [compact], ledger=which, model=SimilarityHoldoutPair,
        )
    ] == [row]


def replay_compact(
    inputs: list[Path], ledger: LedgerName, model: type[Contract], state: Path,
) -> tuple[bytes, int]:
    """Compare two owners on named files, using the same settlement and frozen physical renderer."""
    declaration = describe_ledger(ledger)
    assert declaration.columns == columns_of(model)
    assert declaration.file_columns == file_columns(model)
    assert declaration.settle_key == keys.door_key(ledger)
    baseline_files = [load_stored([path], model=model) for path in inputs]
    baseline_rows = settle_rows(baseline_files, declaration.settle_key)
    admitted_files = [
        load_registered_stored([path], ledger=ledger, model=declaration) for path in inputs
    ]
    native_rows = settle_registered_rows(admitted_files, declaration.settle_key, ledger=ledger)
    native_cells = []
    for held in native_rows:
        assert isinstance(held.row, dict)
        native_cells.append(held.identity.model_dump(mode="json") | held.row)
    expected_cells = [
        row.identity.model_dump(mode="json") | row.row.model_dump(mode="json")
        for row in baseline_rows
    ]
    for expected, actual in zip(expected_cells, native_cells, strict=True):
        for column in declaration.file_columns:
            assert actual[column.name] == expected[column.name], f"first differing column: {column.name}"
    assert json_lines.rows_bytes(native_cells) == json_lines.rows_bytes(expected_cells)
    first = envelope_from_metadata(parquet.read(inputs[0].read_bytes())[0])
    native = render_period(
        state, native_rows, model=declaration, ledger=ledger, period=Period.DAILY,
        covers=first.covers, identity=first.identity, built_from=len(inputs),
        fmt=Format.PARQUET, written_at_ms=first.written_at_ms,
    )
    # Both owners use the same physical renderer, envelope and configured compression.
    # Historical input compression need not be the current compact compression.
    _, baseline = _rendered(
        expected_cells, model=model, ledger=ledger, tier=Tier.COMPACT, period=Period.DAILY,
        covers=first.covers, identity=first.identity, built_from=len(inputs),
        compression=FileEnvelope.from_metadata(parquet.read(native.data)[0]).compression,
        fmt=Format.PARQUET, written_at_ms=first.written_at_ms,
    )
    assert FileEnvelope.from_metadata(parquet.read(native.data)[0]).writer_version == parquet.engine_version()
    if native.data != baseline:
        start = next(
            (index for index, (left, right) in enumerate(zip(baseline, native.data, strict=False)) if left != right),
            min(len(baseline), len(native.data)),
        )
        pytest.fail(f"first differing byte range: [{start}, {start + 1})")
    return native.data, len(native_cells)


@pytest.mark.parametrize(("ledger", "model", "_name"), CASES)
def test_native_columns_and_identity_versions_match_python(
    ledger: LedgerName, model: type[Contract], _name: str,
) -> None:
    native = describe_ledger(ledger)
    assert native.columns == columns_of(model)
    assert native.file_columns == file_columns(model)
    assert native.schema_stem == model.__schema_stem__
    assert native.schema_version == model.schema_version()
    assert native.settle_key == keys.door_key(ledger)
    legacy = describe_ledger(ledger, envelope_version="2026-10-10")
    assert [column.name for column in legacy.file_columns] == [
        column.name for column in file_columns(model, envelope_version="2026-10-10")
    ]
    assert [column.name for column in native.file_columns].count("run_id") == 1
    assert not {"pipeline_name", "task_name"} & {column.name for column in legacy.file_columns}
    assert all(column.type is ColumnType.STRING for column in native.columns if column.name in {
        "canary_answers", "canary_reasons", "judge_feedback", "draw_sampling", "config_versions",
    })


@pytest.mark.parametrize(("ledger", "model", "name"), CASES)
def test_native_bridge_reads_old_and_current_files_with_identical_compact_bytes(
    tmp_path: Path, ledger: LedgerName, model: type[Contract], name: str,
) -> None:
    old = model.model_validate(_fixture(name) | {
        "date": "2026-12-21", "run_id": "2026-12-21-1",
    })
    payload = old.model_dump(mode="json") | {"version": model.schema_version()}
    if model is StorySimilarityPairVerdict:
        payload |= {
            "verdict": "NO", "verdict_swapped": "UNCLEAR", "readings_agree": False,
            "verdict_reason": "Different events.", "verdict_swapped_reason": "Not enough context.",
        }
    else:
        payload |= {
            "canary_answers": '{"different-1":["NO","UNCLEAR",null,null,812,0]}',
            "canary_reasons": '{"different-1":["Different events.","Not enough context."]}',
        }
    current = model.model_validate(payload)
    writer = WriterIdentity(
        run_id=payload["run_id"], attempt=1, job="run-tasks", shard=0,
        producer="judge-contract-test", git_sha="a" * 40,
    )
    [first] = seed_native_judge_raw(
        tmp_path, ledger, [old.model_dump(mode="json")], identity=writer,
    )
    [second] = seed_native_judge_raw(
        tmp_path, ledger, [current.model_dump(mode="json")],
        identity=writer.model_copy(update={"attempt": 2}),
    )
    latest = current.model_dump(mode="json") | {"config_versions": '{"latest.json":"2026-12-21"}'}
    [third] = seed_native_judge_raw(
        tmp_path, ledger, [latest], identity=writer.model_copy(update={"attempt": 2}),
    )
    # A different work unit with the same business key loses whole, not field by field.
    [other] = seed_native_judge_raw(
        tmp_path, ledger, [current.model_dump(mode="json")],
        identity=writer.model_copy(update={"producer": "judge-contract-test-other", "attempt": 3}),
    )
    # Build the pre-reason physical layout without a second historical row declaration.
    metadata, rows = parquet.read(first.read_bytes())
    reason_keys = {"verdict_reason", "verdict_swapped_reason", "canary_reasons"}
    historical = [
        {key: value for key, value in row.items() if key not in reason_keys} for row in rows
    ]
    metadata[b"content_sha256"] = hashlib.sha256(json_lines.rows_bytes(historical)).hexdigest().encode()
    first.write_bytes(parquet.render(
        [column for column in file_columns(model) if column.name not in reason_keys],
        historical, envelope=metadata, compression=FileEnvelope.from_metadata(metadata).compression,
    ))
    data, count = replay_compact([first, second, third, other], ledger, model, tmp_path)
    assert count == 1
    _, [kept] = parquet.read(data)
    assert kept["config_versions"] == latest["config_versions"]
    assert kept["attempt"] == 2


@pytest.mark.parametrize(("ledger", "model", "_name"), CASES)
@pytest.mark.parametrize("tier", ["daily", "raw"])
def test_named_historical_files_replay_through_production_native_route(
    tmp_path: Path, ledger: LedgerName, model: type[Contract], _name: str, tier: str,
) -> None:
    name = {
        CASES[0][0]: "01a29659-e404-85ed-97b7-b23621391962.parquet",
        CASES[1][0]: "01a2965a-0575-89b0-a1cf-16cf414fab10.parquet",
    }[ledger]
    suffix = "daily/2026/12/18.parquet" if tier == "daily" else f"2026/12/20/{name}"
    root = "compact" if tier == "daily" else "raw"
    source = REPO_ROOT / "state" / root / "content-similarity-judge" / ledger.value / suffix
    _, count = replay_compact([source], ledger, model, tmp_path)
    assert count == (150 if ledger is CASES[0][0] else 1)


@pytest.mark.parametrize(("which", "model", "name"), CASES)
def test_native_rows_survive_live_daily_monthly_reopened_yearly_and_day_removal(
    tmp_path: Path, which: LedgerName, model: type[Contract], name: str,
) -> None:
    root = tmp_path / "checkout"
    state = root / "state"
    declaration = describe_ledger(which)
    template = model.model_validate(_fixture(name)).model_dump(mode="json")
    expected: dict[str, dict[str, Any]] = {}
    writers: dict[str, WriterIdentity] = {}
    raw: dict[str, Path] = {}
    for day in ("2026-12-21", "2026-12-31", "2027-01-31"):
        payload = template | {
            "date": day, "run_id": f"{day}-1", "version": declaration.schema_version,
        }
        writer = WriterIdentity(
            run_id=payload["run_id"], attempt=1, job="save-council-results", shard=0,
            producer="tests.judge-lifecycle", git_sha="a" * 40,
        )
        [path] = seed_native_judge_raw(state, which, [payload], identity=writer)
        expected[day], writers[day], raw[day] = payload, writer, path
    before = {day: path.read_bytes() for day, path in raw.items()}
    snapshot = live_snapshot.build_live_snapshot(
        state_dir=state, output_dir=tmp_path / "live", config_dir=CONFIG_DIR,
        today="2027-02-01", max_tail_days=45,
    )
    assert snapshot.complete
    live = [file for file in snapshot.files if file.ledger is which]
    assert {file.covers for file in live} == set(expected)
    for file in live:
        [held] = load_registered_stored(
            [tmp_path / "live" / file.relpath], ledger=which, model=declaration,
        )
        assert held.row == expected[file.covers]
    assert {day: path.read_bytes() for day, path in raw.items()} == before
    assert stored_output.check_raw_day(state, which, "2026-12-21")

    task = f"compact-content-similarity-judge-{which.value}"
    policy = CompactionPolicy.model_validate_json(
        (CONFIG_DIR / "gardener" / f"{task}.json").read_text("utf-8")
    ).model_copy(update={
        "dry_run": False, "yearly_prune_enable": False, "max_periods_per_run": 64,
    })

    def compact(on: str) -> None:
        result = compaction.run(TaskContext(
            state_dir=state, repo_root=root, today=date.fromisoformat(on), policy=policy,
            run_id=f"{on}-1", attempt=1, job=ServerJob.RUN_TASKS, shard=0, git_sha="a" * 40,
            owned_folders=tuple(policy.owns), first_ledger_year="2026",
            listing=FileListing.from_disk(
                root, policy.owns, paths=tuple(root / folder for folder in policy.owns),
            ),
        ))
        assert result.fault is None, result

    compact("2027-02-03")
    for day, payload in expected.items():
        path = door.compact_path(state, which, Period.DAILY, day, fmt=Format.PARQUET)
        assert path.is_file()
        assert load_registered_stored([path], ledger=which, model=declaration)[0].row == payload
        assert not raw[day].exists()
        assert stored_output.check_compact_period(state, which, Period.DAILY, day)
    compact("2027-02-20")
    month = door.compact_path(state, which, Period.MONTHLY, "2026-12", fmt=Format.PARQUET)
    assert month.is_file()
    assert stored_output.check_compact_period(state, which, Period.MONTHLY, "2026-12")

    # A late higher attempt must replace the entire original row after its month was packed.
    late = expected["2026-12-21"] | {"config_versions": '{"judge-test.json":"2026-12-21"}'}
    [late_path] = seed_native_judge_raw(
        state, which, [late], identity=writers["2026-12-21"].model_copy(update={"attempt": 2}),
    )
    compact("2027-02-21")
    assert not late_path.exists()
    month_rows = load_registered_stored([month], ledger=which, model=declaration)
    assert {held.day: held.row for held in month_rows} == {
        "2026-12-21": late, "2026-12-31": expected["2026-12-31"],
    }
    assert month_rows[0].identity.attempt == 2
    compact("2027-03-20")
    compact("2027-04-10")
    year = door.compact_path(state, which, Period.YEARLY, "2026", fmt=Format.PARQUET)
    assert year.is_file() and not month.exists()
    assert stored_output.check_compact_period(state, which, Period.YEARLY, "2026")
    selected = door.load_stored_days(
        state, which, ["2026-12-21", "2026-12-31"], model=declaration,
    )
    assert {row.day: row.row for row in selected} == {
        "2026-12-21": late, "2026-12-31": expected["2026-12-31"],
    }
    [holding] = door.find_holding_files(state, which, ["2026-12-21"])
    rebuilt = door.rebuild_without(
        state, holding, ["2026-12-21"], identity=writers["2026-12-21"],
    )
    scratch = tmp_path / "rebuilt.parquet"
    scratch.write_bytes(rebuilt.data)
    kept = load_registered_stored([scratch], ledger=which, model=declaration)
    assert len(kept) == 1 and kept[0].row == expected["2026-12-31"]
    assert published_columns.check(root, [which]) == 0


@pytest.mark.parametrize("damage", ["digest", "identity", "unknown"])
def test_production_reader_verifies_original_physical_cells_before_admission(
    tmp_path: Path, damage: str,
) -> None:
    which, model, name = CASES[1]
    payload = model.model_validate(_fixture(name)).model_dump(mode="json")
    writer = WriterIdentity(
        run_id=payload["run_id"], attempt=1, job="save-council-results", shard=0,
        producer="tests.judge-integrity", git_sha="a" * 40,
    )
    [path] = seed_native_judge_raw(tmp_path, which, [payload], identity=writer)
    metadata, rows = parquet.read(path.read_bytes())
    columns = file_columns(describe_ledger(which))
    if damage == "identity":
        rows[0]["attempt"] = 2
    else:
        name = "lower_move" if damage == "digest" else "lower_mvoe"
        rows[0][name] = 0.0
        columns += (Column(name, ColumnType.FLOAT64, True),)
    if damage != "digest":
        metadata[b"content_sha256"] = hashlib.sha256(json_lines.rows_bytes(rows)).hexdigest().encode()
    path.write_bytes(parquet.render(
        columns, rows, envelope=metadata, compression=FileEnvelope.from_metadata(metadata).compression,
    ))
    message = {
        "digest": "original content digest", "identity": "identity differs",
        "unknown": "native judge contract refused",
    }[damage]
    with pytest.raises(ValueError, match=message):
        load_registered_stored([path], ledger=which, model=describe_ledger(which))


@pytest.mark.parametrize(("which", "model", "name"), CASES)
def test_native_read_preserves_contract_owned_run_id_beside_filing_identity(
    tmp_path: Path, which: LedgerName, model: type[Contract], name: str,
) -> None:
    payload = model.model_validate(_fixture(name)).model_dump(mode="json")
    writer = WriterIdentity(
        run_id="2026-12-21-999", attempt=2, job="save-council-results", shard=0,
        producer="tests.judge-business-run", git_sha="a" * 40,
    )
    [path] = seed_native_judge_raw(tmp_path, which, [payload], identity=writer)
    [held] = load_registered_stored([path], ledger=which, model=describe_ledger(which))
    assert held.row == payload
    assert held.identity.run_id == payload["run_id"] != writer.run_id
    assert held.identity.unit_id == str(envelope_from_metadata(parquet.read(path.read_bytes())[0]).unit_id)
    assert load_stored([path], model=model)[0].row.model_dump(mode="json") == held.row


def test_native_bridge_refuses_unknown_keys_but_admits_only_named_retirements() -> None:
    ledger, model, name = CASES[1]
    payload = model.model_validate(_fixture(name)).model_dump(mode="json")
    context = JudgeRowContext(mode="stored", date=payload["date"], run_id=payload["run_id"], attempt=1)
    variants = [
        payload,
        payload | dict.fromkeys(RETIRED_THRESHOLD_COLUMNS),
        payload | {key: _fixture(name).get(key, 0) for key in RETIRED_THRESHOLD_COLUMNS},
    ]
    admitted = admit_rows(ledger, [(value, context) for value in variants])
    assert admitted == [payload] * len(variants)
    with pytest.raises(ValueError, match="native judge contract refused"):
        admit_rows(ledger, [(payload | {"upper_mvoe": 0.0}, context)])
    with pytest.raises(ValueError, match="only pair-verdicts and threshold-history"):
        describe_ledger("holdout-pairs")


def test_bridge_logs_ignored_stored_feedback_but_refuses_the_same_new_write(
    caplog: pytest.LogCaptureFixture,
) -> None:
    ledger, model, name = CASES[1]
    payload = model.model_validate(_fixture(name)).model_dump(mode="json")
    payload["judge_feedback"] = "PRIVATE_INVALID_MODEL_TEXT"
    context = JudgeRowContext(mode="stored", date=payload["date"], run_id=payload["run_id"], attempt=2)
    [stored] = admit_rows(ledger, [(payload, context)])
    assert stored["judge_feedback"] is None
    assert f"date={context.date} run={context.run_id} attempt=2" in caplog.text
    assert "PRIVATE_INVALID_MODEL_TEXT" not in caplog.text
    with pytest.raises(ValueError, match="native judge contract refused"):
        admit_rows(ledger, [(payload, context.model_copy(update={"mode": "write"}))])
