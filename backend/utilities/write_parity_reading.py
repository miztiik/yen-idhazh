"""How is one parity reading written down: failed rows first, counts and numbers, never a text?

The JSON a measurement writes is for a person writing the benchmark page, and nothing reads it
back, so it has no contract. It names inputs by key (an item id, a url key) and carries counts,
numbers and lists of keys; no text of an article, a summary or a query ever reaches it, because no
statistic's result holds one.
"""

from __future__ import annotations

import dataclasses
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from utilities.account_for_coverage import Coverage
from utilities.judge_parity_readings import Verdict, failed_first


def jsonable(value: object) -> Any:
    """Dataclasses, mappings and sequences as plain JSON values; a coverage as its counts."""
    if isinstance(value, Coverage):
        return value.counts()
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        out: dict[str, Any] = {}
        for field in dataclasses.fields(value):
            inner = getattr(value, field.name)
            # The keys a comparison was read over stay in memory, where the Oracle compares them.
            if field.name == "keys":
                out["keys_read"] = len(inner)
            else:
                out[field.name] = jsonable(inner)
        return out
    if isinstance(value, Mapping):
        return {str(key): jsonable(inner) for key, inner in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(inner) for inner in value]
    return value


def render_verdicts(verdicts: Sequence[Verdict]) -> str:
    """One plain line per verdict, the rows that did not hold first."""
    lines = []
    for verdict in failed_first(verdicts):
        state = {True: "holds", False: "FAILED", None: "UNDECIDED"}[verdict.holds]
        shortfall = f" (incomplete: {verdict.shortfall})" if verdict.shortfall else ""
        lines.append(f"{verdict.statistic} {verdict.role}: {state}{shortfall} - {verdict.reading}")
    return "\n".join(lines)


def write_reading(path: Path, reading: Mapping[str, object]) -> None:
    path.write_text(
        json.dumps(jsonable(reading), indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
