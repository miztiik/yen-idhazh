"""Do TypeScript and Pydantic still read a retention window and name a ledger fault the same way?

The window a declaration keeps sets `first_kept_day` here, and TypeScript owns it. The ledger's own
reader writes the fault words.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, Final, cast, get_args

import pytest
from pydantic import TypeAdapter, ValidationError
from support.paths import REPO_ROOT

from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.first_kept_day import Window

pytestmark = pytest.mark.contract

#: A label, a payload, and whether both validators must accept it (None: only that they agree).
Case = tuple[str, Any, bool | None]


def varied(base: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {**base, **changes}


def dropped(base: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {key: value for key, value in base.items() if key not in keys}


def _wrong_values(value: Any) -> list[Any]:
    """A wrong type for the value's own kind. Lax coercions Pydantic accepts and Zod refuses on purpose
    (a numeric string for a number) are never produced, so a disagreement is real."""
    if isinstance(value, int):
        return [None, "x", 1.5, -1, 0, [], {}]
    return [None, 5, "", "Bad Value", "x y", [], {}]


def _sweep(label: str, base: dict[str, Any]) -> list[Case]:
    """Each key of a payload left out, wrongly typed in turn, and one unknown key added."""
    cases: list[Case] = [(f"{label}: unknown key", varied(base, zzz=1), None)]
    for key, value in base.items():
        cases.append((f"{label}: without {key}", dropped(base, key), None))
        cases.extend((f"{label}: {key} as {wrong!r}", varied(base, **{key: wrong}), None) for wrong in _wrong_values(value))
    return cases


WINDOWS: Final[dict[str, dict[str, Any]]] = {
    "days": {"unit": "days", "value": 7},
    "months": {"unit": "months", "value": 14},
    "forever": {"unit": "forever"},
}
CASES: Final[list[Case]] = [
    *((f"{unit} window", window, True) for unit, window in WINDOWS.items()),
    ("forever with a number", {"unit": "forever", "value": 3}, False),
    *(case for unit, window in WINDOWS.items() for case in _sweep(f"{unit} window", window)),
]

WINDOW: Final[TypeAdapter[Any]] = TypeAdapter(Window)


def python_answer(payload: Any) -> tuple[bool, Any]:
    """Whether Pydantic accepts the payload, and the JSON it keeps."""
    try:
        kept = WINDOW.validate_python(payload)
    except ValidationError:
        return False, None
    return True, kept.model_dump(mode="json")


@pytest.fixture(scope="module")
def typescript() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener contract binding gate"
    completed = subprocess.run(
        [bun, "run", "test/gardener-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps([payload for _, payload, _ in CASES]),
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=180,
    )
    return cast(dict[str, Any], json.loads(completed.stdout))


def test_both_validators_give_every_window_one_answer(typescript: dict[str, Any]) -> None:
    """Same accept or refuse, and the same JSON kept with every default filled in."""
    results = typescript["results"]
    assert len(results) == len(CASES)
    disagreements: list[str] = []
    for (label, payload, expected), result in zip(CASES, results, strict=True):
        accepted, kept = python_answer(payload)
        if accepted != result["accepted"] or (expected is not None and accepted is not expected):
            disagreements.append(f"{label}: python {accepted}, typescript {result['accepted']}")
        elif accepted and kept != result["value"]:
            disagreements.append(f"{label}: kept {kept} against {result['value']}")
    assert not disagreements, "\n".join(disagreements)


def _window_units() -> list[str]:
    return [
        unit for member in get_args(get_args(Window)[0])
        for unit in get_args(member.model_fields["unit"].annotation)
    ]


def test_both_sides_hold_the_same_window_units_and_fault_words(typescript: dict[str, Any]) -> None:
    assert typescript["vocabularies"] == {
        "LedgerFault": [fault.value for fault in LedgerFault], "WindowUnit": _window_units(),
    }
