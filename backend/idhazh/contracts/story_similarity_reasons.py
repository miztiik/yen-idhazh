"""Which display-only model notes are safe to read beside recorded verdicts?"""

from __future__ import annotations

import json
import re
from typing import Annotated, Final

from pydantic import AfterValidator, StringConstraints

from idhazh.contracts.base import PRINTABLE_LINE_PATTERN, SLUG_PATTERN

# Format safety ceilings, not the operational decode budget.
MAX_REASON_CHARS: Final = 1024
MAX_CANARY_REASONS_CHARS: Final = 65536
MAX_REASON_CANARIES: Final = 12
MAX_REASON_CANARY_ID_CHARS: Final = 128
ReasonText = Annotated[
    str,
    StringConstraints(
        strict=True, min_length=1, max_length=MAX_REASON_CHARS, pattern=PRINTABLE_LINE_PATTERN
    ),
]


def _checked_canary_reasons(text: str) -> str:
    if not 1 <= len(text) <= MAX_CANARY_REASONS_CHARS:
        raise ValueError("canary_reasons exceeds the format safety ceiling")
    held = json.loads(text)
    if not isinstance(held, dict) or not 1 <= len(held) <= MAX_REASON_CANARIES:
        raise ValueError("canary_reasons must name one to twelve canaries")
    if json.dumps(held, sort_keys=True, separators=(",", ":"), ensure_ascii=True) != text:
        raise ValueError("canary_reasons must be canonical compact JSON")
    for key, reasons in held.items():
        if len(key) > MAX_REASON_CANARY_ID_CHARS or not re.fullmatch(SLUG_PATTERN, key):
            raise ValueError("canary_reasons keys must be bounded canary slugs")
        if not isinstance(reasons, list) or len(reasons) != 2:
            raise ValueError("canary_reasons values must have two cells")
        for reason in reasons:
            if reason is not None and (
                not isinstance(reason, str)
                or not 1 <= len(reason) <= MAX_REASON_CHARS
                or re.fullmatch(r"[\x20-\x7e]+", reason) is None
            ):
                raise ValueError("canary_reasons cells must be bounded printable ASCII or null")
    return text


CanaryReasonsText = Annotated[
    str,
    StringConstraints(strict=True, min_length=1, max_length=MAX_CANARY_REASONS_CHARS),
    AfterValidator(_checked_canary_reasons),
]


def canary_reasons_match_answers(reasons: str | None, answers: str | None) -> bool:
    if reasons is None:
        return True
    readings = json.loads(answers) if answers is not None else {}
    return all(
        key in readings
        and all(
            reason is None or readings[key][order] in ("NO", "UNCLEAR")
            for order, reason in enumerate(pair)
        )
        for key, pair in json.loads(reasons).items()
    )
