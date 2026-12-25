"""What the digest asks the model to write and what it accepts."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model
from idhazh.contracts.knobs.removed import refuse_a_removed_knob

#: The `summarize` knobs this block used to carry. `asks_for_a_visual_plan` said
#: whether the run asks the model for a picture, and nothing acted on it but the
#: stamp the run's prompt inputs carry; `visuals.enabled_kinds` decides that. A
#: fixed word target and paragraph ceiling asked every article for the same size;
#: the share of the source and the paragraph size replace them.
SUPERSEDED_SUMMARIZE_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "asks_for_a_visual_plan": "visuals.enabled_kinds",
        "max_paragraphs": "summarize.words_per_paragraph",
        "target_max_words": "summarize.summary_share_of_source",
    }
)


class SummarizeConfig(Model):
    """What the digest asks the model to write and what it accepts.

    The prompt guides are advisory. The summary floor is checked after decoding;
    it does not change the prompt, grammar or text of an accepted reply. Only the
    prompt cap changes what is sent: it cuts a long source.
    """

    max_prompt_tokens: int = Field(
        default=10_000,
        ge=1,
        description=(
            "Most tokens the summary request may send, counted by the serving "
            "tokenizer. A longer source is cut at a paragraph break, or at a word "
            "when no paragraph fits, and marked context_cropped."
        ),
    )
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
    summary_share_of_source: float = Field(
        default=0.2,
        gt=0,
        le=1,
        description=(
            "Share of the article's words a short article's summary is asked for. As "
            "the article grows the ask tapers toward summary_words_ceiling: ceiling * "
            "(1 - exp(-share * words / ceiling)). A prompt instruction, never a "
            "truncation or rejection."
        ),
    )
    summary_words_ceiling: int = Field(
        default=200,
        ge=1,
        description=(
            "Words the digest summary ask approaches and never passes, however long "
            "the article is. The reply itself is not cut to it."
        ),
    )
    words_per_paragraph: int = Field(
        default=60,
        ge=1,
        description=(
            "Words the digest summary prompt puts in one paragraph. The word target "
            "divided by this, rounded and at least 1, is the paragraph count it asks for."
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
        default=3,
        ge=2,
        description=(
            "Soft maximum sentences per paragraph substituted into the digest summary "
            "prompt to keep each paragraph scannable."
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
