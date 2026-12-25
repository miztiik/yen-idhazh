"""Verify original judge files before native admission can normalize any contract cells."""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from idhazh.contracts.file_envelope import RowIdentity, Tier
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import filenames, json_lines
from idhazh.ledger.judge_contract import JudgeRowContext, admit_rows, describe_ledger
from idhazh.ledger.persist import StoredRow, _inside, _opened, _unit


def load_judge_stored(
    paths: Sequence[Path], *, ledger: LedgerName,
) -> list[StoredRow[dict[str, Any]]]:
    """Read one bounded set of files, preserving identity and strict historical admission."""
    declaration = describe_ledger(ledger)
    identity_only = set(RowIdentity.model_fields) - {
        column.name for column in declaration.columns
    }
    held: list[StoredRow[dict[str, Any]]] = []
    for path in paths:
        envelope, cells, _schema = _opened(path)
        if (
            envelope.ledger is not ledger
            or envelope.row_schema_version > declaration.schema_version
        ):
            raise ValueError(f"{path.name}: judge file names another ledger or a newer schema")
        if hashlib.sha256(json_lines.rows_bytes(cells)).hexdigest() != envelope.content_sha256:
            raise ValueError(f"{path.name}: judge file does not match its original content digest")
        writer = envelope.identity
        unit = _unit(ledger, envelope.covers, writer)
        file = filenames.file_id(
            unit=unit, attempt=writer.attempt, written_at_ms=envelope.written_at_ms,
        )
        if (envelope.unit_id, envelope.file_id) != (unit, file):
            raise ValueError(f"{path.name}: judge file identity differs from its writer")
        if envelope.tier is Tier.RAW and path.stem != str(file):
            raise ValueError(f"{path.name}: judge raw filename differs from its identity")
        try:
            identities = [
                RowIdentity.model_validate({key: row.get(key) for key in RowIdentity.model_fields})
                for row in cells
            ]
        except ValidationError:
            raise ValueError(f"{path.name}: judge row identity is invalid") from None
        for row, identity in zip(cells, identities, strict=True):
            if identity.ledger is not ledger or not _inside(identity.covers, envelope.covers):
                raise ValueError(f"{path.name}: judge row is outside its original period")
            if row.get("date") != identity.covers:
                raise ValueError(f"{path.name}: judge row date differs from its stored identity")
            expected = RowIdentity(
                ledger=ledger, covers=envelope.covers, unit_id=str(unit),
                run_id=writer.run_id, attempt=writer.attempt, job=writer.job, shard=writer.shard,
                pipeline_name=writer.pipeline_name, task_name=writer.task_name,
            ) if envelope.tier is Tier.RAW else None
            # The contract owns the single physical run_id cell; the envelope owns filing identity.
            if expected is not None and identity.model_dump(exclude={"run_id"}) != (
                expected.model_dump(exclude={"run_id"})
            ):
                raise ValueError(f"{path.name}: judge row identity differs from its raw writer")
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
        held.extend(
            StoredRow(identity=identity, row=row)
            for identity, row in zip(identities, admitted, strict=True)
        )
    return held
