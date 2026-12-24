"""Do the Gardener's TypeScript contracts still answer exactly as the Pydantic models do?

The collection-prune row, the corpus-squash checkpoint and the publication receipt are persisted shapes
whose authority stays here. A task declaration's window is read on both sides.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Callable
from typing import Any, Final, cast, get_args

import pytest
from pydantic import BaseModel, TypeAdapter, ValidationError
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text

from idhazh.contracts.collection_prune import CollectionPruneRow, StopReason, stop_for
from idhazh.contracts.corpus_squash_checkpoint import CorpusSquashCheckpoint
from idhazh.contracts.gardener_fault import GardenerFault, RecoveryNote
from idhazh.contracts.knobs.retention_window import Window
from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.contracts.publication_receipt import PublicationReceipt
from idhazh.ledger.arrow_schema import ColumnType, LogicalType
from idhazh.ledger.persist import file_columns

from .test_native_typescript_bindings import normalized_shape

pytestmark = pytest.mark.contract

#: A label, a payload, and whether both validators must accept it (None: only that they agree).
Case = tuple[str, Any, bool | None]


def varied(base: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {**base, **changes}


def dropped(base: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {key: value for key, value in base.items() if key not in keys}


# --- the cases both validators answer ------------------------------------------------------------

WINDOW_CASES: Final[list[Case]] = [
    ("days", {"unit": "days", "value": 7}, True),
    ("months", {"unit": "months", "value": 14}, True),
    ("forever", {"unit": "forever"}, True),
    ("zero days", {"unit": "days", "value": 0}, False),
    ("zero months", {"unit": "months", "value": 0}, False),
    ("a fractional day", {"unit": "days", "value": 1.5}, False),
    ("forever with a number", {"unit": "forever", "value": 3}, False),
    ("an unknown unit", {"unit": "weeks", "value": 1}, False),
    ("a window that is not an object", "7 days", False),
]


def _sample(name: str) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        json.loads(read_text(CONTRACT_FIXTURES_DIR / "collection-prune-row" / f"{name}.json")),
    )


ROW: Final = _sample("ceiling-reached")
FOLDING: Final = varied(ROW, fold_dry_run=False, folded_days=6, folded_files=770, folded_months=0)
ROW_SAMPLES: Final = (
    "a-compaction-that-recovered-three-periods", "a-dry-walk-that-counted-past-its-ceiling",
    "a-live-fold-beside-a-dry-window", "a-live-walk-past-a-member-github-kept",
    "a-pass-github-did-not-answer", "ceiling-reached", "exhausted-dry-run",
)
ROW_CASES: Final[list[Case]] = [
    *((f"committed sample {name}", _sample(name), True) for name in ROW_SAMPLES),
    ("a fold with all its cells", FOLDING, True),
    ("a job that runs no task", varied(ROW, job="work"), False),
    ("more selected than the listing yielded", varied(ROW, selected=215), False),
    ("more deleted than the window held", varied(ROW, deleted=52, max_deletes_per_run=None), False),
    ("more deleted than the ceiling", varied(ROW, deleted=51, max_deletes_per_run=50), False),
    ("a survey that still counts what it would take", varied(ROW, max_deletes_per_run=0, deleted=1), True),
    ("no ceiling at all", varied(ROW, max_deletes_per_run=None, deleted=51), True),
    ("an exhausted pass with a resume point", varied(ROW, stopped_because="exhausted"), False),
    ("an exhausted pass with none", varied(ROW, stopped_because="exhausted", resume_from=None), True),
    ("a ceiling pass with no resume point", varied(ROW, resume_from=None), False),
    ("a failed pass with a resume point", varied(ROW, stopped_because="failed"), True),
    ("a failed pass with none", varied(ROW, stopped_because="failed", resume_from=None), True),
    ("a fault beside a ceiling", varied(ROW, fault="raised"), False),
    ("a deferred pass with no cause", varied(ROW, stopped_because="deferred"), False),
    ("a window that ends before it starts", varied(ROW, since="2026-08-29", until="2026-08-28"), False),
    ("a one-day window", varied(ROW, since="2026-08-28", until="2026-08-28"), True),
    ("a mark on the day the pass ran", varied(ROW, handled_through="2026-09-27"), False),
    ("a mark the day before", varied(ROW, handled_through="2026-09-26"), True),
    ("a malformed mark", varied(ROW, handled_through="2026-8-25"), False),
    ("a fold missing a cell", varied(FOLDING, folded_days=None), False),
    ("a month count beside no fold", varied(ROW, folded_months=0), False),
    ("a fold with fewer files than days", varied(FOLDING, folded_files=5, folded_months=2), False),
    ("a fold with one file a day", varied(FOLDING, folded_files=6), True),
    ("a fold of one month", varied(FOLDING, folded_months=1, folded_files=7), True),
    ("an attempt of zero", varied(ROW, attempt=0), False),
    ("a negative cone weight", varied(ROW, cone_bytes=-1), False),
    ("an old stamp", varied(ROW, version="2026-09-27"), True),
    ("an old stamp with a time", varied(ROW, version="2026-10-03T18:00"), True),
    ("a stamp that is no stamp", varied(ROW, version="last tuesday"), False),
    ("no stamp", dropped(ROW, "version"), True),
    ("an instant with an offset", varied(ROW, work_ended_at="2026-09-27T00:47:12+00:00"), False),
    ("an instant with milliseconds", varied(ROW, work_ended_at="2026-09-27T00:47:12.500Z"), False),
    ("a fault word nobody declared", varied(ROW, fault="interrupted"), False),
    ("a note nobody declared", varied(ROW, recovered=[{"note": "skipped", "subject": "2026-09-20"}]), False),
    ("a subject that is a path out", varied(ROW, recovered=[{"note": "set-aside", "subject": "../config"}]), False),
    ("a subject that is a member id", varied(ROW, recovered=[{"note": "not-deletable", "subject": "947258"}]), True),
    # The pattern spells a member id and admits dot segments and a doubled slash. Neither contract refuses
    # them: what stops such an id being deleted is the take engine (services/gardener/src/read-member-id.ts),
    # where text becomes a deletion target, and a subject or a resume point is printed and never read back as a
    # path or an address. Both validators admit them together; a side that starts to refuse one is a
    # persisted-contract change that carries a row stamp, not a tightening.
    *(
        case
        for spelling in ("a/../b", "a/./b", "a//b")
        for case in (
            (f"a subject spelled {spelling}", varied(ROW, recovered=[{"note": "not-deletable", "subject": spelling}]), True),
            (f"a ceiling stop that resumes at {spelling}", varied(ROW, resume_from=spelling), True),
        )
    ),
    ("a recovery with an extra key", varied(ROW, recovered=[{"note": "set-aside", "subject": "2026-09-20", "pid": 1}]), False),
    ("a resume point that is text", varied(ROW, resume_from="see /etc passwd"), False),
    ("an unknown key", varied(ROW, extra=1), False),
    *(
        (f"a row without {key}", dropped(ROW, key), None)
        for key in ROW
    ),
]
for _fault in GardenerFault:
    _stop = stop_for(_fault).value
    _other = "failed" if _stop == "deferred" else "deferred"
    ROW_CASES.append((f"fault {_fault.value} with its stop", varied(ROW, stopped_because=_stop, fault=_fault.value), True))
    ROW_CASES.append((f"fault {_fault.value} with the other stop", varied(ROW, stopped_because=_other, fault=_fault.value), False))

CHECKPOINT_CASES: Final[list[Case]] = [
    ("a first run", {}, True),
    ("a last run", {"last_run": "2026-12-06"}, True),
    ("a null last run", {"last_run": None}, True),
    ("a leap day", {"last_run": "2024-02-29"}, True),
    ("the first day of the calendar", {"last_run": "0001-01-01"}, True),
    ("a day that does not exist", {"last_run": "2026-02-29"}, False),
    ("a thirteenth month", {"last_run": "2026-13-01"}, False),
    ("a day zero", {"last_run": "2026-01-00"}, False),
    ("year zero", {"last_run": "0000-01-01"}, False),
    ("a day with a single digit", {"last_run": "2026-12-6"}, False),
    ("an instant, not a day", {"last_run": "2026-12-06T00:00:00Z"}, False),
    ("an older stamp", {"version": "2026-12-01", "last_run": None}, True),
    ("a stamp that is no stamp", {"version": "someday"}, False),
    ("an unknown key", {"last_run": "2026-12-06", "cadence": 30}, False),
]

RECEIPT: Final = cast(
    dict[str, Any],
    json.loads(read_text(CONTRACT_FIXTURES_DIR / "publication-receipt" / "completed.json")),
)
RECEIPT_CASES: Final[list[Case]] = [
    ("the committed receipt", RECEIPT, True),
    ("the committed receipt of a council writer", cast(dict[str, Any], json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "publication-receipt" / "completed-writes.json"))), True),
    ("no writes", dropped(RECEIPT, "writes"), True),
    ("a path that climbs out", varied(RECEIPT, writes={"../x": "a" * 64}), False),
    ("an absolute path", varied(RECEIPT, writes={"/abs": "a" * 64}), False),
    ("a backslash path", varied(RECEIPT, writes={"a\\b": "a" * 64}), False),
    ("a digest one short", varied(RECEIPT, writes={"state/x": "a" * 63}), False),
    ("an upper-case digest", varied(RECEIPT, writes={"state/x": "A" * 64}), False),
    ("no identity", dropped(RECEIPT, "identity"), False),
    ("an identity with a short commit", varied(RECEIPT, identity=varied(RECEIPT["identity"], git_sha="short")), False),
    ("an unknown key", varied(RECEIPT, extra=True), False),
]


def _wrong_values(value: Any) -> list[Any]:
    """A wrong type for the value's own kind. Lax coercions Pydantic accepts and Zod refuses on purpose
    (a numeric string for a number, 0 or 1 for a flag) are never produced, so a disagreement is real."""
    if isinstance(value, bool):
        return [None, "x", [], {}, 2]
    if isinstance(value, int):
        return [None, "x", 1.5, -1, 0, [], {}]
    if isinstance(value, str):
        return [None, 5, "", "Bad Value", "x y", [], {}]
    if isinstance(value, list):
        return [None, "x", {}, [None], [5], [[]]]
    if isinstance(value, dict):
        return [None, "x", [], {}]
    return [5, "x", [], {}]


def _sweep(label: str, base: dict[str, Any], *, required_by_typescript: frozenset[str] = frozenset()) -> list[Case]:
    """Each key of a payload left out, wrongly typed in turn, and one unknown key added.

    A key Pydantic defaults and the TypeScript copy requires is not left out here: the declared stricter
    checks have their own test.
    """
    cases: list[Case] = [(f"{label}: unknown key", varied(base, zzz=1), None)]
    for key, value in base.items():
        if key not in required_by_typescript:
            cases.append((f"{label}: without {key}", dropped(base, key), None))
        cases.extend((f"{label}: {key} as {wrong!r}", varied(base, **{key: wrong}), None) for wrong in _wrong_values(value))
    return cases


CASES: Final[dict[str, list[Case]]] = {
    "window": [*WINDOW_CASES, *_sweep("window", {"unit": "days", "value": 7})],
    "row": [*ROW_CASES, *_sweep("row", ROW), *_sweep("folding row", FOLDING)],
    "checkpoint": [*CHECKPOINT_CASES, *_sweep("checkpoint", {"version": "2026-12-06", "last_run": "2026-12-06"})],
    "receipt": [*RECEIPT_CASES, *_sweep("receipt", RECEIPT, required_by_typescript=frozenset({"version"}))],
}

VALIDATORS: Final[dict[str, Callable[[Any], Any]]] = {
    "window": TypeAdapter(Window).validate_python,
    "row": CollectionPruneRow.model_validate,
    "checkpoint": CorpusSquashCheckpoint.model_validate,
    "receipt": PublicationReceipt.model_validate,
}


def python_answer(family: str, payload: Any) -> tuple[bool, Any]:
    """Whether Pydantic accepts the payload, and the JSON it keeps."""
    try:
        kept = VALIDATORS[family](payload)
    except ValidationError:
        return False, None
    return True, cast(BaseModel, kept).model_dump(mode="json")


@pytest.fixture(scope="module")
def typescript() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener contract binding gate"
    completed = subprocess.run(
        [bun, "run", "test/gardener-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({family: [payload for _, payload, _ in cases] for family, cases in CASES.items()}),
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=180,
    )
    return cast(dict[str, Any], json.loads(completed.stdout))


@pytest.mark.parametrize("family", list(CASES))
def test_both_validators_give_every_case_one_answer(typescript: dict[str, Any], family: str) -> None:
    """Same accept or refuse, and the same JSON kept with every default filled in."""
    results = typescript["results"][family]
    assert len(results) == len(CASES[family])
    disagreements: list[str] = []
    for (label, payload, expected), result in zip(CASES[family], results, strict=True):
        accepted, kept = python_answer(family, payload)
        if accepted != result["accepted"] or (expected is not None and accepted is not expected):
            disagreements.append(f"{label}: python {accepted}, typescript {result['accepted']}")
        elif accepted and kept != result["value"]:
            disagreements.append(f"{label}: kept {kept} against {result['value']}")
    assert not disagreements, "\n".join(disagreements)


def test_the_checks_the_typescript_copies_make_stricter_are_the_ones_declared() -> None:
    """A receipt is read only at the commit that wrote it, so no other stamp and no missing one reads."""
    stricter: list[tuple[str, dict[str, Any]]] = [
        ("an older stamp", varied(RECEIPT, version="2026-10-08")),
        ("no stamp", dropped(RECEIPT, "version")),
    ]
    fresh = subprocess.run(
        [shutil.which("bun") or "bun", "run", "test/gardener-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({"receipt": [payload for _, payload in stricter]}),
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=120,
    )
    for (label, payload), result in zip(stricter, json.loads(fresh.stdout)["results"]["receipt"], strict=True):
        assert python_answer("receipt", payload)[0] is True, label
        assert result["accepted"] is False, label


def _slash_unescaped(node: Any) -> Any:
    """Zod spells `/` in a pattern's source as `\\/`; both spellings match the same text."""
    if isinstance(node, dict):
        return {
            key: value.replace("\\/", "/") if key == "pattern" and isinstance(value, str)
            else _slash_unescaped(value)
            for key, value in node.items()
        }
    if isinstance(node, list):
        return [_slash_unescaped(item) for item in node]
    return node


