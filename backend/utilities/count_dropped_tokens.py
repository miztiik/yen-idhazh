"""How many tokens does each cap drop from the named texts?

One untruncated pass of Python's tokenizer gives every text's length with both special tokens
counted. A text is cut when its length is past the cap; the tokens a cut drops are the length less
the cap. This reproduces what `token_budget.py` reported for named days, and replaces its headline
figure, which counted items over a cap on a corpus that has since moved.
"""

from __future__ import annotations

import statistics
from collections.abc import Sequence
from dataclasses import dataclass


def percentile(values: Sequence[int], fraction: float) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(fraction * (len(ordered) - 1)))]


@dataclass(frozen=True, slots=True)
class CapReading:
    cap: int
    texts: int
    cut: int
    cut_share: float
    dropped_p50: int
    dropped_p95: int
    dropped_max: int
    dropped_mean: float
    tokens_read_share: float


def read_cap(lengths: Sequence[int], cap: int) -> CapReading:
    dropped = [length - cap for length in lengths if length > cap]
    written = sum(lengths)
    read = sum(min(length, cap) for length in lengths)
    return CapReading(
        cap=cap,
        texts=len(lengths),
        cut=len(dropped),
        cut_share=len(dropped) / len(lengths) if lengths else 0.0,
        dropped_p50=percentile(dropped, 0.50),
        dropped_p95=percentile(dropped, 0.95),
        dropped_max=max(dropped, default=0),
        dropped_mean=statistics.fmean(dropped) if dropped else 0.0,
        tokens_read_share=read / written if written else 0.0,
    )


def read_caps(lengths: Sequence[int], caps: Sequence[int]) -> tuple[CapReading, ...]:
    return tuple(read_cap(lengths, cap) for cap in caps)
