"""Describe and validate the two native judge rows through one fixed TypeScript command."""

from __future__ import annotations

import json
import logging
import subprocess
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from idhazh.contracts.base import DateStamp, RunId
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger.arrow_schema import Column, ColumnType

JudgeLedger = Literal["pair-verdicts", "threshold-history"]
_BRIDGE_VERSION: Final = "2026-12-21"
_CLI: Final = (
    Path(__file__).resolve().parents[3]
    / "packages" / "ledger-file-writer" / "src" / "judge-ledger-contract-cli.ts"
)
_LOG: Final = logging.getLogger(__name__)


class _WireModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class JudgeRowContext(_WireModel):
    """The original stored row's attempt, or the current writer's attempt."""

    mode: Literal["stored", "write"]
    date: DateStamp
    run_id: RunId
    attempt: int = Field(ge=1)


class _Scalar(_WireModel):
    kind: Literal["scalar"]
    scalar: Literal["string", "int64", "float64", "bool"]
    nullable: bool


class _Column(_WireModel):
    name: str
    type: _Scalar
    nullable: bool

    def column(self) -> Column:
        if self.nullable != self.type.nullable:
            raise ValueError("judge contract column has inconsistent nullability")
        return Column(self.name, ColumnType(self.type.scalar), self.nullable)


class _Response(_WireModel):
    version: Literal["2026-12-21"]
    ledger: JudgeLedger


class _Description(_Response):
    operation: Literal["describe"]
    schema_stem: str
    schema_version: DateStamp
    json_schema: dict[str, Any] = Field(alias="schema")
    columns: list[_Column]
    file_columns: list[_Column]
    settle_key: list[str]


class _Admitted(_Response):
    operation: Literal["admit"]
    rows: list[dict[str, Any]]


class _StoredFeedbackWarning(_WireModel):
    stage: Literal["review-thresholds"]
    reason: Literal["invalid_stored_judge_feedback"]
    date: DateStamp
    run_id: RunId
    attempt: int = Field(ge=1)


@dataclass(frozen=True, slots=True)
class JudgeLedgerDeclaration:
    """Native row metadata and ordered scalar columns, ready for the Python renderer."""

    schema_stem: str
    schema_version: str
    json_schema: Mapping[str, Any]
    columns: tuple[Column, ...]
    file_columns: tuple[Column, ...]
    settle_key: tuple[str, ...]


def _ledger(value: LedgerName | str) -> JudgeLedger:
    if value == "pair-verdicts":
        return "pair-verdicts"
    if value == "threshold-history":
        return "threshold-history"
    raise ValueError("native judge contracts cover only pair-verdicts and threshold-history")


def _command(request: Mapping[str, Any]) -> Any:
    completed = subprocess.run(
        ["bun", "run", str(_CLI)],
        cwd=_CLI.parents[3],
        input=json.dumps({"version": _BRIDGE_VERSION, **request}, separators=(",", ":")),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if completed.returncode != 0:
        _LOG.error("native judge contract refused request status=%s", completed.returncode)
        raise ValueError("native judge contract refused request")
    # Only the closed warning protocol may cross stderr, never model or validator text.
    for line in completed.stderr.splitlines():
        try:
            diagnostic = _StoredFeedbackWarning.model_validate_json(line)
        except ValidationError:
            raise ValueError("native judge contract returned an invalid diagnostic") from None
        _LOG.warning(
            "threshold-history ignored invalid judge_feedback date=%s run=%s attempt=%s",
            diagnostic.date, diagnostic.run_id, diagnostic.attempt,
        )
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as refusal:
        raise ValueError("native judge contract returned invalid JSON") from refusal


@cache
def describe_ledger(
    ledger: LedgerName | str, *, envelope_version: str | None = None,
) -> JudgeLedgerDeclaration:
    """Derive columns from the concrete native object, never from row values or a projection."""
    which = _ledger(ledger)
    request: dict[str, Any] = {"operation": "describe", "ledger": which}
    if envelope_version is not None:
        request["envelope_version"] = envelope_version
    result = _Description.model_validate(_command(request))
    if result.ledger != which:
        raise ValueError("native judge description returned another ledger")
    columns = tuple(column.column() for column in result.columns)
    file_columns = tuple(column.column() for column in result.file_columns)
    if (
        len({column.name for column in file_columns}) != len(file_columns)
        or file_columns[:len(columns)] != columns
        or not set(result.settle_key).issubset(column.name for column in columns)
    ):
        raise ValueError("native judge description returned inconsistent columns")
    return JudgeLedgerDeclaration(
        result.schema_stem, result.schema_version, result.json_schema,
        columns, file_columns, tuple(result.settle_key),
    )


def admit_rows(
    ledger: LedgerName | str,
    rows: Sequence[tuple[Mapping[str, Any], JudgeRowContext]],
) -> list[dict[str, Any]]:
    """Admit one bounded batch of contract cells after the caller verifies stored file integrity.

    Stored callers must check the original digest and identity before removing only
    identity cells. This command drops only explicitly named retired threshold cells.
    """
    which = _ledger(ledger)
    result = _Admitted.model_validate(_command({
        "operation": "admit",
        "ledger": which,
        "rows": [
            {"row": dict(row), "context": context.model_dump(mode="json")}
            for row, context in rows
        ],
    }))
    if result.ledger != which or len(result.rows) != len(rows):
        raise ValueError("native judge admission returned a mismatched batch")
    # JSON has one number type; restore declared float cells before Python's canonical digest.
    floating = [
        column.name for column in describe_ledger(which).columns
        if column.type is ColumnType.FLOAT64
    ]
    for row in result.rows:
        for name in floating:
            if row.get(name) is not None:
                row[name] = float(row[name])
    return result.rows
