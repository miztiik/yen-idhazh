"""Which serving measurements did one model server actually report?"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Final

from idhazh.atomic_write import write_atomic_bytes
from idhazh.contracts.task_performance import TaskPerformanceOutcome

# The existing capture limit applies to the final metrics body.
CAPTURE_BYTES: Final = 1 << 20
PROMPT_TOKENS: Final = "llamacpp:prompt_tokens_total"
PROMPT_SECONDS: Final = "llamacpp:prompt_seconds_total"
GENERATION_TOKENS: Final = "llamacpp:tokens_predicted_total"
GENERATION_SECONDS: Final = "llamacpp:tokens_predicted_seconds_total"
CONTEXT_PEAK: Final = "llamacpp:n_tokens_max"
LOG = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class PromptTotals:
    tokens: int
    seconds: float


def _samples(text: str | None, *names: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for line in (text or "").splitlines():
        series, _, value = line.strip().partition(" ")
        if series in names:
            if series in found:
                raise ValueError(f"duplicate {series}")
            found[series] = value.strip()
    return found


def _count(samples: dict[str, str], name: str) -> int | None:
    if name not in samples:
        return None
    try:
        count = Decimal(samples[name])
    except InvalidOperation:
        raise ValueError(f"invalid {name}") from None
    if (
        not count.is_finite()
        or not 0 <= count <= (1 << 53) - 1
        or count != count.to_integral_value()
    ):
        raise ValueError(f"invalid {name}: expected a nonnegative safe integer")
    return int(count)


def _read_totals(
    text: str | None, token_series: str, second_series: str,
) -> tuple[int | None, float | None]:
    found = _samples(text, token_series, second_series)
    tokens = _count(found, token_series)
    try:
        seconds = float(found[second_series]) if second_series in found else None
    except ValueError:
        raise ValueError(f"invalid {second_series}") from None
    if seconds is not None and (not math.isfinite(seconds) or seconds < 0):
        raise ValueError(f"invalid {second_series}")
    return tokens, seconds


def server_prompt_totals(text: str | None) -> tuple[int | None, float | None]:
    """Keep the original prompt readings available separately for legacy diagnostics."""
    return _read_totals(text, PROMPT_TOKENS, PROMPT_SECONDS)


def _complete_pair(
    tokens: int | None, seconds: float | None,
) -> tuple[int | None, float | None]:
    return (tokens, seconds) if tokens is not None and seconds is not None else (None, None)


def _generation_pair(text: str) -> tuple[int | None, float | None]:
    try:
        return _complete_pair(*_read_totals(text, GENERATION_TOKENS, GENERATION_SECONDS))
    except ValueError as error:
        LOG.warning("Model serving generation counters unavailable: %s", error)
        return None, None


def _context_peak(text: str) -> int | None:
    try:
        # The pinned server starts its lifetime maximum at zero before any decode.
        return _count(_samples(text, CONTEXT_PEAK), CONTEXT_PEAK) or None
    except ValueError as error:
        LOG.warning("Model serving context peak unavailable: %s", error)
        return None


def serving_measurement(
    text: str, *, subject_id: str, outcome: TaskPerformanceOutcome,
    started_at: str | None = None, finished_at: str | None = None,
    observe_context_peak: bool = False,
) -> dict[str, object] | None:
    """The pinned server reports no weights-only close marker or timer."""
    try:
        prompt_tokens, prompt_seconds = _complete_pair(*server_prompt_totals(text))
    except ValueError as error:
        if not observe_context_peak:
            raise
        LOG.warning("Model serving prompt counters unavailable: %s", error)
        prompt_tokens = prompt_seconds = None
    generation_tokens, generation_seconds = _generation_pair(text)
    context_peak = _context_peak(text) if observe_context_peak else None
    if prompt_tokens is None and generation_tokens is None and context_peak is None:
        return None
    return {
        "task_kind": "model-serving",
        "outcome": outcome,
        "subject_id": subject_id,
        "started_at": started_at,
        "finished_at": finished_at,
        "model_load_ms": None,
        "server_prompt_tokens": prompt_tokens,
        "server_prompt_seconds": prompt_seconds,
        "server_generation_tokens": generation_tokens,
        "server_generation_seconds": generation_seconds,
        "server_context_peak_tokens": context_peak,
    }


def retain_serving_capture(
    path: Path, body: bytes, *, subject_id: str, outcome: TaskPerformanceOutcome,
    started_at: str, finished_at: str, observe_context_peak: bool = False,
) -> dict[str, object] | None:
    """Keep the verified raw capture even when it cannot supply a serving row."""
    write_atomic_bytes(path, body)
    return serving_measurement(
        body.decode("utf-8"), subject_id=subject_id, outcome=outcome,
        started_at=started_at, finished_at=finished_at, observe_context_peak=observe_context_peak,
    )
