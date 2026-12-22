"""Do the TypeScript row contracts of Python-owned ledgers keep the model's physical columns and rules?

Python owns every row checked here. TypeScript code reads and rewrites these rows with hand
copies in `packages/common-contracts`, so a copy that lists a column differently, or accepts a
row the model refuses, would change committed data without a word. Two things are held in step:

- the physical columns (name, order, logical type, nullability) the TypeScript writer derives from
  a copy, against `idhazh.ledger.persist.file_columns`; and
- one shared accept/reject case table per new copy, run through Pydantic and Zod, because a
  cross-field rule is invisible to a JSON Schema. The table lives with the copies, in
  `packages/common-contracts/test/ledger-row-cases.ts`, so the TypeScript gate checks it too.

A ledger is one `ParityEntry`. A difference that is real today is a named `ColumnDifferences` entry
with its reason, and the test fails both when a new difference appears and when a named one is fixed.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, cast

import pytest
from contracts.test_native_typescript_bindings import normalized_shape
from pydantic import ValidationError
from support.paths import REPO_ROOT

from idhazh.contracts.base import Contract
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain, LedgersConfig
from idhazh.ledger import keys
from idhazh.ledger.arrow_schema import ColumnType, LogicalType
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration
from idhazh.ledger.persist import file_columns

pytestmark = pytest.mark.contract

type Shape = dict[str, Any]

COMMON_CONTRACTS: Final = REPO_ROOT / "packages" / "common-contracts"
LEDGER_FILE_WRITER: Final = REPO_ROOT / "packages" / "ledger-file-writer"


@dataclass(frozen=True, slots=True)
class OrderDifference:
    """The columns both sides have sit in another order, and this is the TypeScript order."""

    reason: str
    typescript_order: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class ShapeDifference:
    """A column both sides have, and the exact column TypeScript derives instead of Python's."""

    reason: str
    typescript: Shape


@dataclass(frozen=True, slots=True)
class ColumnDifferences:
    """Every way one ledger's TypeScript columns differ from Python's, each with its reason.

    `shape` names a column both sides have whose type or nullability differs, and `only_python` and
    `only_typescript` name a column one side lacks. Empty means the two column lists are equal.
    """

    shape: Mapping[str, ShapeDifference] = field(default_factory=dict)
    only_python: Mapping[str, str] = field(default_factory=dict)
    only_typescript: Mapping[str, str] = field(default_factory=dict)
    order: OrderDifference | None = None


@dataclass(frozen=True, slots=True)
class ParityEntry:
    """One ledger whose Pydantic model and TypeScript contract object are both in `common-contracts`."""

    ledger: LedgerName
    typescript_export: str
    shared_cases: bool = False
    differences: ColumnDifferences = field(default_factory=ColumnDifferences)


def _list_of_strings(name: str, *, item_nullable: bool) -> Shape:
    """A non-null column holding a list of strings, whose items are or are not nullable."""
    item = {"kind": "scalar", "nullable": item_nullable, "scalar": "string"}
    return {
        "name": name, "nullable": False,
        "type": {"kind": "list", "nullable": False, "itemNullable": item_nullable, "itemType": item},
    }


