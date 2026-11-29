"""What did one Live telemetry snapshot run pack, skip, or fail to settle?

Each row captures one execution attempt of `.github/workflows/live-telemetry.yml`
so Operations can track daily run cadence, ledgers packed, unchanged skips,
partial failures (set-aside or unsettled ledgers), and hard failures. Every date
is a UTC calendar day (`YYYY-MM-DD`) and every instant is UTC (CLAUDE.md section 2).
"""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum
from typing import ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import ChangelogEntry, CommitSha, Contract, DateStamp, Timestamp


class LiveTelemetryTrigger(StrEnum):
    """Event that started one Live telemetry snapshot run."""

    WORKFLOW_RUN = "workflow_run"
    SCHEDULE = "schedule"
    WORKFLOW_DISPATCH = "workflow_dispatch"
    LOCAL = "local"
    OTHER = "other"


class LiveTelemetryRunStatus(StrEnum):
    """Terminal status of one Live telemetry snapshot run."""

    PUSHED = "pushed"
    PARTIAL_FAILURE = "partial_failure"
    UNCHANGED = "unchanged"
    FAILED = "failed"
    CANCELLED = "cancelled"


class LiveTelemetryRunRow(Contract):
    """One recorded Live telemetry snapshot run attempt."""

    __schema_stem__: ClassVar[str] = "live-telemetry-run-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-11-29",
            change="Initial shape: live telemetry run status, ledger counts, and partial faults.",
            why="Operations tracks live-snapshot cadence, ledgers packed, skips, and faults.",
        ),
    )

    date: DateStamp = Field(description="UTC calendar day (YYYY-MM-DD) the run executed.")
    workflow_run_id: int = Field(
        ge=0, description="GitHub Actions workflow run identifier, or 0 for local runs."
    )
    workflow_run_attempt: int = Field(ge=1, description="GitHub Actions run attempt number.")
    trigger_event: LiveTelemetryTrigger = Field(description="Event that triggered this run.")
    source_git_sha: CommitSha = Field(
        description="40-hex commit SHA on the default branch read by this snapshot run."
    )
    recorded_at_utc: Timestamp = Field(
        description="UTC instant (Z suffix) when this snapshot run finished."
    )
    duration_ms: int = Field(ge=0, description="Snapshot run wall clock in milliseconds.")
    status: LiveTelemetryRunStatus = Field(
        description="Terminal run status: pushed, partial_failure, unchanged, failed, or cancelled."
    )
    consented_ledger_count: int = Field(
        ge=0,
        description="Consented raw-and-compact ledgers inspected, excluding live-telemetry-runs.",
    )
    ledgers_packed: int = Field(
        ge=0, description="Ledgers with at least one settled live day in the built snapshot."
    )
    ledgers_changed: int = Field(
        ge=0,
        description="Ledgers whose live snapshot changed versus the prior remote branch tip.",
    )
    files_packed: int = Field(ge=0, description="Settled daily Parquet files in the snapshot.")
    rows_packed: int = Field(ge=0, description="Total settled rows across snapshot files.")
    bytes_packed: int = Field(ge=0, description="Total bytes across snapshot files.")
    set_aside_count: int = Field(
        ge=0, description="Unreadable raw files skipped across inspected ledgers."
    )
    failed_ledger_count: int = Field(
        ge=0, description="Ledgers whose settlement failed during this snapshot run."
    )

    @model_validator(mode="after")
    def _validate_run_invariants(self) -> Self:
        date.fromisoformat(self.date)
        datetime.fromisoformat(self.recorded_at_utc)
        if self.ledgers_packed > self.consented_ledger_count:
            raise ValueError("ledgers_packed cannot exceed consented_ledger_count")
        if self.ledgers_changed > self.ledgers_packed:
            raise ValueError("ledgers_changed cannot exceed ledgers_packed")
        has_partial_fault = self.set_aside_count > 0 or self.failed_ledger_count > 0
        if self.status is LiveTelemetryRunStatus.PARTIAL_FAILURE and not has_partial_fault:
            raise ValueError(
                "partial_failure status requires set_aside_count > 0 or failed_ledger_count > 0"
            )
        if self.status is LiveTelemetryRunStatus.PUSHED and has_partial_fault:
            raise ValueError(
                "pushed status cannot carry set_aside_count or failed_ledger_count; "
                "use partial_failure"
            )
        if self.status is LiveTelemetryRunStatus.UNCHANGED and self.ledgers_changed != 0:
            raise ValueError("unchanged status requires ledgers_changed to be 0")
        return self
