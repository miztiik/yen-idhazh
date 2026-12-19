"""Does the service score a published summary's coherence as Python does, and as the day did?

`coherence` is the mean cosine of neighbouring sentences, scored at work time on the summary the
model wrote and filed in the day's eval row. A published item is joined to its eval row by the
digest of its own words (`derive_output_digest`), so a row scored on other words is not read as
encoder noise: it is set aside and counted. Where several rows carry the published words, the latest
`scored_at` is the one compared and the spread among them is reported.

Python and the service each re-encode the published summary with the production splitter and
function (`embedding_metrics.coherence`). Python against the committed value is the floor - the
production code reading the same words on another host at another time - and the service against
Python is the code difference. When few items are eligible the reading says so and never widens.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from idhazh.contracts.base import derive_output_digest
from idhazh.contracts.eval_row import EvalRow
from idhazh.evals import embedding_metrics
from idhazh.evals.embedding_metrics import Encoder
from utilities.account_for_coverage import Coverage, cover
from utilities.read_parity_inputs import PublishedDay

#: Printed per list, so a wide disagreement cannot flood the reading.
LISTED_ITEMS = 10


@dataclass(frozen=True, slots=True)
class CoherenceRow:
    key: str
    committed: float
    python: float
    service: float


@dataclass(frozen=True, slots=True)
class DifferenceReading:
    items: int
    largest: float
    median: float
    p95: float


@dataclass(frozen=True, slots=True)
class CoherenceReading:
    coverage: Coverage
    floor_python_against_committed: DifferenceReading
    code_service_against_python: DifferenceReading
    service_against_committed: DifferenceReading
    largest_code_differences: tuple[CoherenceRow, ...]
    items_with_several_rows: int
    largest_spread_between_rows: float


def _difference(left: Sequence[float], right: Sequence[float]) -> DifferenceReading:
    gaps = np.abs(np.array(left, dtype=np.float64) - np.array(right, dtype=np.float64))
    return DifferenceReading(
        items=len(gaps),
        largest=float(gaps.max()) if len(gaps) else 0.0,
        median=float(np.median(gaps)) if len(gaps) else 0.0,
        p95=float(np.percentile(gaps, 95)) if len(gaps) else 0.0,
    )


def compare_coherence(
    day: PublishedDay, rows: Sequence[EvalRow], python: Encoder, service: Encoder
) -> CoherenceReading:
    """Join the day's published items to their eval rows by digest and re-encode both ways."""
    by_item: dict[str, list[EvalRow]] = defaultdict(list)
    for row in rows:
        by_item[row.item_id].append(row)
    named = [day.key(item) for item in day.items]
    reasons: dict[str, list[str]] = {
        "no eval row": [],
        "no eval row scored on the published words": [],
        "scored row holds no coherence": [],
        "re-encode returned no coherence": [],
    }
    compared: list[CoherenceRow] = []
    several = 0
    largest_spread = 0.0
    for item in day.items:
        key = day.key(item)
        if item.item_id not in by_item:
            reasons["no eval row"].append(key)
            continue
        digest = derive_output_digest(item.summary, title=item.title)
        matching = sorted(
            (row for row in by_item[item.item_id] if row.output_digest == digest),
            key=lambda row: row.scored_at,
        )
        if not matching:
            reasons["no eval row scored on the published words"].append(key)
            continue
        if len(matching) > 1:
            several += 1
            values = [row.coherence for row in matching if row.coherence is not None]
            largest_spread = max(
                largest_spread, max(values, default=0.0) - min(values, default=0.0)
            )
        committed = matching[-1].coherence
        if committed is None:
            reasons["scored row holds no coherence"].append(key)
            continue
        python_value = embedding_metrics.coherence(item.summary, encoder=python)
        service_value = embedding_metrics.coherence(item.summary, encoder=service)
        if python_value is None or service_value is None:
            reasons["re-encode returned no coherence"].append(key)
            continue
        compared.append(CoherenceRow(key, committed, python_value, service_value))
    coverage = cover(named, [row.key for row in compared], reasons)
    committed_values = [row.committed for row in compared]
    python_values = [row.python for row in compared]
    service_values = [row.service for row in compared]
    return CoherenceReading(
        coverage=coverage,
        floor_python_against_committed=_difference(python_values, committed_values),
        code_service_against_python=_difference(service_values, python_values),
        service_against_committed=_difference(service_values, committed_values),
        largest_code_differences=tuple(
            sorted(compared, key=lambda row: -abs(row.service - row.python))[:LISTED_ITEMS]
        ),
        items_with_several_rows=several,
        largest_spread_between_rows=largest_spread,
    )
