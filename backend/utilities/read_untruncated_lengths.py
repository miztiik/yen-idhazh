"""How many tokens does each named text hold with nothing cut?

The cap table needs every text's whole length, both special tokens counted. The reader's library is
asked under Node with a cap no named text reaches, so its truncation cuts nothing. A text that did
reach it would be reported short, so the call raises instead of returning a length that is not one.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

from utilities.read_reader_token_ids import read_reader_token_ids

#: Far past the longest article of the dev split, which is tens of thousands of tokens. The library
#: only compares a length with it and allocates nothing, so a cap this large costs nothing.
UNCUT_CAP: Final = 10_000_000


def read_untruncated_lengths(
    root: Path, texts: list[str], *, timeout_seconds: float, cap: int = UNCUT_CAP
) -> list[int]:
    """One length per text, in order, from the reader's library run over `texts` alone."""
    _, ids = read_reader_token_ids(root, "node", texts, cap, timeout_seconds=timeout_seconds)
    lengths = [len(read) for read in ids]
    if any(length >= cap for length in lengths):
        raise RuntimeError(f"a named text reached the cap of {cap} tokens, so it was cut")
    return lengths
