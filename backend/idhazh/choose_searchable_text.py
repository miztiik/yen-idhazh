"""Which text of an item is searched, and is it worth a vector?

A reader searches the headline and what the summary says about it, so that is
the text a vector is made from (`text_for`). Whether that text earns a vector
depends on its alphabet: the committed encoder answers every input, including a
script its vocabulary does not carry, with a confident vector about the
characters and not the story. `readable_share` measures the alphabet and
`is_readable` applies the share the configuration asks for.

Nothing here runs a model, so nothing here imports more than the standard
library and, for a type, the item's own contract.
"""

from __future__ import annotations

import unicodedata
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from idhazh.contracts.digest_day import DigestItem


def text_for(item: DigestItem) -> str:
    """What a reader is actually searching: the headline and what we said about it."""
    return f"{item.title}. {item.summary}"


def readable_share(text: str) -> float:
    """The share of the text's letters that are in the alphabet the encoder learned.

    Letters, not tokens. The obvious test - how many tokens came back `[UNK]` -
    does not work, and it fails in the direction that looks fine: the vocabulary
    holds single Devanagari, Arabic and Cyrillic characters as subword pieces,
    so a Hindi sentence spells out one character at a time and reports an
    unknown share of 0.008 (measured 2026-08-26 with the committed tokenizer).
    What the vocabulary lacks is the words, not the letters, so counting `[UNK]`
    would call every one of those items readable.

    Text with digits and no letters - a headline of numbers and punctuation -
    scores 1.0, because the tokenizer reads digits regardless of language.
    Punctuation-only text with neither letters nor digits scores 0.0 so
    placeholder outputs like `"..."` do not receive identical vectors.
    """
    letters = [character for character in text if character.isalpha()]
    if not letters:
        return 1.0 if any(character.isalnum() for character in text) else 0.0
    latin = sum(
        1 for character in letters if unicodedata.name(character, "").startswith("LATIN")
    )
    return latin / len(letters)


def is_readable(text: str, min_readable_letter_share: float) -> bool:
    """Whether this text is worth a vector at all.

    The encoder answers every input, including one written in a script its
    vocabulary does not carry. The answer is a unit vector like any other -
    confident, well-formed, and about the characters rather than the story,
    so no query a reader types will ever retrieve it. Degrade, do not fail:
    the item publishes, it simply is not searchable.
    """
    return readable_share(text) >= min_readable_letter_share
