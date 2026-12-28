"""What one run of the pipeline is allowed to do."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final

from pydantic import Field, model_validator

from idhazh.contracts.base import Model
from idhazh.contracts.knobs.removed import refuse_a_removed_knob


class RunConfig(Model):
    shard_timeout_minutes: int = Field(
        default=200,
        ge=1,
        description=(
            "The work job's own timeout, which digest.yml reads from "
            "config/idhazh.json. A backstop, "
            "never a budget: a worker has no clock of its own, and one killed at this "
            "bound uploads nothing, so the run loses every item that worker held. It "
            "was increased as headroom for a planned second model call per item, "
            "not because any worker got slower. The pipeline has made one call per "
            "item since 2026-11-17, and the timeout was not lowered with it. It is "
            "sized from the worst measured shard, not the median; the measurements "
            "are documented in docs/reference/pipeline-cost.md. A slow worker is "
            "answered by lowering the planner's article_limit or widening its "
            "partition.max_shards, not by raising this."
        ),
    )
    shard_wrap_up_minutes: int = Field(
        default=12,
        ge=0,
        description=(
            "How much of shard_timeout_minutes the worker keeps back for itself, so "
            "it stops on its own clock instead of being killed on the platform's. A "
            "worker killed at shard_timeout_minutes uploads nothing, so every item it "
            "had already finished dies with the ones it had not started: on 2026-09-15 "
            "two of four shards went that way and the day published 66 stories against "
            "a plan of 80.\n\n"
            "What the worker does with it: once the time left is less than the slowest "
            "item this shard has already finished, it starts no more. That needs no "
            "estimate and calibrates itself to whichever processor the shard drew, "
            "which is worth 24 percent between an EPYC and a Xeon. This reserve covers "
            "what happens after the last item - writing the records, the manifest, and "
            "the artifact upload. It is the one number here that is not derived: raise "
            "it if an upload is ever cut off, and never lower it to fit one more story."
        ),
    )
    success_floor_pct: int = Field(
        default=70, ge=0, le=100, description="Below this, the run additionally opens an issue."
    )

    @model_validator(mode="before")
    @classmethod
    def _a_removed_knob_is_refused_by_name(cls, data: Any) -> Any:
        return refuse_a_removed_knob("run", data, SUPERSEDED_RUN_NAMES)


#: The `run` knobs this block used to carry. Three sized or switched the visual
#: planner stage, deleted with the model it ran, so there is no knob answering
#: the same question and the value is empty.
#: `route_budget_minutes` is the older spelling of the budget and is refused
#: here rather than migrated: it used to be read as `visual_planner_budget_minutes`,
#: which would now migrate an operator's number onto a key nothing reads.
#: The judging shard's bound is the fourth and it did not die - it moved out of
#: this block entirely, so its replacement is spelled as a whole path.
#: `settled_fold_after_days` is the fifth. It moved to the gardener's closed-day
#: fold, and the fold went with the CSV day trees it settled, so nothing
#: replaces it.
#: `shard_size` and `max_parallel` are the sixth and seventh. The feed planner
#: decides how many workers a run dispatches, so both moved to its own file.
#: The two trial folders are gone: a trial's files move under its case when they
#: land, so a run names no folder of its own.
SUPERSEDED_RUN_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "judge_shard_timeout_minutes": "council.shard_timeout_minutes",
        "max_parallel": "partition.max_shards in config/feed-ingest-plan.json",
        "route_budget_minutes": "",
        "settled_fold_after_days": "",
        "shard_size": "partition.shard_size in config/feed-ingest-plan.json",
        "trial_case_dirname": "",
        "trial_state_dirname": "",
        "two_calls_per_item": "",
        "visual_planner_budget_minutes": "",
    }
)
