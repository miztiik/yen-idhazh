"""How many texts did one encoder encode, and in how many seconds of wall time?

A wrapper and not a hook, so an arm's own module stays free of the clock and a statistic that
is handed an `Encoder` cannot tell it is being timed. Wall time of the whole call, which is what a
shard pays: tokenizing, the forward pass and pooling for the Python arm, and the request, the
route's work and the answer for the service. An encoder is warmed first, so loading the model and
opening the first connection are not counted against its per-text time.
"""

from __future__ import annotations

import statistics
import time
from collections.abc import Sequence
from dataclasses import dataclass

from idhazh.declare_encoder_protocol import Encoder


class TimedEncoder:
    def __init__(self, inner: Encoder) -> None:
        self._inner = inner
        self.texts = 0
        self.seconds = 0.0

    def encode(self, texts: list[str]) -> list[list[float]]:
        started = time.perf_counter()
        try:
            return self._inner.encode(texts)
        finally:
            self.seconds += time.perf_counter() - started
            self.texts += len(texts)

    def milliseconds_per_text(self) -> float | None:
        return None if self.texts == 0 else self.seconds * 1000 / self.texts


def warmed(encoder: Encoder, text: str) -> TimedEncoder:
    """Encode one text untimed, then time everything after it."""
    encoder.encode([text])
    return TimedEncoder(encoder)


def describe_timings(**arms: TimedEncoder) -> dict[str, dict[str, float | int | None]]:
    """Totals over what each arm encoded for its statistics, which differ from arm to arm.

    Two arms or two graph levels are compared through `time_passes`, never through these totals.
    """
    return {
        name: {
            "texts": arm.texts,
            "seconds": arm.seconds,
            "milliseconds_per_text": arm.milliseconds_per_text(),
        }
        for name, arm in arms.items()
    }


@dataclass(frozen=True, slots=True)
class PassTiming:
    texts: int
    group: int
    passes_seconds: tuple[float, ...]
    milliseconds_per_text_median: float


def time_passes(encoder: Encoder, texts: Sequence[str], passes: int, group: int) -> PassTiming:
    """Wall seconds of each of `passes` encodes of the same texts, `group` texts to a call.

    The same texts in the same order and grouping for every arm and every graph level, so two
    levels are compared on what they were asked to encode and not on what each phase happened to
    need for its own statistics. The median pass is the figure; the passes show its spread.
    """
    if passes < 1 or group < 1:
        raise ValueError("passes and group must be at least 1")
    named = list(texts)
    if not named:
        raise ValueError("there are no texts to time")
    seconds: list[float] = []
    for _ in range(passes):
        started = time.perf_counter()
        for start in range(0, len(named), group):
            encoder.encode(named[start : start + group])
        seconds.append(time.perf_counter() - started)
    return PassTiming(
        texts=len(named),
        group=group,
        passes_seconds=tuple(seconds),
        milliseconds_per_text_median=statistics.median(seconds) * 1000 / len(named),
    )