#: The ledgers held today. Adding a ledger is one entry here; its TypeScript contract object must be
#: exported by `@idhazh/common-contracts`, and a ledger with a new copy also names its case table in
#: `packages/common-contracts/test/ledger-row-cases.ts` and sets `shared_cases`.
ENTRIES: Final[tuple[ParityEntry, ...]] = (
    ParityEntry(LedgerName("seen"), "SeenRowContract", shared_cases=True),
    ParityEntry(
        LedgerName("feed-retirements"), "FeedRetirementRowContract", shared_cases=True,
        differences=ColumnDifferences(shape={
            name: ShapeDifference(
                "Python's flat string list is Arrow's default, whose items may be null; the "
                "TypeScript list built from z.array(z.string()) has non-null items",
                _list_of_strings(name, item_nullable=False),
            )
            for name in ("evidence_run_ids", "evidence_dates")
        }),
    ),
    ParityEntry(LedgerName("item-health-summary"), "ItemHealthSummaryRowContract", shared_cases=True),
    ParityEntry(LedgerName("visual-prunes"), "VisualPruneRowContract", shared_cases=True),
    ParityEntry(LedgerName("counterfactual-scores"), "CounterfactualScoreRowContract", shared_cases=True),
    ParityEntry(LedgerName("pages-publications"), "PagesPublicationRowContract", shared_cases=True),
    ParityEntry(LedgerName("live-telemetry-runs"), "LiveTelemetryRunRowContract", shared_cases=True),
    ParityEntry(LedgerName("published"), "StrictPublishedRowContract", shared_cases=True),
    ParityEntry(LedgerName("feed-health"), "FeedHealthRowContract"),
    ParityEntry(LedgerName("item-health"), "ItemHealthRowContract"),
    ParityEntry(LedgerName("summary-quality-evals"), "EvalRowContract"),
    ParityEntry(LedgerName("visual-design-attempts"), "VisualAttemptRowContract"),
    ParityEntry(LedgerName("host-fingerprint"), "HostFingerprintRowContract"),
    ParityEntry(LedgerName("task-performance"), "CurrentTaskPerformanceRowContract"),
    ParityEntry(LedgerName("story-grouping"), "StoryGroupingRowContract"),
    ParityEntry(LedgerName("story-clusters"), "StoryClustersRowContract"),
    ParityEntry(LedgerName("council-run-records"), "CouncilRunRecordContract"),
    ParityEntry(LedgerName("canary-runs"), "CanaryRunRowContract"),
    ParityEntry(LedgerName("canary-verdicts"), "CanaryVerdictRowContract"),
    ParityEntry(LedgerName("holdout-pairs"), "SimilarityHoldoutPairContract"),
    ParityEntry(
        LedgerName("run-shards"), "runShardsContract",
        differences=ColumnDifferences(order=OrderDifference(
            "run-shards stores written_at_ms and file_id as cells of its row contract, so the "
            "TypeScript writer places them before the identity columns; the Python door appends "
            "them after. Readers address columns by name",
            ("version", "date", "run_id", "shards", "written_at_ms", "file_id", "ledger", "covers",
             "attempt", "job", "pipeline_name", "task_name", "shard", "unit_id"),
        )),
    ),
    ParityEntry(LedgerName("selected-top-stories"), "SelectedTopStoryRowContract"),
    ParityEntry(LedgerName("selection-runs"), "SelectionRunRowContract"),
    ParityEntry(
        LedgerName("harvest-corpus-runs"), "corpusReceiptContract",
        differences=ColumnDifferences(order=OrderDifference(
            "the TypeScript receipt keeps the producer's observation cells in order and appends date "
            "last; the Python model places date after attempt. Readers address columns by name",
            ("version", "run_id", "attempt", "digest_date", "trigger", "observed_at_utc", "status",
             "input_coverage", "fault_reason", "rows_before", "rows_after", "new_rows", "evicted_rows",
             "newest_captured_at", "stored_bytes", "rotation_month", "capacity_rows",
             "monthly_refresh_percent", "month_target_rows", "month_replaced_after", "observed_items",
             "eligible_articles", "invalid_items", "fetch_failed_items", "extract_failed_items",
             "quality_rejected_items", "truncated_candidates", "date", "ledger", "covers", "job",
             "pipeline_name", "task_name", "shard", "unit_id"),
        )),
    ),
    ParityEntry(LedgerName("gardener"), "CollectionPruneRowContract"),
)

#: Raw-and-compact ledgers with no Python row model, because TypeScript owns the row: the five
#: planner ledgers, and the two judge ledgers whose declaration the Python door reads through a bridge.
OWNED_IN_TYPESCRIPT: Final = frozenset(LedgerName(name) for name in (
    "discovered-articles", "selected-articles", "rejected-articles", "feed-health-state",
    "plan-runs", "pair-verdicts", "threshold-history",
))

#: Ledgers whose copy is not yet in `common-contracts`; each joins `ENTRIES` when its copy lands.
NOT_YET_COPIED: Final[frozenset[LedgerName]] = frozenset()


def _python_shape(value: ColumnType | LogicalType, nullable: bool) -> Shape:
    """The canonical logical shape of a Python column, spelled as the TypeScript print script spells it."""
    if isinstance(value, ColumnType):
        if value is ColumnType.STRING_LIST:
            # Arrow's default list of strings: the items may be null.
            return {
                "kind": "list", "nullable": nullable, "itemNullable": True,
                "itemType": {"kind": "scalar", "nullable": True, "scalar": "string"},
            }
        return {"kind": "scalar", "nullable": nullable, "scalar": value.value}
    if value.kind == "scalar":
        return {"kind": "scalar", "nullable": value.nullable, "scalar": value.scalar}
    if value.kind == "list":
        assert value.item_type is not None
        return {
            "kind": "list", "nullable": value.nullable, "itemNullable": value.item_nullable,
            "itemType": _python_shape(value.item_type, value.item_type.nullable),
        }
    return {
        "kind": "struct", "nullable": value.nullable,
        "fields": [
            {
                "name": inner.name, "nullable": inner.nullable,
                "type": _python_shape(inner.type, inner.type.nullable),
            }
            for inner in value.fields
        ],
    }


