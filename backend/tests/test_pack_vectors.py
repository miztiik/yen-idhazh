"""Does a vector survive the bytes it is stored as?

The oracle is the round trip: quantise, store, decode, and get the same vector back to within the
quantiser's own tolerance. A silent dtype or endianness mistake fails here rather than showing up
months later as bad search results nobody can explain.
"""

from __future__ import annotations

import base64
import math

import pytest

from idhazh.contracts.digest_day import DigestDay, DigestEmbeddings
from idhazh.pack_vectors import (
    DIMENSIONS,
    DTYPE,
    EMBEDDER_ID,
    cosine,
    dequantise,
    from_base64,
    quantise,
    to_base64,
)


def unit(values: list[float]) -> list[float]:
    length = math.sqrt(sum(value * value for value in values)) or 1.0
    return [value / length for value in values]


class TestQuantisation:
    def test_a_vector_becomes_one_byte_per_dimension(self) -> None:
        raw = quantise(unit([1.0] * DIMENSIONS))
        assert len(raw) == DIMENSIONS

    def test_the_wrong_width_is_refused_rather_than_padded(self) -> None:
        with pytest.raises(ValueError):
            quantise([0.1] * 128)

    def test_the_round_trip_returns_a_unit_vector(self) -> None:
        restored = dequantise(quantise(unit([0.3, -0.7] * (DIMENSIONS // 2))))
        assert math.isclose(math.sqrt(sum(v * v for v in restored)), 1.0, rel_tol=1e-6)

    def test_a_negative_component_survives_the_round_trip(self) -> None:
        """The sign bit is the classic dtype mistake, so it gets its own assertion."""
        source = unit([-1.0 if index % 2 else 1.0 for index in range(DIMENSIONS)])
        restored = dequantise(quantise(source))
        assert all((a < 0) == (b < 0) for a, b in zip(source, restored, strict=True))

    def test_base64_is_ascii_and_reversible(self) -> None:
        """A hand-made vector of four repeating values is the worst case for int8.

        Normalising it leaves components near 0.01, which land on a handful of
        the 255 levels, so the relative error is far larger than a real
        embedding's. The tight tolerance belongs on a real encoder's vectors, in
        `test_search_encoder_client.py`.
        """
        source = unit([0.5, -0.25, 0.125, -0.0625] * (DIMENSIONS // 4))
        encoded = to_base64(source)
        assert encoded.isascii()
        assert cosine(source, from_base64(encoded)) > 0.99

    def test_base64_decodes_to_exactly_one_byte_per_dimension(self) -> None:
        encoded = to_base64(unit([0.1] * DIMENSIONS))
        assert len(base64.b64decode(encoded)) == DIMENSIONS


class TestDayPayload:
    def test_the_block_describes_itself(self) -> None:
        block = DigestEmbeddings(model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE)
        assert block.dimensions == DIMENSIONS
        assert block.dtype == "int8"

    def test_a_day_with_no_block_is_valid(self, digest_day_ok: DigestDay) -> None:
        assert digest_day_ok.embeddings is None
