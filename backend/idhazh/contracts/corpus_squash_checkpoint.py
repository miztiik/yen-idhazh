"""Which UTC day did Gardener last complete corpus history cleanup?"""

from __future__ import annotations

from datetime import date
from typing import ClassVar, Final

from pydantic import ConfigDict, Field, field_validator

from idhazh.contracts.base import ChangelogEntry, Contract, DateStamp

LAST_RUN_KEY: Final = "last_run"
CHECKPOINT_RELPATH: Final = "corpus/corpus-squash.meta.json"


class CorpusSquashCheckpoint(Contract):
    """Gardener's cadence stamp, independent of the article snapshot."""

    __schema_stem__: ClassVar[str] = "corpus-squash-checkpoint"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": "Initial shape; missing last_run defaults to null."
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-06",
            change="Separate the history-cleanup stamp from the article snapshot.",
            why="Only Gardener writes the history cadence.",
        ),
    )

    last_run: DateStamp | None = Field(
        default=None, description="UTC day Gardener last completed corpus history cleanup."
    )

    @field_validator("last_run")
    @classmethod
    def require_calendar_day(cls, value: str | None) -> str | None:
        if value is not None:
            date.fromisoformat(value)
        return value