def python_columns(model: type[Contract]) -> list[Shape]:
    """The physical columns the Python door files for a model, in file order."""
    return [
        {
            "name": column.name, "nullable": column.nullable,
            "type": _python_shape(column.type, column.nullable),
        }
        for column in file_columns(model)
    ]


def check_columns(declared: ColumnDifferences, python: list[Shape], typescript: list[Shape]) -> None:
    """Fail unless the two column lists differ in exactly the ways `declared` names, and no others."""
    by_python = {column["name"]: column for column in python}
    by_typescript = {column["name"]: column for column in typescript}
    shared = [name for name in by_python if name in by_typescript]
    shape = {name for name in shared if by_python[name] != by_typescript[name]}
    assert shape == set(declared.shape), {
        name: (by_python.get(name), by_typescript.get(name)) for name in shape ^ set(declared.shape)
    }
    for name, difference in declared.shape.items():
        assert by_typescript[name] == difference.typescript, (by_python[name], by_typescript[name])
    assert {name for name in by_python if name not in by_typescript} == set(declared.only_python)
    assert {name for name in by_typescript if name not in by_python} == set(declared.only_typescript)
    in_python_order = shared
    in_typescript_order = [name for name in by_typescript if name in by_python]
    if declared.order is None:
        assert in_python_order == in_typescript_order, (list(by_python), list(by_typescript))
    else:
        assert in_python_order != in_typescript_order, "the named order difference is gone"
        assert list(by_typescript) == list(declared.order.typescript_order)


def _door_model(ledger: LedgerName) -> type[Contract]:
    model = keys.door_contract(ledger)
    assert not isinstance(model, JudgeLedgerDeclaration), f"{ledger} has no Python row model"
    return model


def _run_bun(package: Path, script: str, stdin: object | None = None) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the ledger column parity gate"
    completed = subprocess.run(
        [bun, "run", script],
        cwd=package, input=None if stdin is None else json.dumps(stdin),
        text=True, encoding="utf-8", capture_output=True, check=False,
    )
    assert completed.returncode == 0, completed.stderr
    return cast(dict[str, Any], json.loads(completed.stdout))


@pytest.fixture(scope="module")
def typescript_columns() -> dict[str, Any]:
    return _run_bun(
        LEDGER_FILE_WRITER, "test/print-ledger-contract-columns.ts",
        [entry.typescript_export for entry in ENTRIES],
    )


@pytest.fixture(scope="module")
def typescript_rules() -> dict[str, Any]:
    return _run_bun(COMMON_CONTRACTS, "test/print-ledger-row-rules.ts")


def test_every_raw_and_compact_ledger_is_held_or_named_as_not_held() -> None:
    registry = LedgersConfig.model_validate_json(
        (REPO_ROOT / "config" / "ledgers.json").read_text(encoding="utf-8")
    )
    registered = {
        held.name
        for family in registry.families
        for held in family.ledgers
        if held.grain is Grain.RAW_AND_COMPACT
    }
    held = [entry.ledger for entry in ENTRIES]
    assert len(held) == len(set(held)), "a ledger is one entry"
    assert len({entry.typescript_export for entry in ENTRIES}) == len(ENTRIES)
    assert not set(held) & OWNED_IN_TYPESCRIPT
    copied_now = set(held) & NOT_YET_COPIED
    assert not copied_now, f"{sorted(copied_now)} have a copy now: delete them from NOT_YET_COPIED"
    named = set(held) | OWNED_IN_TYPESCRIPT | NOT_YET_COPIED
    assert registered - named == set(), "a registered ledger needs an entry, or a place in a list above"
    assert named - registered == set(), "a named ledger is not a registered raw-and-compact ledger"


