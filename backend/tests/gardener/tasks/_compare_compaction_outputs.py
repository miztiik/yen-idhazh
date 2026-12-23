"""Does a file the TypeScript compaction wrote say the same as the file the Python one wrote?

The two engines may differ only in what the engine decides: a footer's writer
cells, the name a list's child takes, and each file's size and digest in an index.
A difference names the path and the cells, never a row's values: rows hold fetched
text, which is data and is never printed.

Temporary: it is deleted with the Python compaction when the TypeScript one takes
it over.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any, Final

from idhazh import ledger
from idhazh.contracts.ledger_index import CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import parquet

ENGINE_CELLS: Final = ("written_at_ms", "file_id", "writer", "writer_version")
#: A feed-health-state footer also says when the file was written, which each side's own clock decides.
PLANNER_ENGINE_CELLS: Final = (*ENGINE_CELLS, "updated_at")
#: The TypeScript run-shards contract declares its two settlement columns itself, so there
#: they come before the identity cells; Python writes them after. The TypeScript
#: harvest-corpus-runs contract declares its cells in the order its producer writes raw
#: files in, which is not the order of the Python contract.
COLUMN_ORDER_DIFFERS: Final = frozenset({LedgerName.RUN_SHARDS, LedgerName.HARVEST_CORPUS_RUNS})


def sort_pass_paths(payload: Mapping[str, Any]) -> dict[str, Any]:
    """A pass with its paths sorted: the two engines may list one period's files in either order."""
    return {**payload, "written": sorted(payload["written"]), "taken": sorted(payload["taken"])}


def compare_written(
    which: LedgerName, path: str, python_root: Path, typescript_root: Path
) -> list[str]:
    """Every way the two files at one repository path differ, when both wakes wrote it.

    An index lists the same periods, a compact Parquet file holds the same rows, and any
    other file is a move, so its bytes are the same.
    """
    python, typescript = python_root / path, typescript_root / path
    missing = [
        side
        for side, held in (("Python", python), ("TypeScript", typescript))
        if not held.is_file()
    ]
    if missing:
        return [f"{path}: no file on the {' or the '.join(missing)} side"]
    if path.endswith(".json"):
        return _compare_index(path, python, typescript)
    if path.startswith(f"{ledger.STATE_DIRNAME}/compact/"):
        return _compare_compact(which, path, python, typescript)
    if typescript.read_bytes() != python.read_bytes():
        return [f"{path}: a moved file's bytes differ"]
    return []


def _compare_index(path: str, python: Path, typescript: Path) -> list[str]:
    wrote = typescript.read_bytes()
    faults = []
    if CompactIndex.model_validate_json(wrote).to_json().encode("utf-8") != wrote:
        faults.append(f"{path}: the TypeScript index is not in its canonical form")
    if _drop_engine_cells(wrote) != _drop_engine_cells(python.read_bytes()):
        faults.append(f"{path}: the indexes list different periods")
    return faults


def _drop_engine_cells(data: bytes) -> dict[str, Any]:
    """An index with no cell the engine that wrote its files moves: their sizes and digests."""
    held = CompactIndex.model_validate_json(data).model_dump(mode="json")
    for entry in held["entries"]:
        del entry["bytes"]
        entry.pop("file_sha256", None)
    return held


def _compare_compact(which: LedgerName, path: str, python: Path, typescript: Path) -> list[str]:
    faults = []
    envelopes = [_read_envelope_cells(which, side) for side in (typescript, python)]
    cells = _name_differing_cells(envelopes[0], envelopes[1])
    if cells:
        faults.append(f"{path}: footer cells differ: {cells}")

    (ts_columns, ts_rows), (py_columns, py_rows) = _read_table(typescript), _read_table(python)
    if which in COLUMN_ORDER_DIFFERS:
        ts_columns, py_columns = sorted(ts_columns), sorted(py_columns)
    if ts_columns != py_columns:
        names = sorted({name for name, _ in set(ts_columns) ^ set(py_columns)}) or ["their order"]
        faults.append(f"{path}: columns differ: {names}")
    if len(ts_rows) != len(py_rows):
        faults.append(f"{path}: {len(ts_rows)} TypeScript rows against {len(py_rows)} Python rows")
    else:
        for number, (ours, theirs) in enumerate(zip(ts_rows, py_rows, strict=True)):
            if ours != theirs:
                cells = _name_differing_cells(ours, theirs)
                faults.append(f"{path}: row {number} differs in {cells}")
                break

    # The ledger door reads no planner ledger; their rows are compared as columns above.
    if ledger.paths.is_planner_ledger(which):
        return faults
    model = ledger.door_contract(which)
    read = [
        ledger.load_registered_stored([side], ledger=which, model=model)
        for side in (typescript, python)
    ]
    if read[0] != read[1]:
        faults.append(f"{path}: the ledger door reads different rows from the two files")
    return faults


def _read_envelope_cells(which: LedgerName, path: Path) -> dict[str, Any]:
    if ledger.paths.is_planner_ledger(which):
        # The ledger door refuses planner files, so their footer cells are compared as written.
        metadata, _ = parquet.read_footer(path)
        return {
            key.decode(): value.decode()
            for key, value in metadata.items()
            if key.decode() not in PLANNER_ENGINE_CELLS
        }
    held = ledger.read_envelope(path).model_dump(mode="json")
    for cell in ENGINE_CELLS:
        del held[cell]
    return held


def _read_table(path: Path) -> tuple[list[tuple[str, str]], list[dict[str, Any]]]:
    _, rows, schema = parquet.read_with_schema(path.read_bytes())
    columns = [(column.name, _name_type(str(column.type))) for column in schema]
    return columns, rows


def _name_type(kind: str) -> str:
    """A column's type as both engines mean it: they name a list's child differently."""
    return kind.replace("element:", "item:")


def _name_differing_cells(ours: Mapping[str, Any], theirs: Mapping[str, Any]) -> list[str]:
    return sorted(
        cell
        for cell in ours.keys() | theirs.keys()
        if cell not in ours or cell not in theirs or ours[cell] != theirs[cell]
    )
