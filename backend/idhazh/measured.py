"""Read measured values and judgements with their sources and remeasurement steps."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from importlib.resources import files
from typing import Annotated, ClassVar, Final, Literal

from pydantic import Field

from idhazh.contracts.base import ChangelogEntry, Contract, Model, Sha256

Kind = Literal["measurement", "judgement"]


@dataclass(frozen=True)
class Measured:
    """A value, its source, and instructions for remeasurement."""

    value: float
    measures: str
    taken_on: date
    method: str
    when_it_fires: str
    why_a_number: str
    kind: Kind = "measurement"

    def __post_init__(self) -> None:
        for field in ("measures", "method", "when_it_fires", "why_a_number"):
            if not getattr(self, field).strip():
                raise ValueError(f"{field} must not be empty")


@dataclass(frozen=True, kw_only=True)
class TokenizerMeasured(Measured):
    """A tokenizer reading with the digest of the measured model weights."""

    subject: Sha256


# Fixed measurement identity, not the model currently selected in config.
QWEN35_9B_Q4_K_M: Final[Sha256] = "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"


_Nonempty = Annotated[str, Field(min_length=1)]


class _TokenizerReading(Model):
    value: Annotated[float, Field(gt=0, allow_inf_nan=False)]
    subject: Sha256
    taken_on: date
    measures: _Nonempty
    method: _Nonempty
    when_it_fires: _Nonempty
    why_a_number: _Nonempty

    def as_measurement(self) -> TokenizerMeasured:
        return TokenizerMeasured(
            value=self.value,
            subject=self.subject,
            taken_on=self.taken_on,
            measures=self.measures,
            method=self.method,
            when_it_fires=self.when_it_fires,
            why_a_number=self.why_a_number,
        )


class _TokenizerBudgetReadings(Contract):
    __schema_stem__: ClassVar[str] = "tokenizer-budget-readings"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-23",
            change="Store the two tokenizer readings with their original weight identities.",
            why="The operator check and Python truncation use the same recorded evidence.",
        ),
    )
    version: Literal["2026-12-23"]
    definitions: _TokenizerReading
    tokens_per_word: _TokenizerReading


_TOKENIZER_READINGS = _TokenizerBudgetReadings.from_json(
    files("idhazh").joinpath("tokenizer-budget-readings.json").read_text(encoding="utf-8")
)

DEFINITION_SENTENCE_TOKENS: Final = _TOKENIZER_READINGS.definitions.as_measurement()
TOKENS_A_WORD_AT_THE_CUT: Final = _TOKENIZER_READINGS.tokens_per_word.as_measurement()


SITE_GROWTH_KB_A_DAY: Final = Measured(
    value=16_252,
    measures="the fastest growth of the published site, in binary KB a published day",
    taken_on=date(2026, 8, 27),
    method=(
        "summed frontend/build file sizes after npm run build over three mature "
        "committed days; 16,641,956 bytes per day, rounded up to binary KB."
    ),
    when_it_fires=(
        "remeasure the three newest mature days and replace this record; adjust "
        "retention.site_budget_mb to preserve the required warning period."
    ),
    why_a_number=(
        "converts remaining site capacity to days before the platform size limit."
    ),
)

WARNING_DAYS_REQUIRED: Final = Measured(
    value=14,
    measures="days of warning the site-size alarm has to buy before the platform cap",
    taken_on=date(2026, 8, 27),
    method=(
        "operator judgement of the time needed to notice an alarm, edit config "
        "and redeploy; not a measured response time."
    ),
    when_it_fires=(
        "lower retention.site_budget_mb or remeasure SITE_GROWTH_KB_A_DAY if growth "
        "changed; do not shorten the warning period to pass the check."
    ),
    why_a_number=(
        "sets the required operator response period before the site reaches its limit."
    ),
    kind="judgement",
)

PROMPT_OVERHEAD_TOKENS: Final = TokenizerMeasured(
    value=997,
    measures="what the summarize prompt costs before a word of the article reaches it",
    taken_on=date(2026, 9, 9),
    subject=QWEN35_9B_Q4_K_M,
    method=(
        "least-squares fit of input_tokens against source_words over 4,117 items "
        "in runner-written state/item-health/2026-09.csv."
    ),
    when_it_fires=(
        "when prompt text, fences or weights change, refit against the newest "
        "month shard and check the article cap against the context window."
    ),
    why_a_number=(
        "adds fixed prompt tokens to the context-window calculation."
    ),
)

WORST_TOKENS_A_WORD: Final = TokenizerMeasured(
    value=1.585,
    measures="the highest tokens a word any published item has reached",
    taken_on=date(2026, 9, 9),
    subject=QWEN35_9B_Q4_K_M,
    method=(
        "(7,093 input tokens - 997 prompt tokens) / 3,846 source words for the "
        "highest-ratio item in state/item-health/2026-09.csv."
    ),
    when_it_fires=(
        "when a higher ratio is observed or weights change, remeasure the maximum "
        "and check the article cap against the context window."
    ),
    why_a_number=(
        "converts the largest allowed word count to a worst-case body token count."
    ),
)

# The two readings below were taken with /tokenize on eight 7,692-word corpus builds:
# longest-first, densest-first, reverse-densest and five seeded shuffles. They were read
# on the longest prompt this project has sent, which carried instructions and sentence
# addresses the digest call's prompt does not, so each one is a ceiling on that prompt and
# not a reading of it.

DIGEST_PROMPT_SCAFFOLD_TOKENS: Final = TokenizerMeasured(
    value=2167,
    measures=(
        "a ceiling on what the digest call's prompt costs before a word of the article or a "
        "table row lands, read on the longer prompt of the first call it replaced"
    ),
    taken_on=date(2026, 9, 13),
    subject=QWEN35_9B_Q4_K_M,
    method=(
        "rendered that first call's request with a seven-word article and empty candidate "
        "menu, then tokenized the whole prompt: 2,055 system tokens and 112 others."
    ),
    when_it_fires=(
        "when prompts, turn markers or weights change, reconstruct the Digest summary request "
        "for a seven-word article and no tables, tokenize the whole prompt, and "
        "replace this ceiling with the count."
    ),
    why_a_number=(
        "adds the fixed prompt tokens to the digest call's context-window calculation."
    ),
)

DIGEST_PROMPT_BODY_TOKENS_A_WORD: Final = TokenizerMeasured(
    value=2.2285,
    measures=(
        "a ceiling on the article's tokens per word of the cut article, read with the "
        "sentence addresses the digest call's prompt no longer carries"
    ),
    taken_on=date(2026, 9, 13),
    subject=QWEN35_9B_Q4_K_M,
    method=(
        "(15,014 body tokens + 2,127 sentence-address tokens) / 7,692 words on the "
        "densest of eight cap-length builds."
    ),
    when_it_fires=(
        "when a higher ratio is observed or weights change, rebuild the cap-length inputs, "
        "tokenize the article as calls.summary_user_turn prints it, and remeasure the maximum."
    ),
    why_a_number=(
        "converts article words to a worst-case token count."
    ),
)

EVERY_MEASURED: Final = (
    SITE_GROWTH_KB_A_DAY,
    WARNING_DAYS_REQUIRED,
    PROMPT_OVERHEAD_TOKENS,
    WORST_TOKENS_A_WORD,
    DIGEST_PROMPT_SCAFFOLD_TOKENS,
    DIGEST_PROMPT_BODY_TOKENS_A_WORD,
)
