"""Does an arm give the same vector for the same text when it is asked again in another order?

An encoder that batches or pads lets a text's vector depend on what it was encoded beside; the
plan's own measurements put that at about 1e-2 a component (padding the same sentence to the cap
moved it that far). Asking a second time with the texts reversed and regrouped changes every
text's neighbours, so a repeat in the same grouping - which would repeat such an error exactly -
cannot pass for reproduction. The second pass covers the texts the caller names; one mismatch
extends it to every text the arm encoded, and the reading says how many it checked and never "all"
unless it was.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from idhazh.declare_encoder_protocol import Encoder

#: Texts to a request in the second pass; the first pass groups differently.
REGROUP = 7


@dataclass(frozen=True, slots=True)
class Reproduction:
    arm: str
    texts_checked: int
    identical: int
    extended_to_every_text: bool

    @property
    def reproduces(self) -> bool:
        return self.identical == self.texts_checked


def _again(encoder: Encoder, texts: Sequence[str]) -> list[list[float]]:
    """Reversed, in groups of `REGROUP`, so no text has the neighbours it had the first time."""
    reversed_texts = list(reversed(texts))
    vectors: list[list[float]] = []
    for start in range(0, len(reversed_texts), REGROUP):
        vectors.extend(encoder.encode(reversed_texts[start : start + REGROUP]))
    vectors.reverse()
    return vectors


def check_reproduction(
    arm: str,
    encoder: Encoder,
    first_pass: Mapping[str, list[float]],
    named: Sequence[str],
) -> Reproduction:
    """Encode the named texts again and compare with the first pass, text by text, exactly."""
    texts = [text for text in dict.fromkeys(named) if text in first_pass]
    again = _again(encoder, texts)
    identical = sum(vector == first_pass[text] for text, vector in zip(texts, again, strict=True))
    if identical == len(texts):
        return Reproduction(arm, len(texts), identical, extended_to_every_text=False)
    everything = list(first_pass)
    again = _again(encoder, everything)
    identical = sum(
        vector == first_pass[text] for text, vector in zip(everything, again, strict=True)
    )
    return Reproduction(arm, len(everything), identical, extended_to_every_text=True)
