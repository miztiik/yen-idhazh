"""Which frozen roster, labels and body-free results support a cluster comparison?"""

from datetime import date
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from idhazh.contracts.base import CommitSha, FingerprintId, RelPath, RunId, Sha256, TaskName


class ReplayModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid", frozen=True, strict=True,
        json_schema_extra={
            "version": "2026-12-07",
            "changelog": [{"version": "2026-12-07", "change": "Declare frozen replay evidence."}],
            "readCompatibility": "First family; refuse unknown versions and fields.",
        },
    )


class ReplayChange(ReplayModel):
    version: Literal["2026-12-07"]
    change: str = Field(min_length=1)


class FrozenDay(ReplayModel):
    day: date
    sha256: Sha256


class ReplaySettings(ReplayModel):
    version: Literal["2026-12-07"]
    changelog: tuple[ReplayChange, ...] = Field(min_length=1, max_length=5)
    source_commit: CommitSha
    days: tuple[FrozenDay, ...] = Field(min_length=1, max_length=3)
    cluster_settings_file: RelPath
    sentence_recipe_file: RelPath
    sentence_arms: tuple[
        Literal["plain-lead", "event-sentence", "sentence-mean", "distinctive-sentence-mean"], ...
    ] = Field(min_length=1, max_length=4)
    encoder_presets: tuple[RelPath, ...] = Field(min_length=2, max_length=2)
    control_assets: RelPath
    max_digest_bytes: int = Field(gt=0)
    source_timeout_seconds: int = Field(gt=0)
    max_event_bytes: int = Field(gt=0)
    max_labels_bytes: int = Field(gt=0)
    request_timeout_ms: int = Field(gt=0)
    max_work_texts: int = Field(gt=0)
    repetitions: int = Field(ge=2)
    blinded_seed: int = Field(ge=0)
    precision_target: float = Field(gt=0, le=1)
    recall_target: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def ordered_days(self) -> Self:
        if tuple(sorted({one.day for one in self.days})) != tuple(one.day for one in self.days):
            raise ValueError("Frozen days must be unique and in UTC order")
        if len(set(self.encoder_presets)) != len(self.encoder_presets):
            raise ValueError("Comparison requires distinct pinned encoders")
        if len(set(self.sentence_arms)) != len(self.sentence_arms):
            raise ValueError("Sentence arms must be unique")
        return self


class RosterEntry(ReplayModel):
    alias: str = Field(pattern=r"^case-[0-9]{6}$")
    day: date
    item_id: str
    replay_item_id: str
    text_sha256: Sha256


class BlindedPacket(ReplayModel):
    version: Literal["2026-12-07"] = "2026-12-07"
    source_commit: CommitSha
    roster_sha256: Sha256
    entries: tuple[RosterEntry, ...]
    instructions: Literal[
        "Read the named frozen digest offline. Assign one exact-event ID per case, "
        "including singletons. Do not inspect model output. Do not label broad topics."
    ] = (
        "Read the named frozen digest offline. Assign one exact-event ID per case, "
        "including singletons. Do not inspect model output. Do not label broad topics."
    )


class HumanLabels(ReplayModel):
    version: Literal["2026-12-07"]
    source_commit: CommitSha
    roster_sha256: Sha256
    provenance: Literal["independent-blinded-human"]
    labels: dict[str, str]
    calibration_events: tuple[str, ...]
    held_out_events: tuple[str, ...]

    @model_validator(mode="after")
    def disjoint_events(self) -> Self:
        calibration, held = set(self.calibration_events), set(self.held_out_events)
        if (
            calibration & held or not held
            or set(self.labels.values()) != calibration | held
            or any(not value.strip() for value in self.labels.values())
        ):
            raise ValueError("Every event must belong to exactly one independent label split")
        return self


class PairReading(ReplayModel):
    relation: Literal["same-day", "cross-day"]
    split: Literal["calibration", "held-out"]
    roster_pairs: int = Field(ge=0)
    assigned_pairs: int = Field(ge=0)
    true_positives: int = Field(ge=0)
    false_positives: int = Field(ge=0)
    false_negatives: int = Field(ge=0)
    precision: float | None = Field(ge=0, le=1)
    recall: float | None = Field(ge=0, le=1)


class ArmReading(ReplayModel):
    version: Literal["2026-12-07"] = "2026-12-07"
    run_id: RunId
    attempt: int = Field(ge=1)
    revision: CommitSha
    source_commit: CommitSha
    roster_sha256: Sha256
    task_name: TaskName
    host_fingerprint: FingerprintId | None = None
    day: date
    encoder_preset: RelPath
    recipe_sha256: Sha256
    phase: Literal["cold", "warm", "stored-baseline"]
    repetition: int = Field(ge=0)
    input_arm: str
    roster_size: int = Field(ge=0)
    completed_articles: int = Field(ge=0)
    plain_lead_fallbacks: int = Field(default=0, ge=0)
    member_groups: tuple[tuple[str, ...], ...]
    skips: tuple[dict[str, str], ...]
    tokens_in: int | None = Field(ge=0)
    model_calls: int | None = Field(ge=0)
    model_seconds: float | None = Field(ge=0)
    wall_ms: float = Field(ge=0)
    startup_ms: float | None = Field(ge=0)
    task_receipts: tuple[RelPath, ...]
    missing_evidence: tuple[str, ...]
    pair_readings: tuple[PairReading, ...]
    qualified: Literal[False] = False

    @model_validator(mode="after")
    def bound_completions(self) -> Self:
        if self.completed_articles > self.roster_size:
            raise ValueError("Completed articles exceed the fixed roster")
        ids = [item for group in self.member_groups for item in group]
        if len(ids) != len(set(ids)):
            raise ValueError("Final full memberships must not repeat articles")
        return self


class MatchedCost(ReplayModel):
    version: Literal["2026-12-07"] = "2026-12-07"
    day: date
    phase: Literal["cold", "warm", "stored-baseline"]
    repetition: int = Field(ge=0)
    comparable: bool
    missing_evidence: tuple[str, ...]
    control_task: TaskName
    contender_task: TaskName
    control_tokens_per_inference_second: float | None = Field(ge=0, allow_inf_nan=False)
    contender_tokens_per_inference_second: float | None = Field(ge=0, allow_inf_nan=False)
    token_rate_change_percent: float | None = Field(allow_inf_nan=False)
    control_articles_per_wall_minute: float | None = Field(ge=0, allow_inf_nan=False)
    contender_articles_per_wall_minute: float | None = Field(ge=0, allow_inf_nan=False)
    article_rate_change_percent: float | None = Field(allow_inf_nan=False)

