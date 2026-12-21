"""Do the ledger files the site publishes carry the columns their row contracts declare?"""

from __future__ import annotations

import json
import subprocess
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

from idhazh.contracts.file_envelope import (
    FileEnvelope,
    Tier,
    envelope_from_metadata,
)
from idhazh.contracts.host_fingerprint import (
    HOST_FINGERPRINT_VERSION,
    HOST_HARDWARE_VERSION,
    HostFingerprintRow,
)
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import host_storage, keys, paths
from idhazh.ledger.arrow_schema import ColumnType, LogicalType
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration
from idhazh.ledger.keys import DoorContract
from idhazh.ledger.persist import (
    file_columns,
    load_registered_stored,
    load_stored,
    task_performance_file_columns,
)

_STATE_DIR: Final = "state"
_PARQUET_SUFFIX: Final = ".parquet"
_NO_COLUMN: Final = "<not declared>"
_REPACK_FIX: Final = (
    "give the contract a new version, CLAUDE.md section 11, or re-pack the file"
)
_ZERO_FILE_FIX: Final = "is --site-tree the built site?"
_PLANNER_VALIDATION_VERSION: Final = "2026-10-27"
_PLANNER_VALIDATION_CLI: Final = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "ledger-file-writer"
    / "src"
    / "planner-file-validation-cli.ts"
)


@dataclass(frozen=True, slots=True)
class _History:
    files: int = 0
    missing: frozenset[str] = field(default_factory=frozenset)
    extra: frozenset[str] = field(default_factory=frozenset)


@dataclass(frozen=True, slots=True)
class _Report:
    ledger: LedgerName
    files: int
    current: int
    history: dict[str, _History]


@dataclass(frozen=True, slots=True)
class _Fault:
    kind: str
    ledger: LedgerName
    path: Path | None
    file_stamp: str | None
    contract_stamp: str | None
    column: str
    file_type: str
    contract_type: str
    fix: str


def _relative(site_tree: Path, path: Path | None) -> str:
    if path is None:
        return "<no file>"
    try:
        return path.relative_to(site_tree).as_posix()
    except ValueError:
        return path.as_posix()


def _fault_line(site_tree: Path, fault: _Fault) -> str:
    return (
        f"published-columns FAIL {fault.kind} ledger={fault.ledger.value} "
        f"file={_relative(site_tree, fault.path)} file_schema={fault.file_stamp or _NO_COLUMN} "
        f"contract_schema={fault.contract_stamp or _NO_COLUMN} column={fault.column} "
        f"file_type={fault.file_type} contract_type={fault.contract_type}; fix: {fault.fix}"
    )


def _zero_file_line(site_tree: Path) -> str:
    return (
        "published-columns FAIL F0 "
        f"tree={site_tree.as_posix()} file_schema={_NO_COLUMN} "
        f"contract_schema={_NO_COLUMN} column={_NO_COLUMN} "
        f"file_type={_NO_COLUMN} contract_type={_NO_COLUMN}; fix: {_ZERO_FILE_FIX}"
    )


def _history_line(stamp: str, history: _History) -> str:
    missing = ", ".join(sorted(history.missing)) or "none"
    extra = ", ".join(sorted(history.extra)) or "none"
    return f"{stamp}: {history.files} file(s), missing [{missing}], extra [{extra}]"


def _report_line(report: _Report) -> str:
    history = "; ".join(
        _history_line(stamp, held) for stamp, held in sorted(report.history.items())
    )
    if not history:
        history = "none"
    return (
        f"published-columns {report.ledger.value}: checked {report.files} file(s), "
        f"current {report.current}, history {history}"
    )


def _parquet_files(site_tree: Path, ledger: LedgerName) -> list[Path]:
    folders = paths.door_folders(ledger)
    state = site_tree / _STATE_DIR
    files: list[Path] = []
    for tier in ("compact", "raw"):
        root = state.joinpath(tier, *folders)
        if root.exists():
            files.extend(path for path in root.rglob(f"*{_PARQUET_SUFFIX}") if path.is_file())
    return sorted(files)


