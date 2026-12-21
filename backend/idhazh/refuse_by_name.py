"""Which collection does a name point at, or why is it refused?

**A refusal is by name, with a reason.** A collection missing from a vocabulary
reads as an oversight; a collection refused with a sentence reads as a decision.
Somebody who typed a refused word is holding a real question, and the answer
they need is why the answer is no.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence


def refuse_by_name(
    name: str,
    *,
    allowed: Sequence[str],
    refused: Mapping[str, str],
    noun: str = "collection",
) -> str:
    """The collection this name points at, or a refusal that says why.

    One place a vocabulary is checked, so a parser, a body and any later caller
    cannot disagree about which words are collections. A word outside the
    vocabulary and a word refused by name are different answers and this is
    where the distinction is drawn - collapsing both into "invalid choice" loses
    the reason, which is the only useful half of a refusal.

    `noun` is what the caller's vocabulary is made of. A ledger and a GitHub
    collection are the same shape and not the same word, and an operator reading
    a refusal should see the word they typed a name of.
    """
    if name in allowed:
        return name
    if name in refused:
        raise ValueError(f"{name} is refused: {refused[name]}. This prunes {', '.join(allowed)}")
    raise ValueError(
        f"a prune takes the name of a {noun}, not {name!r}. A path is never a "
        f"name here, because a deletion primitive that resolved its argument against "
        f"the file system is the one accident nobody can undo. This prunes "
        f"{', '.join(allowed)}" + (f"; {', '.join(refused)} are refused by name" if refused else "")
    )
