"""Does the frontend's hand copy of the compact index still say what the contract says?

`frontend/src/lib/data/compact-index.ts` types `CompactEntry` and `CompactIndex`
by hand and carries the stamp it reads, because the query door runs in a browser
that cannot import a Pydantic model. This holds that copy in step: each shape's
field set, each field's TypeScript type and their order, the stamp against
`CompactIndex.schema_version()`, the periods against `Period`, and the entry
states against `EntryState`. It also
holds two names the door carries beside the copy: the cell it filters days on is
the ledger's own date cell, and
the four faults it names a missing file with are the backend's `LedgerFault`, in
the same order, so the gardener's logs say what the console says.

The expected types are computed from `CompactIndex.json_schema()` by the narrow
mapper below, which covers the node kinds these two shapes use and refuses every
other kind by name - so a field declared with a shape the mapper has not met
fails here rather than passing unchecked.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT, read_text

from idhazh.contracts.file_envelope import Period
from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.contracts.ledger_index import CompactIndex, CoverageState, EntryState
from idhazh.contracts.live_index import LiveIndex
from idhazh.ledger.keys import DATE_CELL

pytestmark = pytest.mark.contract

DOOR: Final[Path] = REPO_ROOT / "frontend" / "src" / "lib" / "data"
COPY: Final[Path] = DOOR / "compact-index.ts"
LIVE_COPY: Final[Path] = DOOR / "live-index.ts"

SCALARS: Final[dict[str, str]] = {
    "string": "string",
    "integer": "number",
    "number": "number",
    "boolean": "boolean",
    "null": "null",
}

_DEF_PREFIX: Final = "#/$defs/"
_CELL = re.compile(r"^\t(?P<name>[A-Za-z_][A-Za-z0-9_]*)(?P<mark>\??): (?P<type>[^;]+);$")


def ts_type(node: dict[str, Any]) -> str:
    """The TypeScript one schema node describes, for the kinds these shapes use."""
    ref = node.get("$ref")
    if isinstance(ref, str) and ref.startswith(_DEF_PREFIX):
        return ref[len(_DEF_PREFIX) :]
    for key in ("anyOf", "allOf"):
        branches = node.get(key)
        if isinstance(branches, list):
            parts: list[str] = []
            for branch in branches:
                part = ts_type(branch)
                if part not in parts:
                    parts.append(part)
            return " | ".join(parts)
    kind = node.get("type")
    if kind == "array" and isinstance(node.get("items"), dict):
        return f"{ts_type(node['items'])}[]"
    if kind == "object" and isinstance(node.get("additionalProperties"), dict):
        key_node = node.get("propertyNames")
        key_type = ts_type(key_node) if isinstance(key_node, dict) else "string"
        return f"Record<{key_type}, {ts_type(node['additionalProperties'])}>"
    if isinstance(kind, str) and kind in SCALARS:
        return SCALARS[kind]
    raise AssertionError(
        f"this check cannot read the schema node {node!r}. It covers a $ref, an anyOf, an "
        f"array, a Record map and the scalars {sorted(SCALARS)}; widen it in the same change "
        "that adds the field, or the frontend copy is unchecked for that field."
    )


def contract_cells(schema: dict[str, Any]) -> dict[str, str]:
    """Each field of one schema object, as the TypeScript line that states it."""
    required = set(schema.get("required", []))
    return {
        name: f"{name}{'' if name in required else '?'}: {ts_type(node)}"
        for name, node in schema["properties"].items()
    }


def copied_cells(text: str, interface: str, where: Path = COPY) -> dict[str, str]:
    """Each field one hand-written TypeScript interface declares."""
    _, opened, rest = text.partition(f"export interface {interface} {{\n")
    assert opened, f"{where.name} no longer declares an interface {interface}"
    body, closed, _ = rest.partition("\n}")
    assert closed, f"{where.name} leaves {interface} unclosed"
    cells: dict[str, str] = {}
    for line in body.split("\n"):
        found = _CELL.match(line)
        assert found, f"{where.name} declares a field this check cannot read: {line!r}"
        cells[found["name"]] = f"{found['name']}{found['mark']}: {found['type']}"
    return cells


def constant(text: str, name: str, where: Path) -> str:
    """The single-quoted value of one exported TypeScript string constant."""
    found = re.search(rf"^export const {name} = '([^']*)';$", text, re.MULTILINE)
    assert found, f"{where.name} no longer exports {name} as one quoted string"
    return found[1]


def constant_list(text: str, name: str, where: Path) -> list[str]:
    """The values of one exported TypeScript list of quoted strings, in order."""
    found = re.search(rf"^export const {name} = \[([^\]]*)\] as const;$", text, re.MULTILINE)
    assert found, f"{where.name} no longer exports {name} as a list of quoted strings"
    return re.findall(r"'([^']*)'", found[1])


def schemas() -> dict[str, dict[str, Any]]:
    """The index and both record shapes from its own definitions."""
    index = CompactIndex.json_schema()
    return {
        "CompactIndex": index,
        "CompactEntry": index["$defs"]["CompactEntry"],
        "CompactCoverage": index["$defs"]["CompactCoverage"],
    }


def live_schemas() -> dict[str, dict[str, Any]]:
    """The live telemetry index and its record shapes from its own definitions."""
    index = LiveIndex.json_schema()
    return {
        "LiveIndex": index,
        "LiveLedgerRecord": index["$defs"]["LiveLedgerRecord"],
        "LiveDayEntry": index["$defs"]["LiveDayEntry"],
    }


@pytest.mark.parametrize("interface", ["CompactIndex", "CompactEntry", "CompactCoverage"])
def test_the_copy_names_every_field_with_the_contract_s_type_in_its_order(interface: str) -> None:
    """No field more, none fewer, none retyped, none moved."""
    theirs = copied_cells(read_text(COPY), interface, COPY)
    ours = contract_cells(schemas()[interface])
    assert list(theirs.items()) == list(ours.items()), (
        f"{COPY.name} copies {interface} as {list(theirs.values())}, "
        f"and the contract declares {list(ours.values())}"
    )


@pytest.mark.parametrize("interface", ["LiveIndex", "LiveLedgerRecord", "LiveDayEntry"])
def test_the_live_copy_names_every_field_with_the_contract_s_type_in_its_order(
    interface: str,
) -> None:
    """No field more, none fewer, none retyped, none moved in live-index.ts."""
    theirs = copied_cells(read_text(LIVE_COPY), interface, LIVE_COPY)
    ours = contract_cells(live_schemas()[interface])
    assert list(theirs.items()) == list(ours.items()), (
        f"{LIVE_COPY.name} copies {interface} as {list(theirs.values())}, "
        f"and the contract declares {list(ours.values())}"
    )


def test_the_stamp_the_door_reads_is_the_one_the_contract_declares() -> None:
    """A stamp one day behind would refuse every index the gardener writes as newer."""
    stamp = constant(read_text(COPY), "COMPACT_INDEX_STAMP", COPY)
    assert stamp == CompactIndex.schema_version(), (
        f"{COPY.name} reads compact indexes stamped {stamp} or older, and the contract is at "
        f"{CompactIndex.schema_version()}"
    )


def test_the_live_stamp_the_door_reads_is_the_one_the_contract_declares() -> None:
    """A live stamp behind the contract would refuse every published live snapshot."""
    stamp = constant(read_text(LIVE_COPY), "LIVE_INDEX_STAMP", LIVE_COPY)
    assert stamp == LiveIndex.schema_version(), (
        f"{LIVE_COPY.name} reads live indexes stamped {stamp}, and the contract is at "
        f"{LiveIndex.schema_version()}"
    )


def test_the_periods_are_the_contract_s_own() -> None:
    """A period is also a directory name, so a misspelt one addresses nothing."""
    assert constant_list(read_text(COPY), "COMPACT_PERIODS", COPY) == [p.value for p in Period]


def test_the_entry_states_are_the_contract_s_own() -> None:
    """The door fetches a file only for a packed entry, so a misspelt state hides a period."""
    states = constant_list(read_text(COPY), "ENTRY_STATES", COPY)
    assert states == [state.value for state in EntryState], (
        f"{COPY.name} names the entry states {states} and EntryState in "
        f"backend/idhazh/contracts/ledger_index.py names {[state.value for state in EntryState]}"
    )
    assert constant_list(read_text(COPY), "COVERAGE_STATES", COPY) == [
        state.value for state in CoverageState
    ]


def test_every_ledger_the_door_may_query_is_a_ledger() -> None:
    """The frontend accepts names as strings and validates them against its catalog."""
    shapes = DOOR / "slice-shapes.ts"
    source = read_text(shapes)
    assert "export type LedgerName = string;" in source
    assert "LEDGER_NAMES" not in source
    assert "LEDGER_FOLDERS" not in source


def test_the_door_filters_days_on_the_ledger_s_own_date_cell() -> None:
    """Every compacted row carries its UTC day in one cell, and the door filters on that cell."""
    query = DOOR / "slice-query.ts"
    assert constant(read_text(query), "DATE_COLUMN", query) == DATE_CELL


def test_the_four_missing_file_faults_are_one_list_on_both_sides() -> None:
    """The door names a missing file with these words, and the gardener's logs with the same."""
    shapes = DOOR / "slice-shapes.ts"
    names = constant_list(read_text(shapes), "LEDGER_FAULTS", shapes)
    assert names == [fault.value for fault in LedgerFault], (
        f"{shapes.name} names the faults {names} and LedgerFault in "
        f"backend/idhazh/contracts/ledger_fault.py names {[fault.value for fault in LedgerFault]}"
    )
