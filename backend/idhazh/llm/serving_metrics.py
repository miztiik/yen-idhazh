"""Which serving measurements did one model server actually report?"""

from __future__ import annotations

import logging
import math
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Final

from idhazh.atomic_write import write_atomic_bytes
from idhazh.contracts.task_performance import TaskPerformanceOutcome

# The existing capture limit applies to a startup log prefix and to the final metrics body.
CAPTURE_BYTES: Final = 1 << 20
_STAMP: Final = re.compile(r"^(\d+)\.([0-5]\d)\.(\d{3})\.(\d{3}) [A-Z] srv +")
_LOADING: Final = "load_model: loading model "
_LOADED: Final = "llama_server: model loaded"
PROMPT_TOKENS: Final = "llamacpp:prompt_tokens_total"
PROMPT_SECONDS: Final = "llamacpp:prompt_seconds_total"
GENERATION_TOKENS: Final = "llamacpp:tokens_predicted_total"
GENERATION_SECONDS: Final = "llamacpp:tokens_predicted_seconds_total"
LOG = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class PromptTotals:
    tokens: int
    seconds: float


def read_startup_log(path: Path) -> str:
    """Only startup markers are needed, even when later inference fills the log."""
    with path.open("rb") as handle:
        raw = handle.read(CAPTURE_BYTES)
    # A bounded prefix may end inside a marker. Never interpret a partial line.
    return raw[: raw.rfind(b"\n") + 1].decode("utf-8", errors="replace")


def legacy_model_load_ms(text: str | None) -> float | None:
    """Keep the old server setup interval, which also includes context initialization."""
    started = None
    for line in (text or "").splitlines():
        stamp = _STAMP.match(line)
        if stamp is None:
            continue
        minutes, seconds, milliseconds, microseconds = map(int, stamp.groups())
        instant = (((minutes * 60) + seconds) * 1000 + milliseconds) * 1000 + microseconds
        message = line[stamp.end() :]
        if message.startswith(_LOADING) and started is None:
            started = instant
        elif message == _LOADED and started is not None:
            return (instant - started) / 1000 if instant >= started else None
    return None


def _read_totals(
    text: str | None, token_series: str, second_series: str,
) -> tuple[int | None, float | None]:
    found: dict[str, str] = {}
    for line in (text or "").splitlines():
        series, _, value = line.strip().partition(" ")
        if series in (token_series, second_series):
            if series in found:
                raise ValueError(f"duplicate {series}")
            found[series] = value.strip()
    tokens = None
    if token_series in found:
        try:
            count = Decimal(found[token_series])
        except InvalidOperation:
            raise ValueError(f"invalid {token_series}") from None
        if (
            not count.is_finite()
            or not 0 <= count <= (1 << 53) - 1
            or count != count.to_integral_value()
        ):
            raise ValueError(f"invalid {token_series}: expected a nonnegative safe integer")
        tokens = int(count)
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


def serving_measurement(
    text: str, *, subject_id: str, outcome: TaskPerformanceOutcome,
    started_at: str | None = None, finished_at: str | None = None,
) -> dict[str, object] | None:
    """The pinned server reports no weights-only close marker or timer."""
    prompt_tokens, prompt_seconds = _complete_pair(*server_prompt_totals(text))
    generation_tokens, generation_seconds = _generation_pair(text)
    if prompt_tokens is None and generation_tokens is None:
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
    }


def retain_serving_capture(
    path: Path, body: bytes, *, subject_id: str, outcome: TaskPerformanceOutcome,
    started_at: str, finished_at: str,
) -> dict[str, object] | None:
    """Keep the verified raw capture even when it cannot supply a serving row."""
    write_atomic_bytes(path, body)
    return serving_measurement(
        body.decode("utf-8"), subject_id=subject_id, outcome=outcome,
        started_at=started_at, finished_at=finished_at,
    )
