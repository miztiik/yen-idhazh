"""How many texts did one encoder encode, and in how many seconds of wall time?

A wrapper and not a hook, so an arm's own module stays free of the clock and a statistic that
is handed an `Encoder` cannot tell it is being timed. Wall time of the whole call, which is what a
shard pays: tokenizing, the forward pass and pooling for the Python arm, and the request, the
route's work and the answer for the service. An encoder is warmed first, so loading the model and
opening the first connection are not counted against its per-text time.
"""

from __future__ import annotations

import time

from idhazh.evals.embedding_metrics import Encoder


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
    return {
        name: {
            "texts": arm.texts,
            "seconds": arm.seconds,
            "milliseconds_per_text": arm.milliseconds_per_text(),
        }
        for name, arm in arms.items()
    }
