"""What the digest asks the model to write and what it accepts."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model
from idhazh.contracts.knobs.removed import refuse_a_removed_knob

#: The `summarize` knob this block used to carry. `asks_for_a_visual_plan` said
#: whether the run asks the model for a picture, and nothing acted on it but the
#: stamp the run's prompt inputs carry. Whether a plan is asked for is decided by
#: `visuals.enabled_kinds`, so the knob is refused by name and points there.
SUPERSEDED_SUMMARIZE_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {"asks_for_a_visual_plan": "visuals.enabled_kinds"}
)


class SummarizeConfig(Model):
    """What the digest asks the model to write and what it accepts.

    The prompt guides are advisory. The summary floor is checked after decoding;
    it does not change the prompt, grammar or text of an accepted reply.
    """

    min_summary_chars: int = Field(
        default=60,
        ge=0,
        description=(
            "Minimum character count of a digest summary after prose normalization. "
            "Shorter summaries are refused, never padded. Zero disables only this floor."
        ),
    )
    max_verbatim_words: int = Field(
        default=20,
        ge=1,
        description=(
            "Longest quotation the prompt allows, and it must be attributed. Long "
            "enough to carry a real sentence somebody said, short enough that a summary "
            "cannot become the article. This is a prompt instruction, not a copied-text "
            "measurement or rejection threshold."
        ),
    )
    max_title_words: int = Field(
        default=15,
        ge=1,
        description=(
            "Soft headline word guide substituted into the digest summary prompt. "
            "Never trims or rejects a generated title."
        ),
    )
    max_paragraphs: int = Field(
        default=3,
        ge=1,
        description=(
            "Soft maximum paragraph count substituted into the digest summary prompt "
            "so multi-part stories stay concise instead of sprawling into five or more blocks."
        ),
    )
    min_sentences_per_paragraph: int = Field(
        default=2,
        ge=2,
        description=(
            "Soft minimum sentences per paragraph substituted into the digest summary "
            "prompt to discourage choppy single-sentence paragraphs."
        ),
    )
    max_sentences_per_paragraph: int = Field(
        default=4,
        ge=2,
        description=(
            "Soft maximum sentences per paragraph substituted into the digest summary "
            "prompt to keep each paragraph scannable."
        ),
    )
    target_max_words: int = Field(
        default=180,
        ge=40,
        description=(
            "Soft upper word target substituted into the digest summary prompt to keep "
            "summaries concise without code-side truncation or rejection."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _a_removed_knob_is_refused_by_name(cls, data: Any) -> Any:
        return refuse_a_removed_knob("summarize", data, SUPERSEDED_SUMMARIZE_NAMES)

    @model_validator(mode="after")
    def _sentence_bounds_are_ordered(self) -> Self:
        if self.max_sentences_per_paragraph < self.min_sentences_per_paragraph:
            raise ValueError(
                "summarize.max_sentences_per_paragraph must be at least "
                "summarize.min_sentences_per_paragraph"
            )
        return self
