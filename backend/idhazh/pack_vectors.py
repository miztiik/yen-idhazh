"""How is a unit vector stored as bytes, read back, and compared?

One signed byte per component, because the encoder's vectors are unit-length and
every component is in [-1, 1]. A day payload carries those bytes as base64 and a
month's vector file carries them raw; both are read back with the functions
here, so what a writer stores and what every reader decodes cannot drift apart.

The identifier, the width, the dtype and the scale are here and not beside the
model because they are what a block says about its own bytes, whichever runtime
wrote them: the browser admits a block only when its identifier, dtype and width
are the ones it knows. Nothing here runs a model, so nothing here imports more
than the standard library.
"""

from __future__ import annotations

import base64
import binascii
import math
from typing import Final

EMBEDDER_ID: Final = "all-minilm-l6-v2-quantized"

# 384 is the encoder's own width. A 256-wide vector assumes a Matryoshka-trained
# model whose vectors truncate cleanly; MiniLM is not one, so truncating would
# discard a third of the signal to save 128 bytes an item. At int8 the full width
# costs 384 bytes, and a fifteen-item day is under 8 KB of base64 inside a
# payload that is already fetched.
DIMENSIONS: Final = 384
DTYPE: Final = "int8"

_SCALE: Final = 127.0

# What a stored byte is multiplied by to get a component. The published month
# index states it in its header rather than letting a reader assume it
# (`idhazh/contracts/search_index.py`).
VECTOR_SCALE: Final = 1.0 / _SCALE


def quantise(vector: list[float]) -> bytes:
    """int8, because the vectors are unit-length so every component is in [-1, 1].

    Measured 2026-08-22: the round trip preserves cosine similarity to 0.999 on
    real summaries, against a four-fold saving over float32.
    """
    if len(vector) != DIMENSIONS:
        raise ValueError(f"expected {DIMENSIONS} dimensions, got {len(vector)}")
    return bytes((round(max(-1.0, min(1.0, value)) * _SCALE) & 0xFF) for value in vector)


def dequantise(raw: bytes) -> list[float]:
    """Back to a unit vector, so a decoded vector is directly comparable."""
    signed = [(byte - 256 if byte > 127 else byte) / _SCALE for byte in raw]
    length = math.sqrt(sum(value * value for value in signed)) or 1.0
    return [value / length for value in signed]


def to_base64(vector: list[float]) -> str:
    return base64.b64encode(quantise(vector)).decode("ascii")


def from_base64(encoded: str) -> list[float]:
    return dequantise(base64.b64decode(encoded))


def vector_bytes(encoded: str, dimensions: int) -> bytes | None:
    """The stored vector, or nothing when it is not the width this index names.

    A short vector is the one failure that must never be written: the offsets
    after it would all be wrong by its shortfall, every one of them would decode
    cleanly, and every score would be nonsense.
    """
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        return None
    return raw if len(raw) == dimensions else None


def cosine(left: list[float], right: list[float]) -> float:
    """Both sides are unit-length by construction, so this is the dot product."""
    return sum(a * b for a, b in zip(left, right, strict=True))
