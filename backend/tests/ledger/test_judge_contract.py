"""Does native judge admission preserve the Python owner's columns and compact bytes?"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
from support.paths import CONTRACT_FIXTURES_DIR

from idhazh.contracts.base import Contract
from idhazh.contracts.file_envelope import (
    FileEnvelope,
    Format,
    Period,
    RowIdentity,
    WriterIdentity,
    envelope_from_metadata,
)
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    RETIRED_THRESHOLD_COLUMNS,
    StorySimilarityThresholdHistoryRow,
)
from idhazh.ledger import json_lines, keys, parquet
from idhazh.ledger.arrow_schema import ColumnType, columns_of
from idhazh.ledger.judge_contract import JudgeRowContext, admit_rows, describe_ledger
from idhazh.ledger.persist import file_columns, load_stored, persist, render_period
from idhazh.ledger.raw_files import settle_rows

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
    admitted_files: list[list[tuple[RowIdentity, dict[str, Any]]]] = []
    own = {column.name for column in declaration.columns}
    identity_only = set(RowIdentity.model_fields) - own
    for path in inputs:
        metadata, cells = parquet.read(path.read_bytes())
        envelope = envelope_from_metadata(metadata).validate_container(Format.PARQUET)
        # Verify the original full rows before removing even the explicitly named identity cells.
        assert hashlib.sha256(json_lines.rows_bytes(cells)).hexdigest() == envelope.content_sha256
        identities = [
            RowIdentity.model_validate({key: row.get(key) for key in RowIdentity.model_fields})
            for row in cells
        ]
        admitted = admit_rows(ledger, [
            (
                {key: value for key, value in row.items() if key not in identity_only},
                JudgeRowContext(
                    mode="stored", date=identity.covers, run_id=identity.run_id,
                    attempt=identity.attempt,
                ),
            )
            for row, identity in zip(cells, identities, strict=True)
        ])
        admitted_files.append(list(zip(identities, admitted, strict=True)))
    # The existing gardener chooses the winning file, then the first whole row of each key.
    # Apply its ranks to dictionaries, not generated Python classes or a Pydantic facade.
    ranks: dict[str, tuple[int, int]] = {}
    for position, rows in enumerate(admitted_files):
        for identity, _ in rows:
            rank = (identity.attempt, position)
            ranks[identity.unit_id] = max(ranks.get(identity.unit_id, rank), rank)
    winners: dict[tuple[str, ...], dict[str, Any]] = {}
    for position, rows in enumerate(admitted_files):
        for identity, row in rows:
            if ranks[identity.unit_id] == (identity.attempt, position):
                key = tuple(str(row[name]) for name in declaration.settle_key)
                winners.setdefault(key, identity.model_dump(mode="json") | row)
    native_cells = list(winners.values())
    expected_cells = [
        row.identity.model_dump(mode="json") | row.row.model_dump(mode="json")
        for row in baseline_rows
    ]
    for expected, actual in zip(expected_cells, native_cells, strict=True):
        for column in declaration.file_columns:
            assert actual[column.name] == expected[column.name], f"first differing column: {column.name}"
    assert json_lines.rows_bytes(native_cells) == json_lines.rows_bytes(expected_cells)
    first = envelope_from_metadata(parquet.read(inputs[0].read_bytes())[0])
    baseline = render_period(
        state, baseline_rows, model=model, ledger=ledger, period=Period.DAILY,
        covers=first.covers, identity=first.identity, built_from=len(inputs),
        fmt=Format.PARQUET, written_at_ms=first.written_at_ms,
    )
    metadata = parquet.read(baseline.data)[0]
    frozen = FileEnvelope.from_metadata(metadata)
    assert frozen.writer_version == parquet.engine_version()
    native = parquet.render(
        declaration.file_columns, native_cells,
        envelope=frozen.as_metadata(), compression=frozen.compression,
    )
    if native != baseline.data:
        start = next(
            (index for index, (left, right) in enumerate(zip(baseline.data, native, strict=False)) if left != right),
            min(len(baseline.data), len(native)),
        )
        pytest.fail(f"first differing byte range: [{start}, {start + 1})")
    return native, len(native_cells)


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
    old = model.model_validate(_fixture(name))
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
    first = persist(
        tmp_path, [old], ledger=ledger, covers=payload["date"], identity=writer, fmt=Format.PARQUET,
    )[0]
    second = persist(
        tmp_path, [current], ledger=ledger, covers=payload["date"],
        identity=writer.model_copy(update={"attempt": 2}), fmt=Format.PARQUET,
    )[0]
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
    _, count = replay_compact([first, second], ledger, model, tmp_path)
    assert count == 1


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
