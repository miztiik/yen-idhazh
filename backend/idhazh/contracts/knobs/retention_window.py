"""How far back does one Gardener task keep what it owns?

`packages/common-contracts/src/schemas/gardener-task.schema.ts` owns this shape.
This copy is for the Python reader of one declaration's window, and a binding
test holds the two in step.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import ConfigDict, Field

from idhazh.contracts.base import Model


class DaysWindow(Model):
    """Everything older than this many whole days."""

    unit: Literal["days"]
    value: int = Field(
        ge=1,
        description=(
            "Whole days, never zero: a window that includes today would delete what "
            "the running job just wrote."
        ),
    )


class MonthsWindow(Model):
    """Everything older than this many calendar months."""

    unit: Literal["months"]
    value: int = Field(ge=1, description="Whole calendar months, never zero.")


class ForeverWindow(Model):
    """Nothing is ever old enough. A person chose never to delete what this covers."""

    unit: Literal["forever"]


#: How far back a task keeps what it owns. Discriminated on `unit`, so `forever`
#: carries no value at all rather than a number that means never.
Window = Annotated[DaysWindow | MonthsWindow | ForeverWindow, Field(discriminator="unit")]


class DeclaredWindow(Model):
    """A task declaration, read for its window and nothing else."""

    model_config = ConfigDict(extra="ignore")

    window: Window