def test_the_collection_prune_row_names_the_same_columns_and_changelog(
    typescript: dict[str, Any],
) -> None:
    native = CollectionPruneRow.json_schema()
    copied = typescript["schemas"]["CollectionPruneRow"]
    # Pydantic leaves a default_factory out of the schema; Zod writes the concrete value.
    native["properties"]["recovered"]["default"] = []
    assert normalized_shape(copied, copied) == normalized_shape(native, native)
    assert list(copied["properties"]) == list(native["properties"])
    assert typescript["versions"]["row"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    assert copied["properties"]["version"]["default"] == native["properties"]["version"]["default"]


def test_the_checkpoint_names_the_same_fields_reading_rule_and_changelog(
    typescript: dict[str, Any],
) -> None:
    native = CorpusSquashCheckpoint.json_schema()
    copied = typescript["schemas"]["CorpusSquashCheckpoint"]
    assert normalized_shape(copied, copied) == normalized_shape(native, native)
    assert list(copied["properties"]) == list(native["properties"])
    assert typescript["versions"]["checkpoint"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    assert copied["readCompatibility"] == native["readCompatibility"]


def test_the_receipt_names_the_same_fields_and_changelog(typescript: dict[str, Any]) -> None:
    native = PublicationReceipt.json_schema()
    copied = _slash_unescaped(typescript["schemas"]["PublicationReceipt"])
    # The receipt reads only its current stamp, so Zod pins it where Pydantic defaults it.
    assert copied["properties"]["version"]["const"] == native["properties"]["version"]["default"]
    assert typescript["versions"]["receipt"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    native["properties"]["writes"]["default"] = {}
    for schema in (copied, native):
        del schema["properties"]["version"]
        schema["required"] = [name for name in schema.get("required", []) if name != "version"]
    assert list(copied["properties"]) == [*native["properties"]]
    assert normalized_shape(copied, copied) == normalized_shape(native, native)


def _words(vocabulary: type[Any]) -> list[str]:
    return [member.value for member in vocabulary]


def _window_units() -> list[str]:
    return [
        unit for member in get_args(get_args(Window)[0])
        for unit in get_args(member.model_fields["unit"].annotation)
    ]


def test_every_closed_word_list_is_the_same_on_both_sides(typescript: dict[str, Any]) -> None:
    words = typescript["vocabularies"]
    assert words == {
        "GardenerFault": _words(GardenerFault), "RecoveryNote": _words(RecoveryNote),
        "StopReason": _words(StopReason), "LedgerFault": _words(LedgerFault),
        "WindowUnit": _window_units(),
    }
    assert typescript["stopFor"] == {fault.value: stop_for(fault).value for fault in GardenerFault}


# --- the physical shape the ledger writer gives the row --------------------------------------------

_COLUMNS_SCRIPT: Final = """
import { CollectionPruneRowSchema } from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema } from "./src/row-schema.ts";

console.log(JSON.stringify(appendIdentityColumns(describeObjectSchema(CollectionPruneRowSchema).fields)));
"""


def _python_shape(kind: ColumnType | LogicalType, nullable: bool) -> Any:
    if isinstance(kind, ColumnType):
        return ("scalar", kind.value, nullable)
    if kind.kind == "scalar":
        return ("scalar", kind.scalar, nullable)
    if kind.kind == "list":
        assert kind.item_type is not None
        return ("list", _python_shape(kind.item_type, kind.item_type.nullable), kind.item_nullable, nullable)
    return ("struct", tuple((field.name, _python_shape(field.type, field.nullable)) for field in kind.fields), nullable)


def _typescript_shape(kind: dict[str, Any]) -> Any:
    if kind["kind"] == "scalar":
        return ("scalar", kind["scalar"], kind["nullable"])
    if kind["kind"] == "list":
        return ("list", _typescript_shape(kind["itemType"]), kind["itemNullable"], kind["nullable"])
    return (
        "struct",
        tuple((field["name"], _typescript_shape(field["type"])) for field in kind["fields"]),
        kind["nullable"],
    )


def test_the_row_is_written_to_the_same_physical_columns_as_python_writes() -> None:
    """Counts become int64, the one list of structs stays a list of structs, and the order is kept."""
    completed = subprocess.run(
        [shutil.which("bun") or "bun", "--no-install", "--eval", _COLUMNS_SCRIPT],
        cwd=REPO_ROOT / "packages" / "ledger-file-writer",
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=120,
    )
    written = [
        (column["name"], column["nullable"], _typescript_shape(column["type"]))
        for column in json.loads(completed.stdout)
    ]
    native = [
        (column.name, column.nullable, _python_shape(column.type, column.nullable))
        for column in file_columns(CollectionPruneRow)
    ]
    assert written == native
