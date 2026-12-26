"""Does one typed name cover every ledger the pipeline can address?"""

from __future__ import annotations

import pytest

from idhazh.contracts.ledger_name import LedgerName

pytestmark = pytest.mark.contract

def test_a_ledgers_name_is_one_segment_and_carries_no_extension() -> None:
    """The name is the ledger. Where it nests and what its file ends in are separate facts.

    A value with a slash in it would put the nest inside the name, and two
    spellings of a nest can disagree. A value with an extension in it would be a
    second spelling of the suffix the path builder already carries.
    """
    for member in LedgerName:
        assert "/" not in member.value, f"{member.name} carries a nest rather than a name"
        assert "." not in member.value, f"{member.name} carries a file extension"
