"""What does one span of a committed trace record?

The TypeScript Work service writes the traces, and `idhazh telemetry item` reads
them back through this shape.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum


class SpanKind(StrEnum):
    """A span, or the model-call subtype a tracing tool draws differently."""

    SPAN = "span"
    GENERATION = "generation"


class SpanName(StrEnum):
    """Every span name a committed trace may carry.

    `item` is what the others hang under. `robots` nests inside `fetch`, and
    `render_prompt`, `model_call` and `parse_reply` nest inside `summarize`.
    """

    ITEM = "item"
    FETCH = "fetch"
    ROBOTS = "robots"
    EXTRACT = "extract"
    ANALYZE = "analyze"
    SUMMARIZE = "summarize"
    RENDER_PROMPT = "render_prompt"
    MODEL_CALL = "model_call"
    PARSE_REPLY = "parse_reply"
    SCORE = "score"
    VISUAL_PLANNER = "visual_planner"


@dataclass(frozen=True, slots=True)
class Span:
    """One finished span.

    `started_at` and `duration_ms` are fields rather than attributes because
    they are what a span is.
    """

    trace_id: str
    span_id: str
    parent_id: str | None
    name: SpanName
    kind: SpanKind
    started_at: str
    duration_ms: int
    attributes: Mapping[str, str | int | float | bool]
