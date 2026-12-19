"""How far apart are two sets of int8 vectors made from the same texts?

Bytes are what a day commits and what a reader decodes, so every pair is compared as the signed
int8 values the bytes hold: 255 and 1 are two quanta apart, not 254. A cosine is taken on those
values, which equals the cosine of the decoded unit vectors because the scale cancels.

The service's vectors are read against the committed bytes over one list of keys, taken once by
`compare_with_committed`, so the byte reading and the neighbour reading cannot cover different
texts.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from utilities.account_for_coverage import Coverage, cover

#: Bytes counted by how many quanta they differ: 0, 1, 2, 3 and 4 or more.
HISTOGRAM_BINS = 5
#: Printed per comparison: the failing rows, lowest cosine first.
LISTED_ROWS = 10
NEIGHBOURS = 10


def _signed(raw: bytes) -> NDArray[np.int16]:
    return np.frombuffer(raw, dtype=np.int8).astype(np.int16)


def _matrix(keys: Sequence[str], vectors: Mapping[str, bytes]) -> NDArray[np.int16]:
    return np.stack([_signed(vectors[key]) for key in keys])


def _cosines(left: NDArray[np.int16], right: NDArray[np.int16]) -> NDArray[np.float64]:
    a, b = left.astype(np.float64), right.astype(np.float64)
    return np.asarray((a * b).sum(axis=1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1)))


@dataclass(frozen=True, slots=True)
class WorstRow:
    key: str
    worst_byte_delta: int
    cosine: float


@dataclass(frozen=True, slots=True)
class PairReading:
    keys: tuple[str, ...]
    byte_identical_vectors: int
    differing_byte_share: float
    #: Bytes by quanta apart, in `HISTOGRAM_BINS` bins, the last meaning that many or more.
    byte_delta_histogram: tuple[int, ...]
    worst_byte_delta: int
    vectors_past_one_quantum: int
    worst_cosine: float
    cosine_p01: float
    cosine_p05: float
    median_cosine: float
    worst_rows: tuple[WorstRow, ...]

    @property
    def byte_identical_share(self) -> float:
        return self.byte_identical_vectors / len(self.keys) if self.keys else 0.0

    @property
    def vectors_past_one_quantum_share(self) -> float:
        return self.vectors_past_one_quantum / len(self.keys) if self.keys else 0.0


def compare_bytes(
    keys: Sequence[str],
    left: Mapping[str, bytes],
    right: Mapping[str, bytes],
) -> PairReading:
    a, b = _matrix(keys, left), _matrix(keys, right)
    delta = np.abs(a - b)
    per_vector_worst = delta.max(axis=1)
    cosines = _cosines(a, b)
    histogram = tuple(
        int(((delta == step) if step < HISTOGRAM_BINS - 1 else (delta >= step)).sum())
        for step in range(HISTOGRAM_BINS)
    )
    order = np.argsort(cosines, kind="stable")[:LISTED_ROWS]
    return PairReading(
        keys=tuple(keys),
        byte_identical_vectors=int((per_vector_worst == 0).sum()),
        differing_byte_share=float((delta > 0).mean()) if keys else 0.0,
        byte_delta_histogram=histogram,
        worst_byte_delta=int(per_vector_worst.max()) if keys else 0,
        vectors_past_one_quantum=int((per_vector_worst > 1).sum()),
        worst_cosine=float(cosines.min()) if keys else 1.0,
        cosine_p01=float(np.percentile(cosines, 1)) if keys else 1.0,
        cosine_p05=float(np.percentile(cosines, 5)) if keys else 1.0,
        median_cosine=float(np.median(cosines)) if keys else 1.0,
        worst_rows=tuple(
            WorstRow(keys[i], int(per_vector_worst[i]), float(cosines[i])) for i in order
        ),
    )


@dataclass(frozen=True, slots=True)
class NeighbourReading:
    keys: tuple[str, ...]
    identical_lists: int
    mean_overlap: float
    #: For lists that differ: the key and the score gap between the left side's 10th and 11th
    #: neighbour, smallest first. A small gap is a boundary the lists could not keep.
    differing: tuple[tuple[str, float], ...]


def _neighbour_order(matrix: NDArray[np.int16]) -> tuple[NDArray[np.int64], NDArray[np.float64]]:
    """Each row's other items, best first, and the sorted scores; ties break on position."""
    unit = matrix.astype(np.float64)
    unit /= np.linalg.norm(unit, axis=1, keepdims=True)
    scores = unit @ unit.T
    np.fill_diagonal(scores, -np.inf)
    count = scores.shape[0]
    positions = np.broadcast_to(np.arange(count), scores.shape)
    order = np.lexsort((positions, -scores), axis=1).astype(np.int64)
    return order, np.take_along_axis(scores, order, axis=1)


def compare_neighbours(
    keys: Sequence[str], left: Mapping[str, bytes], right: Mapping[str, bytes]
) -> NeighbourReading:
    """Each item as a query against the others: do both sides list the same ten, in order?"""
    if len(keys) <= NEIGHBOURS + 1:
        raise ValueError(f"neighbour lists need more than {NEIGHBOURS + 1} items")
    left_order, left_scores = _neighbour_order(_matrix(keys, left))
    right_order, _ = _neighbour_order(_matrix(keys, right))
    top_left, top_right = left_order[:, :NEIGHBOURS], right_order[:, :NEIGHBOURS]
    same = (top_left == top_right).all(axis=1)
    overlap = [len(set(x) & set(y)) / NEIGHBOURS for x, y in zip(top_left, top_right, strict=True)]
    gaps = left_scores[:, NEIGHBOURS - 1] - left_scores[:, NEIGHBOURS]
    differing = sorted(
        ((keys[int(i)], float(gaps[i])) for i in np.flatnonzero(~same)), key=lambda row: row[1]
    )
    return NeighbourReading(
        keys=tuple(keys),
        identical_lists=int(same.sum()),
        mean_overlap=float(np.mean(overlap)),
        differing=tuple(differing[:LISTED_ROWS]),
    )


@dataclass(frozen=True, slots=True)
class CommittedComparison:
    """The service's vectors against the committed bytes, over one list of keys."""

    coverage: Coverage
    keys: tuple[str, ...]
    service_against_committed: PairReading
    neighbours_service_against_committed: NeighbourReading | None


def compare_with_committed(
    named: Sequence[str],
    committed: Mapping[str, bytes],
    service_bytes: Mapping[str, bytes],
) -> CommittedComparison:
    """Read the named keys that have bytes from both; say which named keys had not."""
    missing_from: dict[str, list[str]] = {"no committed vector": [], "no service vector": []}
    read: list[str] = []
    for key in named:
        if key not in committed:
            missing_from["no committed vector"].append(key)
        elif key not in service_bytes:
            missing_from["no service vector"].append(key)
        else:
            read.append(key)
    coverage = cover(named, read, missing_from)
    keys = coverage.covered
    can_rank = len(keys) > NEIGHBOURS + 1
    return CommittedComparison(
        coverage=coverage,
        keys=keys,
        service_against_committed=compare_bytes(keys, service_bytes, committed),
        neighbours_service_against_committed=(
            compare_neighbours(keys, service_bytes, committed) if can_rank else None
        ),
    )