def _add_history(
    history: dict[str, _History], stamp: str, *, missing: Iterable[str], extra: Iterable[str]
) -> None:
    held = history.get(stamp, _History())
    history[stamp] = _History(
        files=held.files + 1,
        missing=held.missing | frozenset(missing),
        extra=held.extra | frozenset(extra),
    )


def _contract_schema(
    model: DoorContract, *, envelope_version: str | None = None
) -> tuple[Any, dict[str, ColumnType | LogicalType]]:
    from idhazh.ledger import parquet

    columns = file_columns(model, envelope_version=envelope_version)
    return parquet.schema_of(columns), {column.name: column.type for column in columns}


def _matches_older_type(
    logical: ColumnType | LogicalType, expected: Any, actual: Any,
) -> bool:
    """Allow absent nullable children, not changed existing types, in an older file."""
    if expected.equals(actual):
        return True
    if isinstance(logical, ColumnType) or type(expected) is not type(actual):
        return False
    if logical.kind == "struct":
        stored = [actual.field(index) for index in range(actual.num_fields)]
        names = [field.name for field in stored]
        held = {field.name: field for field in stored}
        if names != [field.name for field in logical.fields if field.name in held]:
            return False
        for declared_field in logical.fields:
            if declared_field.name not in held:
                if not declared_field.nullable:
                    return False
                continue
            actual_field = held[declared_field.name]
            if actual_field.nullable != declared_field.nullable or not _matches_older_type(
                declared_field.type, expected.field(declared_field.name).type, actual_field.type,
            ):
                return False
        return True
    if logical.kind == "list":
        if logical.item_type is None:
            raise TypeError("Declared list has no item type")
        return bool(expected.value_field.nullable == actual.value_field.nullable) and (
            _matches_older_type(logical.item_type, expected.value_type, actual.value_type)
        )
    return False


def _check_file(
    *,
    site_tree: Path,
    path: Path,
    ledger: LedgerName,
    contract_stamp: str,
    model: DoorContract,
) -> tuple[FileEnvelope, Any, list[_Fault]]:
    from idhazh.ledger import parquet

    metadata, actual = parquet.read_footer_schema(path)
    envelope = envelope_from_metadata(metadata)
    expected, logical_types = _contract_schema(model, envelope_version=envelope.version)
    faults: list[_Fault] = []
    file_stamp = envelope.row_schema_version
    host = ledger is LedgerName.HOST_FINGERPRINT
    current_host = host and file_stamp in (HOST_HARDWARE_VERSION, HOST_FINGERPRINT_VERSION)
    if file_stamp > contract_stamp and not current_host:
        faults.append(
            _Fault(
                kind="F3",
                ledger=ledger,
                path=path,
                file_stamp=file_stamp,
                contract_stamp=HOST_HARDWARE_VERSION if host else contract_stamp,
                column=_NO_COLUMN,
                file_type=_NO_COLUMN,
                contract_type=_NO_COLUMN,
                fix="re-pack the file with this build or run a build at least as new",
            )
        )
        return envelope, actual, faults

    if isinstance(model, JudgeLedgerDeclaration):
        try:
            load_registered_stored([path], ledger=ledger, model=model)
        except ValueError:
            faults.append(_Fault(
                kind="F1", ledger=ledger, path=path, file_stamp=file_stamp,
                contract_stamp=contract_stamp, column="<judge row>",
                file_type="<invalid>", contract_type="verified native judge rows",
                fix="restore the original file or repack verified source rows",
            ))
        for name in sorted(set(expected.names) & set(actual.names)):
            if not expected.field(name).equals(actual.field(name)):
                faults.append(_Fault(
                    kind="F2", ledger=ledger, path=path, file_stamp=file_stamp,
                    contract_stamp=contract_stamp, column=name,
                    file_type=str(actual.field(name).type),
                    contract_type=str(expected.field(name).type), fix=_REPACK_FIX,
                ))
        return envelope, actual, faults

    if host:
        layout = host_storage.layout_for_footer(envelope, actual.names)
        if current_host or (envelope.tier is Tier.COMPACT and layout.legacy_cpu):
            columns = host_storage.columns_for(layout)
            expected = parquet.schema_of(columns)
            logical_types = {column.name: column.type for column in columns}
        if current_host:
            contract_stamp = file_stamp
    if ledger is LedgerName.TASK_PERFORMANCE and file_stamp == contract_stamp:
        columns = task_performance_file_columns(envelope, actual.names)
        expected = parquet.schema_of(columns)
        logical_types = {column.name: column.type for column in columns}
    expected_names = set(expected.names)
    actual_names = set(actual.names)
    missing = sorted(expected_names - actual_names)
    extra = sorted(actual_names - expected_names)
    if file_stamp == contract_stamp:
        for name in missing:
            faults.append(
                _Fault(
                    kind="F1",
                    ledger=ledger,
                    path=path,
                    file_stamp=file_stamp,
                    contract_stamp=contract_stamp,
                    column=name,
                    file_type=_NO_COLUMN,
                    contract_type=str(expected.field(name).type),
                    fix=_REPACK_FIX,
                )
            )
        for name in extra:
            faults.append(
                _Fault(
                    kind="F1",
                    ledger=ledger,
                    path=path,
                    file_stamp=file_stamp,
                    contract_stamp=contract_stamp,
                    column=name,
                    file_type=str(actual.field(name).type),
                    contract_type=_NO_COLUMN,
                    fix=_REPACK_FIX,
                )
            )
    for name in sorted(expected_names & actual_names):
        expected_type = expected.field(name).type
        actual_type = actual.field(name).type
        matches = (
            _matches_older_type(logical_types[name], expected_type, actual_type)
            if file_stamp < contract_stamp else expected_type.equals(actual_type)
        )
        if not matches:
            faults.append(
                _Fault(
                    kind="F2",
                    ledger=ledger,
                    path=path,
                    file_stamp=file_stamp,
                    contract_stamp=contract_stamp,
                    column=name,
                    file_type=str(actual.field(name).type),
                    contract_type=str(expected.field(name).type),
                    fix=_REPACK_FIX,
                )
            )
    if current_host and not faults:
        try:
            load_stored([path], model=HostFingerprintRow)
        except ValueError:
            faults.append(
                _Fault(
                    kind="F1", ledger=ledger, path=path, file_stamp=file_stamp,
                    contract_stamp=contract_stamp, column="<host row layout>",
                    file_type="<invalid>", contract_type="verified host rows",
                    fix="restore the original file or repack verified source rows",
                )
            )
    return envelope, actual, faults