def test_the_column_check_names_every_kind_of_difference() -> None:
    def column(name: str, scalar: str = "string", nullable: bool = False) -> Shape:
        return {
            "name": name, "nullable": nullable,
            "type": {"kind": "scalar", "nullable": nullable, "scalar": scalar},
        }

    python = [column("a"), column("b"), column("c")]
    check_columns(ColumnDifferences(), python, python)
    moved = [column("b"), column("a"), column("c")]
    with pytest.raises(AssertionError):
        check_columns(ColumnDifferences(), python, moved)
    check_columns(ColumnDifferences(order=OrderDifference("moved", ("b", "a", "c"))), python, moved)
    with pytest.raises(AssertionError):
        check_columns(ColumnDifferences(order=OrderDifference("moved", ("a", "c", "b"))), python, moved)
    retyped = [column("a"), column("b", "int64"), column("c", nullable=True)]
    with pytest.raises(AssertionError):
        check_columns(ColumnDifferences(), python, retyped)
    named = ColumnDifferences(shape={
        "b": ShapeDifference("retyped", column("b", "int64")),
        "c": ShapeDifference("nullable", column("c", nullable=True)),
    })
    check_columns(named, python, retyped)
    with pytest.raises(AssertionError):
        check_columns(named, python, [column("a"), column("b", "float64"), column("c", nullable=True)])
    with pytest.raises(AssertionError):
        check_columns(ColumnDifferences(only_python={"c": "dropped"}), python, python)
    check_columns(ColumnDifferences(only_python={"c": "dropped"}), python, python[:2])
    check_columns(ColumnDifferences(only_typescript={"d": "added"}), python, [*python, column("d")])
    with pytest.raises(AssertionError):
        check_columns(ColumnDifferences(), python, [*python, column("d")])


@pytest.mark.parametrize("entry", ENTRIES, ids=lambda entry: entry.ledger.value)
def test_typescript_columns_match_the_python_door_columns(
    entry: ParityEntry, typescript_columns: dict[str, Any],
) -> None:
    check_columns(
        entry.differences,
        python_columns(_door_model(entry.ledger)),
        typescript_columns[entry.typescript_export]["columns"],
    )


@pytest.mark.parametrize("entry", ENTRIES, ids=lambda entry: entry.ledger.value)
def test_typescript_stamp_is_the_models(
    entry: ParityEntry, typescript_columns: dict[str, Any],
) -> None:
    model = _door_model(entry.ledger)
    assert typescript_columns[entry.typescript_export]["schemaVersion"] == model.schema_version()


@pytest.mark.parametrize("entry", ENTRIES, ids=lambda entry: entry.ledger.value)
def test_every_copy_refuses_unknown_keys_as_the_model_does(
    entry: ParityEntry, typescript_columns: dict[str, Any],
) -> None:
    assert _door_model(entry.ledger).model_config.get("extra") == "forbid"
    assert typescript_columns[entry.typescript_export]["refusesUnknownKeys"] is True


def test_every_new_copy_has_a_case_table(typescript_rules: dict[str, Any]) -> None:
    assert set(typescript_rules) == {entry.typescript_export for entry in ENTRIES if entry.shared_cases}


@pytest.mark.parametrize(
    "entry", [entry for entry in ENTRIES if entry.shared_cases], ids=lambda entry: entry.ledger.value,
)
def test_new_copy_keeps_the_models_stamp_changelog_and_json_shape(
    entry: ParityEntry, typescript_rules: dict[str, Any],
) -> None:
    model = _door_model(entry.ledger)
    copied = typescript_rules[entry.typescript_export]
    native = model.json_schema()
    assert copied["meta"]["version"] == model.schema_version()
    held = copied["meta"]["changelog"]
    assert held == [
        {"version": line.version, "change": line.change} for line in model.__changelog__[: len(held)]
    ]
    assert len(held) >= min(len(model.__changelog__), 4)
    assert list(copied["jsonSchema"]["properties"]) == list(native["properties"])
    assert normalized_shape(copied["jsonSchema"], copied["jsonSchema"]) == normalized_shape(
        native, native
    )


@pytest.mark.parametrize(
    "entry", [entry for entry in ENTRIES if entry.shared_cases], ids=lambda entry: entry.ledger.value,
)
def test_shared_cases_get_one_answer_from_both_validators(
    entry: ParityEntry, typescript_rules: dict[str, Any],
) -> None:
    model = _door_model(entry.ledger)
    for case in typescript_rules[entry.typescript_export]["cases"]:
        try:
            model.model_validate(case["row"])
        except ValidationError:
            python_accepts = False
        else:
            python_accepts = True
        assert python_accepts is case["accepted"] is case["typescript"], case["name"]
