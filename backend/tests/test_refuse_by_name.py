"""Does a name a prune is handed point at its collection, or refuse with the reason?

A refused name is answered with its reason, and a name outside the vocabulary is
refused as a name rather than resolved against the file system. Pure functions
of their arguments, so each case is a literal.
"""

from __future__ import annotations

import pytest

from idhazh.refuse_by_name import refuse_by_name

pytestmark = pytest.mark.contract


def test_a_refused_name_is_answered_with_its_reason() -> None:
    """Somebody who typed a refused word is holding a real question."""
    with pytest.raises(ValueError) as refusal:
        refuse_by_name(
            "published", allowed=("item-health",), refused={"published": "it cannot forget"}
        )

    assert "published is refused" in str(refusal.value)
    assert "it cannot forget" in str(refusal.value), "the refusal did not say why"


@pytest.mark.parametrize(
    "name", ["state/item-health", "../item-health", "/etc/passwd", "traces", ""]
)
def test_a_name_outside_the_vocabulary_is_refused(name: str) -> None:
    """A path is never a name, which is what stops this being a deletion primitive."""
    with pytest.raises(ValueError, match="the name of a collection"):
        refuse_by_name(name, allowed=("item-health",), refused={})


def test_the_noun_in_a_refusal_is_the_caller_s_own_word() -> None:
    """A ledger and a GitHub collection are the same shape and not the same word."""
    with pytest.raises(ValueError, match="the name of a ledger"):
        refuse_by_name("nope", allowed=("item-health",), refused={}, noun="ledger")
