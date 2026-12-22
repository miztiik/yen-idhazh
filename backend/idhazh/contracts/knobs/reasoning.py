"""What does a stage's `reasoning` setting say about the model's hidden thinking?"""

from __future__ import annotations

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator
from pydantic.json_schema import SkipJsonSchema

from idhazh.contracts.base import Model

BudgetTokens = Annotated[int, Field(strict=True, ge=1)]


class ReasoningOff(Model):
    """The model answers without thinking first."""

    mode: Literal["off"] = Field(
        description=(
            "Thinking is off: every request sets llama-server's `enable_thinking` to false."
        ),
    )


class ReasoningOn(Model):
    """The model thinks before it answers, with no cap or for at most `budget_tokens`."""

    mode: Literal["on"] = Field(
        description=(
            "Thinking is on: every request sets llama-server's `enable_thinking` to true. The "
            "model preset must declare `thinking_close`, which is what the model writes when it "
            "stops thinking."
        ),
    )
    # Absent is the one spelling of no cap: a dump leaves it out and the schema offers no null,
    # so a dumped setting validates again.
    budget_tokens: BudgetTokens | SkipJsonSchema[None] = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description=(
            "The most tokens the model may spend thinking before the server closes its reasoning "
            "and the model answers: llama-server's `reasoning_budget_tokens`. Left out, thinking "
            "has no cap. A whole number of at least 1, never null; `off` is how to ask for no "
            "thinking."
        ),
    )

    @model_validator(mode="after")
    def _a_budget_is_given_or_left_out(self) -> Self:
        if "budget_tokens" in self.model_fields_set and self.budget_tokens is None:
            raise ValueError(
                "budget_tokens is a whole number of at least 1, or left out for no cap; "
                "null is not a second spelling of that"
            )
        return self


#: How a stage says whether its model thinks. Discriminated on `mode`, so `off` carries no
#: budget at all rather than a number that means nothing. The TypeScript copy is
#: `ReasoningSettingSchema` in `packages/common-contracts/src/declare-reasoning-setting.ts`,
#: and both languages run the same cases under the same names.
ReasoningSetting = Annotated[ReasoningOff | ReasoningOn, Field(discriminator="mode")]
