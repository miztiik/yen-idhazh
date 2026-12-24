"""Does the native fingerprint's completed file match its receipt and its writer?"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh import ledger
from idhazh.contracts.file_envelope import FileEnvelope, Format, RowIdentity, Tier, WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger.filenames import file_id, unit_id
from idhazh.publication_paths import IntegrityError, safe_file
from idhazh.telemetry import machine_api

HOST: Final = LedgerName.HOST_FINGERPRINT
STATE = Path(ledger.STATE_DIRNAME)
NATIVE_PARQUET = "idhazh_typescript.ledger.parquet"


def verified_raw(
    root: Path, relative: str, data: bytes, *, date: str, identity: WriterIdentity,
) -> tuple[FileEnvelope, list[dict[str, object]]]:
    """Verify the exact named Parquet's envelope, row digest and writer."""
    from idhazh.ledger import json_lines, parquet

    meta, rows = parquet.read(data)
    envelope = FileEnvelope.from_metadata(meta).validate_container(Format.PARQUET)
    expected_unit = unit_id(
        ledger=HOST, covers=date, run_id=identity.run_id, job=identity.job,
        pipeline_name=identity.pipeline_name, task_name=identity.task_name,
        shard=identity.shard, producer=identity.producer,
    )
    expected_file = file_id(
        unit=expected_unit, attempt=identity.attempt, written_at_ms=envelope.written_at_ms,
    )
    want = ledger.raw_path(root, HOST, date, expected_file).relative_to(root).as_posix()
    if (
        relative != want or envelope.tier is not Tier.RAW or envelope.ledger != HOST
        or envelope.covers != date or envelope.identity != identity
        or envelope.unit_id != expected_unit or envelope.file_id != expected_file
        or len(rows) != 1
        or hashlib.sha256(json_lines.rows_bytes(rows)).hexdigest() != envelope.content_sha256
    ):
        raise IntegrityError(
            "completed raw file does not match its exact path or writer", (relative,),
        )
    return envelope, rows


@dataclass(frozen=True, slots=True)
class ExpectedFile:
    """Admitted work, determined without reading an artifact or a receipt."""

    writer: WriterIdentity
    date: str


@dataclass(frozen=True, slots=True)
class VerifiedFile:
    data: bytes
    envelope: FileEnvelope
    row: HostHardwareRow


def verified_reading(
    path: str, data: bytes, *, date: str, identity: WriterIdentity,
) -> tuple[FileEnvelope, HostHardwareRow]:
    envelope, (cells,) = verified_raw(STATE, path, data, date=date, identity=identity)
    row = HostHardwareRow.model_validate({
        key: value for key, value in cells.items()
        if key not in RowIdentity.model_fields or key in HostHardwareRow.model_fields
    })
    stamped = RowIdentity.model_validate({key: cells.get(key) for key in RowIdentity.model_fields})
    if (
        row.version != envelope.row_schema_version
        or (row.date, row.run_id, row.pipeline_name, row.task_name, row.shard) != (
            date, identity.run_id, identity.pipeline_name, identity.task_name, identity.shard,
        )
        or stamped != RowIdentity(
            ledger=HOST, covers=date, unit_id=str(envelope.unit_id), run_id=identity.run_id,
            attempt=identity.attempt, job=identity.job, shard=identity.shard,
            pipeline_name=identity.pipeline_name, task_name=identity.task_name,
        )
    ):
        raise IntegrityError("completed row does not match its recorded task", (path,))
    if row.job != identity.job or envelope.writer != NATIVE_PARQUET:
        raise IntegrityError("hardware capture is not from the native runner", (path,))
    return envelope, row


def verify_capture(
    state: Path, response: machine_api.Captured, expected: ExpectedFile,
) -> VerifiedFile:
    (receipt,) = response.files
    relative = ledger.raw_path(
        STATE, HOST, expected.date, receipt.file_id,
    ).relative_to(STATE).as_posix()
    if receipt.path != relative or receipt.covers != expected.date:
        raise IntegrityError("native fingerprint receipt is outside its exact raw path")
    data = safe_file(state, relative, exists=True).read_bytes()
    envelope, row = verified_reading(relative, data, date=expected.date, identity=expected.writer)
    if (
        row != response.row or str(envelope.unit_id) != receipt.unit_id
        or envelope.content_sha256 != receipt.content_sha256
    ):
        raise IntegrityError("native fingerprint receipt does not match the completed file")
    return VerifiedFile(data, envelope, row)
