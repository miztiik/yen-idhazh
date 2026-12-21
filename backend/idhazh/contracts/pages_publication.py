"""What did one Pages publication workflow run decide, build, and deploy?

Each row captures one completed execution attempt of `.github/workflows/pages.yml`,
including runs where the publication gate decided not to publish, runs cancelled
when superseded by a newer build, and stage failures. Every date is a UTC calendar
day (`YYYY-MM-DD`) and every instant is UTC (CLAUDE.md section 2).
"""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum
from typing import ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import ChangelogEntry, CommitSha, Contract, DateStamp, Timestamp


class PagesTrigger(StrEnum):
    """Workflow event that triggered one Pages publication run."""

    SCHEDULE = "schedule"
    WORKFLOW_RUN = "workflow_run"
    WORKFLOW_DISPATCH = "workflow_dispatch"
    OTHER = "other"


class PagesJobConclusion(StrEnum):
    """Closed job conclusion vocabulary reported by GitHub Actions."""

    SUCCESS = "success"
    FAILURE = "failure"
    CANCELLED = "cancelled"
    SKIPPED = "skipped"
    TIMED_OUT = "timed_out"
    NOT_RUN = "not_run"
    OTHER = "other"


class PagesOutcome(StrEnum):
    """Terminal publication outcome derived from decide, build, and deploy conclusions."""

    DEPLOYED = "deployed"
    SKIPPED_BY_DECIDE = "skipped_by_decide"
    IGNORED_TRIGGER = "ignored_trigger"
    CANCELLED = "cancelled"
    DECIDE_FAILED = "decide_failed"
    BUILD_FAILED = "build_failed"
    DEPLOY_FAILED = "deploy_failed"
    OTHER = "other"


class PagesDecisionReason(StrEnum):
    """Closed reason code explaining why the publication gate published or skipped."""

    MANUAL_DISPATCH = "manual_dispatch"
    NON_DEFAULT_BRANCH = "non_default_branch"
    CI_BLOCKED = "ci_blocked"
    SAME_AS_DEPLOYED = "same_as_deployed"
    CI_NOT_VERIFIED = "ci_not_verified"
    CI_VERIFIED_DATA_ONLY = "ci_verified_data_only"
    CODE_DIFFERS_FROM_CI = "code_differs_from_ci"
    UNSUPPORTED_EVENT = "unsupported_event"
    NOT_EVALUATED = "not_evaluated"
    OTHER = "other"


class PagesPublicationRow(Contract):
    """One recorded Pages publication workflow run attempt."""

    __schema_stem__: ClassVar[str] = "pages-publication-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-11-29",
            change="Initial shape: Pages outcomes, job conclusions, decision reason, and size.",
            why="Operations tracks publication cadence, skips, cancellations, and failures.",
        ),
    )

    date: DateStamp = Field(description="UTC calendar day (YYYY-MM-DD) the run was recorded.")
    workflow_run_id: int = Field(ge=1, description="GitHub Actions workflow run identifier.")
    workflow_run_attempt: int = Field(ge=1, description="GitHub Actions run attempt number.")
    trigger_event: PagesTrigger = Field(description="Workflow trigger event for this run.")
    target_sha: CommitSha = Field(description="40-hex commit SHA evaluated or built by this run.")
    recorded_at_utc: Timestamp = Field(
        description="UTC instant (Z suffix) when this run outcome was recorded."
    )
    publish_decided: bool | None = Field(
        default=None,
        description="Whether decide approved publication, or null when decide did not complete.",
    )
    decision_reason: PagesDecisionReason = Field(
        description="Closed reason code emitted by the publication gate, or not_evaluated."
    )
    outcome: PagesOutcome = Field(
        description="Terminal run outcome derived from decide, build, and deploy conclusions."
    )
    decide_conclusion: PagesJobConclusion = Field(description="Conclusion of the decide job.")
    build_conclusion: PagesJobConclusion = Field(description="Conclusion of the build job.")
    deploy_conclusion: PagesJobConclusion = Field(description="Conclusion of the deploy job.")
    site_bytes: int | None = Field(
        default=None,
        ge=0,
        description="Built site bundle size in bytes, or null when build produced no bundle.",
    )
    site_files: int | None = Field(
        default=None,
        ge=0,
        description="Built site file count, or null when build produced no bundle.",
    )

    @model_validator(mode="after")
    def _validate_run_invariants(self) -> Self:
        date.fromisoformat(self.date)
        datetime.fromisoformat(self.recorded_at_utc)
        if (self.site_bytes is None) != (self.site_files is None):
            raise ValueError("site_bytes and site_files must both be present or both be null")
        if (
            self.outcome is PagesOutcome.DEPLOYED
            and self.deploy_conclusion is not PagesJobConclusion.SUCCESS
        ):
            raise ValueError("deployed outcome requires deploy_conclusion to be success")
        if self.outcome is PagesOutcome.SKIPPED_BY_DECIDE and (
            self.decide_conclusion is not PagesJobConclusion.SUCCESS
            or self.publish_decided is not False
        ):
            raise ValueError(
                "skipped_by_decide requires decide_conclusion success and publish_decided false"
            )
        return self
