"""What the production grouping pass recorded for one accepted digest revision."""

from __future__ import annotations

from datetime import date
from typing import ClassVar, Literal, Self

from pydantic import ConfigDict, Field, model_validator

from idhazh.contracts.base import ChangelogEntry, CommitSha, Contract, DateStamp, Sha256

GroupingAlgorithm = Literal["guarded-centroid"]
TitleVectorStatus = Literal["disabled", "empty", "built"]


class StoryGroupingRow(Contract):
    """One whole-digest observation, settled to the latest observation per UTC date."""

    __schema_stem__: ClassVar[str] = "story-grouping-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-04",
            change="Record measured whole-digest grouping counts and provenance.",
            why="The console can aggregate accepted outcomes without re-running grouping.",
        ),
    )
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": "Initial shape; absence of a row is not a measured zero."
        }
    )

    date: DateStamp = Field(description="UTC date of the digest, also the filed day.")
    observation_revision: int = Field(ge=1)
    digest_revision: int = Field(ge=1, description="Ordinal of the last run in the digest.")
    digest_sha256: Sha256
    assembly_git_sha: CommitSha
    algorithm: GroupingAlgorithm
    algorithm_version: DateStamp
    grouping_config_sha256: Sha256
    title_vector_status: TitleVectorStatus
    items_published: int = Field(ge=0, description="All digest articles, including folded ones.")
    items_grouping_eligible: int = Field(ge=0, description="Articles the grouping pass assessed.")
    items_folded: int = Field(ge=0, description="Articles folded behind a same-day article.")
    groups_with_folds: int = Field(ge=0, description="Distinct kept articles with a fold.")
    largest_group_size: int = Field(ge=0, description="Includes the kept article; 0 if no folds.")

    @model_validator(mode="after")
    def _folds_fit_the_day(self) -> Self:
        date.fromisoformat(self.date)
        date.fromisoformat(self.algorithm_version)
        folded, groups, largest = self.items_folded, self.groups_with_folds, self.largest_group_size
        if not folded + groups <= self.items_grouping_eligible <= self.items_published:
            raise ValueError("folded and kept articles must fit the assessed and published totals")
        if not folded:
            if groups or largest:
                raise ValueError("no folds means no group or largest group")
        elif not 1 <= groups <= folded or not (
            1 + (folded + groups - 1) // groups <= largest <= folded - groups + 2
        ):
            raise ValueError("the number and size of groups must fit the folded articles")
        return self
