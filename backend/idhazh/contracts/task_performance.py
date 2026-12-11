"""What did one pipeline task cost by the time it reached a terminal outcome?"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, ClassVar, Final, Literal, Self

from pydantic import ConfigDict, Field, field_validator, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    Model,
    PipelineName,
    RunId,
    TaskName,
)
from idhazh.contracts.file_envelope import UnitId
from idhazh.contracts.recorded_instant import RecordedInstant

# These integers must remain exact in the TypeScript writer and browser.
_MAX_SAFE_INTEGER: Final = (1 << 53) - 1
_Count = Annotated[int, Field(strict=True, ge=0, le=_MAX_SAFE_INTEGER)]
_PositiveCount = Annotated[_Count, Field(gt=0)]
_Reading = Annotated[float, Field(strict=True, ge=0, allow_inf_nan=False)]
_Percent = Annotated[_Reading, Field(le=100)]

TaskPerformanceKind = Literal["workflow-task", "model-serving", "judge"]
TaskPerformanceOutcome = Literal["success", "error", "cancelled"]
LEGACY_TASK_PERFORMANCE_VERSION: Final = "2026-11-25"
GENERATION_TASK_PERFORMANCE_VERSION: Final = "2026-11-28"
COUNCIL_TASK_PERFORMANCE_VERSION: Final = "2026-11-30"
NATIVE_SERVING_TASK_PERFORMANCE_VERSION: Final = "2026-12-10"
MACHINE_RAM_TASK_PERFORMANCE_VERSION: Final = "2026-12-11"
TASK_PERFORMANCE_VERSION: Final = "2026-12-11"
MAX_TASK_PROCESSES: Final = 16  # Maximum process instances in one task's wire inventory.
TASK_PROCESS_COLUMNS: Final = ("process_measurements", "process_inventory_coverage")

PROMPT_TOKENS: Final = "llamacpp:prompt_tokens_total"
PROMPT_SECONDS: Final = "llamacpp:prompt_seconds_total"
GENERATION_TOKENS: Final = "llamacpp:tokens_predicted_total"
GENERATION_SECONDS: Final = "llamacpp:tokens_predicted_seconds_total"
CONTEXT_PEAK: Final = "llamacpp:n_tokens_max"

LEGACY_SERVING_COLUMNS: Final = {
    "server_prompt_tokens": PROMPT_TOKENS,
    "server_prompt_seconds": PROMPT_SECONDS,
    "server_generation_tokens": GENERATION_TOKENS,
    "server_generation_seconds": GENERATION_SECONDS,
    "server_context_peak_tokens": CONTEXT_PEAK,
}


class TaskProcessReading(Model):
    """One functional role and instance; never a process ID or lifetime peak."""

    role: Annotated[str, Field(max_length=48, pattern=r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")]
    slot: Annotated[_Count, Field(lt=MAX_TASK_PROCESSES)]
    cpu_time_ms: _Reading | None = None
    rss_peak_sampled_kib: _Count | None = None


TaskCgroupReason = Literal[
    "configured_off", "unsupported_platform", "cgroup_view_unavailable", "setup_denied",
    "setup_failed", "not_prepared", "ownership_unverified", "window_unverified",
    "counter_unavailable", "counter_reset",
]
_LimitState = Literal["finite", "unlimited", "unknown"]


class TaskCgroupReading(Model):
    """Accounting from a private Linux workload group, not memory resident on the VM."""

    reason: TaskCgroupReason | None
    usage_usec: _Count | None
    nr_throttled: _Count | None
    throttled_usec: _Count | None
    cpu_quota_state: _LimitState | None
    cpu_quota_usec: _PositiveCount | None
    cpu_period_usec: _PositiveCount | None
    cpuset_effective_count: _PositiveCount | None
    memory_reason: Literal["configured_off", "controller_unavailable"] | None
    memory_baseline_bytes: _Count | None
    memory_current_bytes: _Count | None
    memory_peak_bytes: _Count | None
    peak_method: Literal["exact", "sampled_lower_bound"] | None
    memory_max_state: _LimitState | None
    memory_max_bytes: _Count | None
    memory_high_state: _LimitState | None
    memory_high_bytes: _Count | None

    @model_validator(mode="after")
    def _checks_evidence(self) -> Self:
        if self.reason is not None:
            if any(value is not None for value in self.model_dump(exclude={"reason"}).values()):
                raise ValueError("unverified groups cannot report readings")
            return self
        if self.usage_usec is None:
            raise ValueError("verified groups require a CPU usage delta")
        if (self.nr_throttled is None) != (self.throttled_usec is None):
            raise ValueError("throttling deltas must be reported together")
        if (
            (self.cpu_quota_state == "finite") != (self.cpu_quota_usec is not None)
            or (self.cpu_quota_usec is None) != (self.cpu_period_usec is None)
        ):
            raise ValueError("finite CPU quota requires an amount and period")
        if (
            (self.memory_max_state == "finite") != (self.memory_max_bytes is not None)
            or (self.memory_high_state == "finite") != (self.memory_high_bytes is not None)
        ):
            raise ValueError("finite RAM limits require byte values")
        memory = (
            self.memory_baseline_bytes, self.memory_current_bytes, self.memory_peak_bytes,
            self.peak_method, self.memory_max_state, self.memory_max_bytes,
            self.memory_high_state, self.memory_high_bytes,
        )
        if self.memory_reason == "configured_off" and any(value is not None for value in memory):
            raise ValueError("disabled group RAM cannot have readings")
        if (self.memory_peak_bytes is None) != (self.peak_method is None):
            raise ValueError("group peak requires its method")
        observed = max(self.memory_baseline_bytes or 0, self.memory_current_bytes or 0)
        if self.memory_peak_bytes is not None and self.memory_peak_bytes < observed:
            raise ValueError("group peak cannot be below an observed endpoint")
        return self


class TaskPerformanceRow(Contract):
    """Terminal task measurements; unobserved cells remain null."""

    model_config = ConfigDict(serialize_by_alias=True)
    __schema_stem__: ClassVar[str] = "task-performance-row"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version=TASK_PERFORMANCE_VERSION,
            change="Record paired RAM, work counts, process readings and group accounting.",
            why="Distinguish private task accounting from PID and runner-wide measurements.",
        ),
        ChangelogEntry(
            version="2026-12-10",
            change="Store serving measurements under their native llama.cpp series names.",
            why="The same readings should not need a second vocabulary.",
        ),
        ChangelogEntry(
            version="2026-11-30",
            change="Record server context peaks and judge throughput and CPU throttling.",
            why="Task elapsed time alone cannot identify model-window or CPU constraints.",
        ),
        ChangelogEntry(
            version="2026-11-28",
            change="Record the closing server's generation token and second totals.",
            why="Generation throughput needs a count and a clock from the same server lifetime.",
        ),
        ChangelogEntry(
            version="2026-11-25",
            change="Earlier changes are in this file's git history.",
            why="Git retains the earlier contract history.",
        ),
    )

    version: Literal["2026-11-25", "2026-11-28", "2026-11-30", "2026-12-10", "2026-12-11"]
    date: DateStamp = Field(description="Trusted UTC accounting day used to file the row.")
    run_id: RunId
    pipeline_name: PipelineName
    task_name: TaskName
    shard: _Count
    task_kind: TaskPerformanceKind
    outcome: TaskPerformanceOutcome
    subject_id: TaskName | None = None
    started_at: RecordedInstant | None = Field(default=None, description="Actual UTC start.")
    finished_at: RecordedInstant | None = Field(default=None, description="Actual UTC finish.")
    host_unit_id: UnitId | None = Field(
        default=None, description="Verified host capture work unit for this run and attempt."
    )
    elapsed_ms: _Reading | None = None
    machine_cpu_busy_pct: _Percent | None = Field(
        default=None, description="Machine-wide user plus system CPU share over the interval."
    )
    machine_cpu_steal_pct: _Percent | None = Field(
        default=None, description="Machine-wide CPU steal percentage over the interval."
    )
    machine_memory_available_min_kib: _Count | None = Field(
        default=None, description="Lowest observed machine available RAM in KiB."
    )
    machine_memory_total_kib: Annotated[_Count, Field(gt=0)] | None = Field(
        default=None, description="Runner-visible RAM in KiB from the same sample as the minimum."
    )
    worker_rss_peak_kib: _Count | None = Field(
        default=None, description="Maximum sampled worker RSS in KiB."
    )
    worker_cpu_time_ms: _Reading | None = Field(
        default=None, description="Measured user and kernel CPU milliseconds of the worker PID."
    )
    model_load_ms: _Reading | None = None
    prompt_seconds_total: _Reading | None = Field(default=None, alias=PROMPT_SECONDS)
    prompt_tokens_total: _Count | None = Field(default=None, alias=PROMPT_TOKENS)
    model_calls: _Count | None = None
    tokens_in: _Count | None = None
    tokens_out: _Count | None = None
    model_seconds: _Reading | None = None
    tokens_predicted_total: _Count | None = Field(default=None, alias=GENERATION_TOKENS)
    tokens_predicted_seconds_total: _Reading | None = Field(default=None, alias=GENERATION_SECONDS)
    n_tokens_max: Annotated[_Count, Field(gt=0)] | None = Field(
        default=None, alias=CONTEXT_PEAK,
        description="Largest observed sequence in one server slot, in tokens.",
    )
    drawn_pairs_per_minute: _Reading | None = Field(
        default=None, description="Completed drawn pairs per minute of the drawn-pair loop.",
    )
    cgroup_nr_throttled: _Count | None = Field(
        default=None, description="Cgroup v2 nr_throttled delta during the drawn-pair loop.",
    )
    cgroup_throttled_usec: _Count | None = Field(
        default=None, description="Cgroup v2 throttled_usec delta during the drawn-pair loop.",
    )
    work_window: Literal["ready-work"] | None = Field(
        default=None, description="Verified readiness through local output finalization.",
    )
    completed_count: _Count | None = Field(
        default=None, description="Locally finalized items or verified exported verdicts.",
    )
    process_measurements: Annotated[
        tuple[TaskProcessReading, ...], Field(min_length=1, max_length=MAX_TASK_PROCESSES)
    ] | None = None
    process_inventory_coverage: Literal["complete", "partial"] | None = Field(
        default=None, description="Whether the launcher-supplied process inventory was retained.",
    )
    task_cgroup: TaskCgroupReading | None = None

    @model_validator(mode="before")
    @classmethod
    def _read_previous_serving_columns(cls, payload: object) -> object:
        if not isinstance(payload, dict):
            return payload
        stamp = payload.get("version")
        earlier_version = stamp in (
            LEGACY_TASK_PERFORMANCE_VERSION, GENERATION_TASK_PERFORMANCE_VERSION,
            COUNCIL_TASK_PERFORMANCE_VERSION,
        )
        earlier_same_day = (
            stamp == TASK_PERFORMANCE_VERSION and LEGACY_SERVING_COLUMNS.keys() <= payload.keys()
        )
        if not (earlier_version or earlier_same_day):
            return payload
        if not LEGACY_SERVING_COLUMNS.keys() & payload.keys():
            return payload
        native = payload.copy()
        for old, new in LEGACY_SERVING_COLUMNS.items():
            if old not in native:
                continue
            if new in native:
                raise ValueError("task performance cannot carry both names for one serving reading")
            native[new] = native.pop(old)
        return native

    @field_validator("date")
    @classmethod
    def _valid_accounting_day(cls, value: str) -> str:
        date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def _matches_task_kind(self) -> Self:
        if (
            self.started_at is not None
            and self.finished_at is not None
            and datetime.fromisoformat(self.finished_at) < datetime.fromisoformat(self.started_at)
        ):
            raise ValueError("finished_at must be at or after started_at")
        if self.task_kind != "workflow-task" and self.subject_id is None:
            raise ValueError("model-serving and judge tasks require subject_id")
        if self.work_window is not None:
            if self.version < TASK_PERFORMANCE_VERSION:
                raise ValueError("legacy task rows cannot report a ready-work interval")
            if (
                self.task_kind == "model-serving"
                or self.started_at is None
                or self.finished_at is None
            ):
                raise ValueError("ready-work requires a non-serving task and both UTC endpoints")
        elif self.completed_count is not None:
            raise ValueError("completed_count requires a ready-work interval")
        if self.task_cgroup is not None and self.work_window is None:
            raise ValueError("task cgroup readings require a ready-work interval")
        if (self.process_measurements is None) != (self.process_inventory_coverage is None):
            raise ValueError("process readings and inventory coverage must be reported together")
        if self.process_measurements is not None:
            if (
                self.work_window is None
                or self.worker_cpu_time_ms is not None
                or self.worker_rss_peak_kib is not None
            ):
                raise ValueError("named readings require ready-work without flat worker readings")
            slots = {(row.role, row.slot) for row in self.process_measurements}
            if len(slots) != len(self.process_measurements):
                raise ValueError("process slots must be distinct")
        if self.machine_memory_total_kib is not None:
            if self.version < MACHINE_RAM_TASK_PERFORMANCE_VERSION:
                raise ValueError("legacy task rows cannot report sampled machine RAM total")
            if (
                self.machine_memory_available_min_kib is None
                or self.machine_memory_available_min_kib > self.machine_memory_total_kib
            ):
                raise ValueError("sampled RAM total requires a compatible available minimum")

        generation = (self.tokens_predicted_total, self.tokens_predicted_seconds_total)
        if (generation[0] is None) != (generation[1] is None):
            raise ValueError("server generation totals must be reported together")
        if self.version == LEGACY_TASK_PERFORMANCE_VERSION and generation[0] is not None:
            raise ValueError("legacy task rows cannot report server generation totals")
        throttling = (self.cgroup_nr_throttled, self.cgroup_throttled_usec)
        if (throttling[0] is None) != (throttling[1] is None):
            raise ValueError("cgroup throttling deltas must be reported together")
        judging = (self.drawn_pairs_per_minute, *throttling)
        if self.task_kind != "judge" and any(value is not None for value in judging):
            raise ValueError("only judge tasks can report drawn-pair measurements")
        if self.version < COUNCIL_TASK_PERFORMANCE_VERSION and any(
            value is not None for value in (self.n_tokens_max, *judging)
        ):
            raise ValueError("legacy task rows cannot report Council performance measurements")
        serving = (
            self.model_load_ms, self.prompt_seconds_total, self.prompt_tokens_total, *generation,
            self.n_tokens_max,
        )
        if self.task_kind == "model-serving":
            phase = (
                self.elapsed_ms,
                self.model_calls,
                self.tokens_in,
                self.tokens_out,
                self.model_seconds,
            )
            if any(value is not None for value in phase):
                raise ValueError("model-serving cannot report phase measurements or elapsed_ms")
            if all(value is None for value in serving):
                raise ValueError("model-serving requires at least one observed serving measurement")
        else:
            if self.elapsed_ms is None:
                raise ValueError("workflow-task and judge tasks require elapsed_ms")
            if any(value is not None for value in serving):
                raise ValueError("only model-serving tasks can report serving measurements")
        return self
