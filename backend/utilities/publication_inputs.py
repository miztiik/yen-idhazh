"""Which bounded ledger paths cover a requested window?"""

from __future__ import annotations

from datetime import date, timedelta

from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger.window_inputs import CompactLayoutChangedError, inputs_of_days
from utilities.publication_request import IntegrityError


def ledger_window(which: LedgerName, *, through: str, days: int) -> tuple[str, ...]:
    """Raw days, exact compact periods and three named indexes, never a ledger walk.

    The `days` days that end on `through`, named by `idhazh.ledger.window_inputs`. A layout
    that no longer matches is an integrity failure here, as it always was for the digest tool.
    """
    end = date.fromisoformat(through)
    try:
        return inputs_of_days(
            which, ((end - timedelta(days=offset)).isoformat() for offset in range(days))
        )
    except CompactLayoutChangedError as error:
        raise IntegrityError(str(error)) from error