def _validate_planner_files(
    site_tree: Path, inputs: Sequence[tuple[LedgerName, Path]]
) -> tuple[dict[LedgerName, int], list[_Fault]]:
    request = {
        "version": _PLANNER_VALIDATION_VERSION,
        "files": [
            {"ledger": ledger.value, "path": path.relative_to(site_tree).as_posix()}
            for ledger, path in inputs
        ],
    }
    completed = subprocess.run(
        ["bun", "run", str(_PLANNER_VALIDATION_CLI)],
        cwd=site_tree,
        input=json.dumps(request, separators=(",", ":")),
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(
            f"TypeScript planner-file validation exited with status {completed.returncode}"
        )
    try:
        result = json.loads(completed.stdout)
    except json.JSONDecodeError as refusal:
        raise ValueError("TypeScript planner-file validation returned invalid JSON") from refusal
    if (
        not isinstance(result, dict)
        or result.get("version") != _PLANNER_VALIDATION_VERSION
        or not isinstance(result.get("files"), list)
        or len(result["files"]) != len(inputs)
    ):
        raise ValueError("TypeScript planner-file validation returned a mismatched result")

    current: dict[LedgerName, int] = {}
    faults: list[_Fault] = []
    for (ledger, path), held in zip(inputs, result["files"], strict=True):
        relative = path.relative_to(site_tree).as_posix()
        if (
            not isinstance(held, dict)
            or held.get("ledger") != ledger.value
            or held.get("path") != relative
        ):
            raise ValueError("TypeScript planner-file validation returned a mismatched file")
        if held.get("status") == "valid":
            row_count = held.get("row_count")
            if type(row_count) is not int or row_count < 0 or held.get("reason") is not None:
                raise ValueError("TypeScript planner-file validation returned an invalid success")
            current[ledger] = current.get(ledger, 0) + 1
            continue
        reason = held.get("reason")
        if held.get("status") != "invalid" or reason not in {"missing", "invalid"} or (
            held.get("row_count") is not None
        ):
            raise ValueError("TypeScript planner-file validation returned an invalid refusal")
        faults.append(
            _Fault(
                kind="F5",
                ledger=ledger,
                path=path,
                file_stamp=None,
                contract_stamp=None,
                column=reason,
                file_type="<invalid>",
                contract_type="TypeScript planner row schema",
                fix="repair the file using the current TypeScript-owned planner contract",
            )
        )
    return current, faults


def check(site_tree: Path, published: Sequence[LedgerName]) -> int:
    """Print the published-column check result and return a process exit code.

    Guardrail 12: this reads only the site tree handed to `--site-tree`. The site
    build copies each published ledger only to the widest span the console can
    ask for, so the check's cost grows with that capped browser window and not
    with the repository's accumulated history.
    """
    site_tree = site_tree.resolve()
    faults: list[_Fault] = []
    reports: list[_Report] = []
    planner_inputs: list[tuple[LedgerName, Path]] = []
    contracted_ledgers = 0
    contracted_files = 0
    for ledger in published:
        files = _parquet_files(site_tree, ledger)
        if paths.is_planner_ledger(ledger):
            contracted_ledgers += 1
            contracted_files += len(files)
            planner_inputs.extend((ledger, path) for path in files)
            reports.append(_Report(ledger=ledger, files=len(files), current=0, history={}))
            continue
        try:
            model = keys.door_contract(ledger)
        except ValueError:
            faults.append(
                _Fault(
                    kind="F4",
                    ledger=ledger,
                    path=None,
                    file_stamp=None,
                    contract_stamp=None,
                    column=_NO_COLUMN,
                    file_type=_NO_COLUMN,
                    contract_type=_NO_COLUMN,
                    fix="add the ledger to the door table in idhazh/ledger/keys.py",
                )
            )
            continue
        contracted_ledgers += 1
        expected, _ = _contract_schema(model)
        contract_stamp = (
            model.schema_version if isinstance(model, JudgeLedgerDeclaration)
            else model.schema_version()
        )
        current = 0
        history: dict[str, _History] = {}
        contracted_files += len(files)
        for path in files:
            envelope, actual, file_faults = _check_file(
                site_tree=site_tree,
                path=path,
                ledger=ledger,
                contract_stamp=contract_stamp,
                model=model,
            )
            faults.extend(file_faults)
            missing = sorted(set(expected.names) - set(actual.names))
            extra = sorted(set(actual.names) - set(expected.names))
            if ledger is LedgerName.HOST_FINGERPRINT and not file_faults and (
                envelope.row_schema_version == HOST_HARDWARE_VERSION
                or (
                    envelope.row_schema_version == contract_stamp
                    and envelope.tier is Tier.COMPACT
                    and host_storage.layout_for_footer(envelope, actual.names).legacy_cpu
                )
            ):
                current += 1
            elif envelope.row_schema_version == contract_stamp and (
                (not missing and not extra)
                or (ledger is LedgerName.TASK_PERFORMANCE and not file_faults)
            ):
                current += 1
            elif envelope.row_schema_version < contract_stamp or (
                envelope.version < FileEnvelope.schema_version() and (missing or extra)
            ):
                _add_history(
                    history, envelope.row_schema_version, missing=missing, extra=extra
                )
        reports.append(_Report(ledger=ledger, files=len(files), current=current, history=history))

    if planner_inputs:
        planner_current, planner_faults = _validate_planner_files(site_tree, planner_inputs)
        faults.extend(planner_faults)
        reports = [
            _Report(
                ledger=report.ledger,
                files=report.files,
                current=planner_current.get(report.ledger, 0)
                if paths.is_planner_ledger(report.ledger)
                else report.current,
                history=report.history,
            )
            for report in reports
        ]
    zero_file_fault = contracted_ledgers > 0 and contracted_files == 0
    if faults or zero_file_fault:
        if zero_file_fault:
            print(_zero_file_line(site_tree))
        for fault in faults:
            print(_fault_line(site_tree, fault))
        return 1
    for report in reports:
        print(_report_line(report))
    return 0
