"""Which visual forms, kinds and states can a published story name?"""

from enum import StrEnum
from typing import Final


class VisualKind(StrEnum):
    CHART = "chart"
    # Historical outcome token only; no producer or reader implements this kind.
    WHOWHAT = "whowhat"
    NONE = "none"


class VisualState(StrEnum):
    """What became of the visual. "Could not make it" and "made it then threw it
    away" are different facts, so they never share a member."""

    ABSENT = "absent"
    RENDERED = "rendered"
    RENDER_FAILED = "render_failed"


class VisualType(StrEnum):
    """The complete vocabulary retained for reading current and historical plans.

    Committed configuration selects the active new-request types. Keeping an
    abandoned name readable neither offers it to production planning nor
    promises a future compiler. Native validation and configured replacement
    remain separate from that request selection.
    """

    BAR = "bar"
    DOT = "dot"
    LINE = "line"
    AREA = "area"
    SCATTER = "scatter"
    BUBBLE = "bubble"
    SLOPE = "slope"
    STACKED_BAR = "stacked_bar"
    PIE = "pie"
    HISTOGRAM = "histogram"
    TIMELINE = "timeline"
    TABLE = "table"
    FLOW = "flow"
    COMPARISON = "comparison"
    CALLOUT = "callout"
    QUOTECARD = "quotecard"
    WHOWHAT = "whowhat"
    KEYFACTS = "keyfacts"


# Compiler-supported numeric forms, not an operator-tunable vocabulary.
NUMERIC_TYPES: Final[tuple[VisualType, ...]] = (
    VisualType.BAR,
    VisualType.DOT,
    VisualType.LINE,
    VisualType.SCATTER,
    VisualType.BUBBLE,
    VisualType.SLOPE,
    VisualType.STACKED_BAR,
    VisualType.PIE,
    VisualType.HISTOGRAM,
)
