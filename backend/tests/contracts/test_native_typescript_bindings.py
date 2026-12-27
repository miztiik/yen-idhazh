"""Do the native TypeScript copies still match the Python-owned contracts?"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from datetime import datetime
from enum import IntEnum, StrEnum
from pathlib import Path
from types import UnionType
from typing import Annotated, Any, Literal, Union, cast, get_args, get_origin
from uuid import UUID

import pytest
from pydantic import BaseModel, ValidationError
from support.paths import REPO_ROOT, read_text

from idhazh.contracts.base import Contract
from idhazh.contracts.task_performance import (
    COUNCIL_TASK_PERFORMANCE_VERSION,
    GENERATION_TASK_PERFORMANCE_VERSION,
    LEGACY_TASK_PERFORMANCE_VERSION,
    MACHINE_RAM_TASK_PERFORMANCE_VERSION,
    NATIVE_SERVING_TASK_PERFORMANCE_VERSION,
    TaskCgroupReading,
    TaskPerformanceRow,
)

pytestmark = pytest.mark.contract


def task_performance_cases() -> dict[str, tuple[dict[str, Any], bool]]:
    identity = {
        "version": TaskPerformanceRow.schema_version(), "date": "2026-11-25",
        "run_id": "2026-11-25-1", "pipeline_name": "digest", "task_name": "work", "shard": 0,
    }
    phase = identity | {"task_kind": "workflow-task", "outcome": "cancelled", "elapsed_ms": 0}
    judge = phase | {"task_kind": "judge", "subject_id": "quality"}
    serving = identity | {"task_kind": "model-serving", "outcome": "error", "subject_id": "summary"}
    legacy_serving = serving | {
        "version": LEGACY_TASK_PERFORMANCE_VERSION, "server_prompt_tokens": 0,
    }
    generation = {"llamacpp:tokens_predicted_total": 0, "llamacpp:tokens_predicted_seconds_total": 0.25}
    generation_serving = serving | generation | {"version": GENERATION_TASK_PERFORMANCE_VERSION}
    peak = {"llamacpp:n_tokens_max": 1927}
    judging = {"drawn_pairs_per_minute": 1.5, "cgroup_nr_throttled": 0, "cgroup_throttled_usec": 0}
    council = {"version": COUNCIL_TASK_PERFORMANCE_VERSION}
    sampled_ram = {"version": MACHINE_RAM_TASK_PERFORMANCE_VERSION}
    ram = {"machine_memory_available_min_kib": 0, "machine_memory_total_kib": 8192}
    window = {
        "work_window": "ready-work",
        "started_at": "2026-11-25T00:00:00Z", "finished_at": "2026-11-25T00:00:01Z",
    }
    worker = {"role": "digest-worker", "slot": 0, "cpu_time_ms": 0, "rss_peak_sampled_kib": None}
    inventory = {"process_measurements": [worker], "process_inventory_coverage": "partial"}
    empty_group = dict.fromkeys(TaskCgroupReading.model_fields)
    cpu_only = empty_group | {"usage_usec": 0, "memory_reason": "configured_off"}
    measured_group = cpu_only | {
        "memory_reason": None, "memory_baseline_bytes": 2048, "memory_current_bytes": 1024,
        "memory_peak_bytes": 3072, "peak_method": "exact",
        "memory_high_state": "finite", "memory_high_bytes": 4096,
        "memory_max_state": "unlimited",
    }
    return {
        "phase with measurements missing": (phase, True),
        "judge with a measured zero": (judge | {"model_calls": 0}, True),
        "serving with only one observed zero": (serving | {"llamacpp:prompt_tokens_total": 0}, True),
        "current row rejects legacy columns": (serving | {"server_prompt_tokens": 0}, False),
        "serving generation without a prompt reading": (serving | generation, True),
        "serving without generation in the original format": (legacy_serving, True),
        "legacy row refuses both names for one reading": (
            legacy_serving | {"llamacpp:prompt_tokens_total": 0}, False,
        ),
        "generation not supported in the original format": (legacy_serving | generation, False),
        "only one generation total": (serving | {"llamacpp:tokens_predicted_total": 1}, False),
        "generation on a judge": (judge | generation, False),
        "negative generation time": (serving | generation | {"llamacpp:tokens_predicted_seconds_total": -1}, False),
        "unsafe generation count": (serving | generation | {"llamacpp:tokens_predicted_total": 1 << 53}, False),
        "historical generation layout": (generation_serving, True),
        "context without a speed": (serving | peak, True),
        "context on historical generation": (generation_serving | peak, False),
        "context on the Council layout": (serving | peak | council, True),
        "context on a judge": (judge | peak, False),
        "drawn-pair instrumentation": (judge | judging, True),
        "incomplete cgroup deltas": (judge | judging | {"cgroup_throttled_usec": None}, False),
        "drawn-pair instrumentation on other work": (phase | judging, False),
        "same instant at distinct precisions": (phase | {
            "started_at": "2026-11-25T00:00:00Z", "finished_at": "2026-11-25T00:00:00.000Z",
        }, True),
        "missing version": ({key: value for key, value in phase.items() if key != "version"}, False),
        "unrecognized version": (phase | {"version": "2026-11-24"}, False),
        "invalid accounting day": (phase | {"date": "2026-02-29"}, False),
        "local time": (phase | {"finished_at": "2026-11-25T00:00:00"}, False),
        "inverted interval": (phase | {
            "started_at": "2026-11-25T00:00:00.001Z", "finished_at": "2026-11-25T00:00:00Z",
        }, False),
        "invalid host reference": (phase | {"host_unit_id": "not-an-id"}, False),
        "elapsed missing": (phase | {"elapsed_ms": None}, False),
        "elapsed on serving": (serving | {"model_load_ms": 1, "elapsed_ms": 0}, False),
        "judge without subject": (judge | {"subject_id": None}, False),
        "serving without subject": (serving | {"subject_id": None, "model_load_ms": 1}, False),
        "serving without measurements": (serving, False),
        "serving cell on a phase": (phase | {"llamacpp:prompt_seconds_total": 0}, False),
        "phase cell on serving": (serving | {"model_load_ms": 1, "tokens_out": 0}, False),
        "CPU percentage past its bound": (phase | {"machine_cpu_busy_pct": 100.1}, False),
        "zero available with measured total": (phase | ram, True),
        "original RAM layout keeps paired capacity": (phase | sampled_ram | ram, True),
        "historical minimum with no matching total": (
            phase | council | {"machine_memory_available_min_kib": 0}, True,
        ),
        "historical version with new RAM evidence": (
            phase | ram | {"version": NATIVE_SERVING_TASK_PERFORMANCE_VERSION}, False,
        ),
        "capacity without an observed minimum": (phase | {"machine_memory_total_kib": 8192}, False),
        "zero reported capacity": (phase | ram | {"machine_memory_total_kib": 0}, False),
        "available exceeds capacity": (phase | ram | {"machine_memory_available_min_kib": 8193}, False),
        "unsafe integer reading": (phase | {"worker_rss_peak_kib": 1 << 53}, False),
        "negative CPU time": (phase | {"worker_cpu_time_ms": -1}, False),
        "ready work can have no resource samples and a known zero": (
            phase | window | {"completed_count": 0}, True,
        ),
        "judge can have an unknown finalized count": (judge | window, True),
        "count without a work window": (phase | {"completed_count": 0}, False),
        "ready work without a closing endpoint": (phase | {"work_window": "ready-work"}, False),
        "ready work on the older native stamp": (
            phase | {"version": NATIVE_SERVING_TASK_PERFORMANCE_VERSION} | window, False,
        ),
        "ready work on a serving lifetime": (serving | window | generation, False),
        "unsafe finalized count": (judge | window | {"completed_count": 1 << 53}, False),
        "CPU-only private scope retains an observed zero": (
            phase | window | {"task_cgroup": cpu_only}, True,
        ),
        "group RAM threshold is independent of a hard limit": (
            judge | window | {"task_cgroup": measured_group}, True,
        ),
        "unverified ownership does not imply a zero": (
            phase | window | {"task_cgroup": empty_group | {"reason": "ownership_unverified"}}, True,
        ),
        "unverified groups cannot contain usage": (
            phase | window | {"task_cgroup": cpu_only | {"reason": "ownership_unverified"}}, False,
        ),
        "group readings outside ready work": (phase | {"task_cgroup": cpu_only}, False),
        "memory off rejects group charge": (
            phase | window | {"task_cgroup": cpu_only | {"memory_baseline_bytes": 0}}, False,
        ),
        "peak cannot precede a higher measured baseline": (
            phase | window | {"task_cgroup": measured_group | {"memory_peak_bytes": 2047}}, False,
        ),
        "group process identity cannot leave the collector": (
            phase | window | {"task_cgroup": cpu_only | {"pid": 42}}, False,
        ),
        "named process evidence can be partial": (phase | window | inventory, True),
        "named process evidence cannot duplicate a flat reading": (
            phase | window | inventory | {"worker_cpu_time_ms": 0}, False,
        ),
        "two workers cannot share a slot": (
            phase | window | inventory | {"process_measurements": [worker, worker]}, False,
        ),
        "process pin cannot enter a durable row": (
            phase | window | inventory | {"process_measurements": [worker | {"pid": 42}]}, False,
        ),
        "process evidence must be bounded": (
            phase | window | inventory | {
                "process_measurements": [worker | {"slot": i} for i in range(17)]
            }, False,
        ),
        "payload stamps a writer identity": (phase | {"attempt": 1}, False),
        "raw samples instead of a summary": (phase | {"samples": []}, False),
    }


@pytest.fixture(scope="module")
def typescript_schemas() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native contract binding gate"
    completed = subprocess.run(
        [bun, "run", "test/schema-binding.ts", "--task-performance-cases"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps([row for row, _ in task_performance_cases().values()]),
        text=True,
        capture_output=True,
        check=True,
    )
    publication = subprocess.run(
        [bun, "run", "src/publication-binding.ts"],
        cwd=REPO_ROOT / "tools" / "check-publication",
        text=True,
        capture_output=True,
        check=True,
    )
    schemas = cast(dict[str, Any], json.loads(completed.stdout))
    schemas["__publication_gate_bindings"] = json.loads(publication.stdout)
    return schemas


def normalized_shape(node: dict[str, Any], root: dict[str, Any]) -> Any:
    """Compare actual types, required keys, defaults and vocabularies recursively."""
    if "$ref" in node:
        ref = node["$ref"]
        assert ref.startswith("#/"), f"Unexpected external reference: {ref}"
        target = root
        for key in ref[2:].split("/"):
            target = target[key]
        return normalized_shape(target, root)
    if "const" in node:
        return ("enum", (json.dumps(node["const"]),), node.get("default", "<required>"))
    if "enum" in node:
        return (
            "enum",
            tuple(sorted(json.dumps(value) for value in node["enum"])),
            node.get("default", "<required>"),
        )
    branches = node.get("anyOf", node.get("oneOf"))
    if branches is not None:
        return (
            "union",
            tuple(sorted((normalized_shape(branch, root) for branch in branches), key=repr)),
            node.get("default", "<required>"),
        )
    kind = node.get("type")
    if isinstance(kind, list):
        return normalized_shape(
            {
                "anyOf": [{"type": value} for value in kind],
                **{key: value for key, value in node.items() if key != "type"},
            },
            root,
        )
    if kind == "object":
        if "patternProperties" in node:
            patterns = node["patternProperties"]
            if len(patterns) == 1:
                pattern, value = next(iter(patterns.items()))
                return ("record", pattern, normalized_shape(value, root), node.get("default", "<required>"))
            return (
                "record",
                tuple(sorted((pattern, normalized_shape(value, root)) for pattern, value in patterns.items())),
                node.get("additionalProperties", False),
                node.get("default", "<required>"),
            )
        if "properties" not in node and isinstance(node.get("additionalProperties"), dict):
            return (
                "record",
                node.get("propertyNames", {}).get("pattern"),
                normalized_shape(node["additionalProperties"], root),
                node.get("default", "<required>"),
            )
        assert node.get("additionalProperties") is False, "Objects must reject unknown fields"
        required = set(node.get("required", []))
        return (
            "object",
            {
                name: (name in required, normalized_shape(child, root))
                for name, child in node["properties"].items()
            },
            node.get("default", "<required>"),
        )
    if kind == "array":
        return ("array", normalized_shape(node["items"], root), node.get("default", "<required>"))
    assert kind in {"string", "integer", "number", "boolean", "null"}, node
    return (kind, node.get("default", "<required>"))


def python_owned_ledger_bindings() -> dict[
    str, tuple[type[Contract], str, tuple[str, ...] | None]
]:
    from idhazh.contracts.council_run_record import CouncilRunRecord
    from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
    from idhazh.contracts.eval_row import EvalRow
    from idhazh.contracts.feed_health import FeedHealthRow
    from idhazh.contracts.feed_retirement import FeedRetirementRow
    from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
    from idhazh.contracts.host_fingerprint import HostFingerprintRow
    from idhazh.contracts.item_health import ItemHealthRow
    from idhazh.contracts.run_shards import RunShards
    from idhazh.contracts.seen import PublishedRow, SeenRow
    from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
    from idhazh.contracts.selection_run_row import SelectionRunRow
    from idhazh.contracts.similarity_holdout_pair import SimilarityHoldoutPair
    from idhazh.contracts.story_clusters_row import StoryClustersRow
    from idhazh.contracts.story_grouping_row import StoryGroupingRow
    from idhazh.contracts.visual_telemetry import VisualAttemptRow

    run_shards_order = (
        "version", "date", "run_id", "shards", "written_at_ms", "file_id",
        "ledger", "covers", "attempt", "job", "pipeline_name", "task_name",
        "shard", "unit_id",
    )
    harvest_order = (
        "version", "run_id", "attempt", "digest_date", "trigger", "observed_at_utc",
        "status", "input_coverage", "fault_reason", "rows_before", "rows_after",
        "new_rows", "evicted_rows", "newest_captured_at", "stored_bytes",
        "rotation_month", "capacity_rows", "monthly_refresh_percent",
        "month_target_rows", "month_replaced_after", "observed_items",
        "eligible_articles", "invalid_items", "fetch_failed_items",
        "extract_failed_items", "quality_rejected_items", "truncated_candidates",
        "date", "ledger", "covers", "job", "pipeline_name", "task_name", "shard",
        "unit_id",
    )
    return {
        "run-shards": (RunShards, "runShardsContract", run_shards_order),
        "seen": (SeenRow, "SeenRowContract", None),
        "feed-health": (FeedHealthRow, "FeedHealthRowContract", None),
        "feed-retirements": (FeedRetirementRow, "FeedRetirementRowContract", None),
        "visual-design-attempts": (VisualAttemptRow, "VisualAttemptRowContract", None),
        "item-health": (ItemHealthRow, "ItemHealthRowContract", None),
        "host-fingerprint": (HostFingerprintRow, "HostFingerprintRowContract", None),
        "task-performance": (TaskPerformanceRow, "CurrentTaskPerformanceRowContract", None),
        "harvest-corpus-runs": (HarvestCorpusRun, "corpusReceiptContract", harvest_order),
        "summary-quality-evals": (EvalRow, "EvalRowContract", None),
        "published": (PublishedRow, "StrictPublishedRowContract", None),
        "counterfactual-scores": (CounterfactualScoreRow, "CounterfactualScoreRowContract", None),
        "story-grouping": (StoryGroupingRow, "StoryGroupingRowContract", None),
        "story-clusters": (StoryClustersRow, "StoryClustersRowContract", None),
        "council-run-records": (CouncilRunRecord, "CouncilRunRecordContract", None),
        "holdout-pairs": (SimilarityHoldoutPair, "SimilarityHoldoutPairContract", None),
        "selected-top-stories": (SelectedTopStoryRow, "SelectedTopStoryRowContract", None),
        "selection-runs": (SelectionRunRow, "SelectionRunRowContract", None),
    }


def test_native_adapter_contracts_follow_the_owned_ledger_bindings() -> None:
    from idhazh import native_ledger
    from idhazh.contracts.host_fingerprint import (
        HostFingerprintRow,
        HostHardwareRow,
        LegacyHostFingerprintRow,
    )
    from idhazh.contracts.ledger_name import LedgerName

    expected = python_owned_ledger_bindings()
    actual = native_ledger._ledger_row_contracts()
    assert set(actual) == {LedgerName(name) for name in expected}
    for name, (contract, _export, _order) in expected.items():
        assert actual[LedgerName(name)][0] is contract
    assert set(actual[LedgerName.HOST_FINGERPRINT]) == {
        HostFingerprintRow,
        HostHardwareRow,
        LegacyHostFingerprintRow,
    }


def unwrap_annotation(annotation: Any) -> Any:
    while get_origin(annotation) is Annotated:
        annotation = get_args(annotation)[0]
    return annotation


def logical_type(annotation: Any, *, column_type: bool) -> dict[str, Any]:
    annotation = unwrap_annotation(annotation)
    origin = get_origin(annotation)
    nullable = False
    if origin in (Union, UnionType):
        members = [unwrap_annotation(member) for member in get_args(annotation)]
        present = [member for member in members if member is not type(None)]
        nullable = len(present) != len(members)
        if len(present) != 1:
            resolved = [
                logical_type(member, column_type=column_type)
                for member in present
            ]
            if any(value != resolved[0] for value in resolved[1:]):
                raise TypeError(f"{annotation!r} has incompatible union branches")
            return resolved[0] | {"nullable": nullable}
        annotation = present[0]
        origin = get_origin(annotation)
    scalar: str | None = None
    shape: dict[str, Any]
    if origin is Literal:
        values = get_args(annotation)
        scalar = "string" if all(type(value) is str for value in values) else "int64"
    elif origin is tuple:
        values = get_args(annotation)
        if len(values) != 2 or values[1] is not Ellipsis:
            raise TypeError(f"{annotation!r} has no stored ledger tuple type")
        if issubclass(unwrap_annotation(values[0]), (str, StrEnum)):
            if column_type:
                scalar = "list<string>"
            else:
                item = {
                    "kind": "scalar",
                    "nullable": True,
                    "scalar": "string",
                }
                shape = {
                    "kind": "list",
                    "nullable": nullable,
                    "itemNullable": True,
                    "itemType": item,
                }
        else:
            item = logical_type(values[0], column_type=False)
            shape = {
                "kind": "list", "nullable": nullable, "itemNullable": item["nullable"],
                "itemType": item,
            }
    elif origin is list:
        (item_annotation,) = get_args(annotation)
        item = logical_type(item_annotation, column_type=False)
        shape = {
            "kind": "list", "nullable": nullable, "itemNullable": item["nullable"],
            "itemType": item,
        }
    elif isinstance(annotation, type) and issubclass(annotation, BaseModel):
        shape = {
            "kind": "struct",
            "nullable": nullable,
            "fields": [
                {
                    "name": name,
                    "nullable": (
                        item_type := logical_type(
                            field.annotation, column_type=False
                        )
                    )["nullable"],
                    "type": item_type,
                }
                for name, field in annotation.model_fields.items()
            ],
        }
    elif annotation in (str, UUID, datetime) or (
        isinstance(annotation, type) and issubclass(annotation, str)
    ):
        scalar = "string"
    elif annotation is bool or (
        isinstance(annotation, type) and issubclass(annotation, bool)
    ):
        scalar = "bool"
    elif annotation is int or (
        isinstance(annotation, type) and issubclass(annotation, (int, IntEnum))
    ):
        scalar = "int64"
    elif annotation is float:
        scalar = "float64"
    else:
        raise TypeError(f"{annotation!r} has no published ledger column type")
    if scalar is not None:
        shape = {"kind": "scalar", "nullable": nullable, "scalar": scalar}
    if column_type:
        shape["columnType"] = True
    return shape


def model_columns(
    model: type[BaseModel], *, column_type: bool = False
) -> list[dict[str, Any]]:
    aliases = model.model_config.get("serialize_by_alias")
    return [
        {
            "name": (
                field.serialization_alias
                if aliases and field.serialization_alias is not None
                else name
            ),
            "nullable": (
                logical := logical_type(
                    field.annotation, column_type=column_type
                )
            )["nullable"],
            "type": logical,
        }
        for name, field in model.model_fields.items()
    ]


def stored_columns(
    model: type[BaseModel], *, column_type: bool = False
) -> list[dict[str, Any]]:
    from idhazh.contracts.file_envelope import RowIdentity
    from idhazh.contracts.run_shards import RunShards, RunShardsProvenance

    columns = model_columns(model, column_type=column_type)
    present = {column["name"] for column in columns}
    columns.extend(
        column
        for column in model_columns(RowIdentity, column_type=column_type)
        if column["name"] not in present
    )
    if model is RunShards:
        columns.extend(model_columns(RunShardsProvenance, column_type=column_type))
    return columns


def run_bun_json(
    package: Path, script: str, payload: object | None = None
) -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native contract binding gate"
    completed = subprocess.run(
        [bun, "run", script],
        cwd=package,
        input=None if payload is None else json.dumps(payload),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
    )
    return cast(dict[str, Any], json.loads(completed.stdout))


@pytest.fixture(scope="module")
def typescript_ledger_columns() -> dict[str, Any]:
    names = [export for _, export, _ in python_owned_ledger_bindings().values()]
    return run_bun_json(
        REPO_ROOT / "packages" / "ledger-file-writer",
        "test/print-ledger-contract-columns.ts",
        names,
    )


@pytest.fixture(scope="module")
def typescript_ledger_rules() -> dict[str, Any]:
    return run_bun_json(
        REPO_ROOT / "packages" / "common-contracts",
        "test/print-ledger-row-rules.ts",
    )


def test_native_typescript_shapes_match_the_python_owned_contracts(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts import file_envelope
    from idhazh.contracts.feed_health import FeedHealthRow
    from idhazh.contracts.publication_inventory import PublicationEntry, PublicationInventory
    from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, LifecycleChange
    from idhazh.contracts.story_clusters_row import StoryClustersRow
    from idhazh.contracts.story_grouping_row import StoryGroupingRow

    with pytest.raises(
        ValidationError,
        match="curated publisher identity requires its declared contract version",
    ):
        FeedHealthRow.model_validate({"version": "2026-10-23T18:50", "publisher_id": "recorded-publication"})

    native_schemas = {
        "FileEnvelope": file_envelope.FileEnvelope.json_schema(),
        "WriterIdentity": file_envelope.WriterIdentity.model_json_schema(),
        "RowIdentity": file_envelope.RowIdentity.model_json_schema(),
        "FeedHealthRow": FeedHealthRow.json_schema(),
        "TaskPerformanceRow": TaskPerformanceRow.json_schema(),
        "AcceptedActiveSlice": AcceptedActiveSlice.model_json_schema(),
        "LifecycleChange": LifecycleChange.model_json_schema(),
        "StoryClustersRow": StoryClustersRow.json_schema(),
        "StoryGroupingRow": StoryGroupingRow.json_schema(),
    }
    for name, native in native_schemas.items():
        typescript = typescript_schemas[name]
        assert normalized_shape(typescript, typescript) == normalized_shape(native, native)

    assert list(typescript_schemas["TaskPerformanceRow"]["properties"]) == list(
        native_schemas["TaskPerformanceRow"]["properties"]
    )
    assert typescript_schemas["__footer_keys"] == list(file_envelope._KEYS)
    assert set(typescript_schemas["__optional_footer_keys"]) == file_envelope._OPTIONAL_KEYS
    versions = typescript_schemas["__envelope_versions"]
    assert len(versions) == len(set(versions))
    assert set(versions) == set(file_envelope._ENVELOPE_VERSIONS)
    assert typescript_schemas["__file_envelope_version"] == file_envelope.FileEnvelope.schema_version()
    assert typescript_schemas["__row_identity_column_versions"] == dict(
        file_envelope.RowIdentity.__column_versions__
    )

    projections = typescript_schemas["__publication_inputs"]
    entry = PublicationEntry.model_json_schema()
    assert normalized_shape(projections["PublicationEntry"], projections["PublicationEntry"]) == normalized_shape(
        entry, entry
    )
    native_inventory = PublicationInventory.json_schema()
    projected_inventory = projections["PublicationInventory"]
    assert (
        typescript_schemas["__publication_input_versions"]["PublicationInventory"]
        == PublicationInventory.schema_version()
    )
    assert set(projected_inventory["properties"]) == {"version", "entries"}
    for name in projected_inventory["properties"]:
        native_field = native_inventory["properties"][name]
        typescript_field = projected_inventory["properties"][name]
        assert normalized_shape(
            {key: value for key, value in typescript_field.items() if key != "default"},
            projected_inventory,
        ) == normalized_shape(
            {key: value for key, value in native_field.items() if key != "default"},
            native_inventory,
        )


def test_council_record_fields_and_vocabularies_match(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.council_run_record import CouncilRunRecord, EvaluationStep, ShardOutcome

    native = CouncilRunRecord.json_schema()
    copied = typescript_schemas["CouncilRunRecord"]
    assert list(copied["properties"]) == list(native["properties"])
    assert normalized_shape(copied["properties"]["refused_ledger"], copied) == normalized_shape(
        native["properties"]["refused_ledger"], native,
    )
    assert copied["properties"]["evaluation_step"]["enum"] == [step.value for step in EvaluationStep]
    outcomes = [
        value
        for branch in copied["properties"]["outcome"]["anyOf"]
        for value in branch.get("enum", [branch.get("const")])
    ]
    assert sorted(outcomes) == sorted(outcome.value for outcome in ShardOutcome)
    assert CouncilRunRecord.schema_version() == copied["properties"]["version"]["const"]


def test_planner_reads_the_item_health_shape_the_model_declares() -> None:
    from idhazh.contracts.item_health import ItemHealthRow

    source = read_text(
        REPO_ROOT / "services/feed-ingest-plan/src/read-ledger-history/item-health-version.ts"
    )
    stamp = re.search(r'ITEM_HEALTH_ROW_SCHEMA_VERSION = "([^"]+)"', source)
    assert stamp is not None and stamp.group(1) == ItemHealthRow.schema_version()


def test_task_performance_kind_and_boundary_rules_agree(typescript_schemas: dict[str, Any]) -> None:
    cases = task_performance_cases()
    native_results = typescript_schemas["__task_performance_cases"]
    for (name, (payload, accepted)), ts_accepted in zip(cases.items(), native_results, strict=True):
        assert ts_accepted is accepted, name
        if accepted:
            TaskPerformanceRow.model_validate(payload)
        else:
            with pytest.raises(ValidationError):
                TaskPerformanceRow.model_validate(payload)


def test_worker_output_projections_name_only_fields_the_python_contracts_declare(
    typescript_schemas: dict[str, Any],
) -> None:
    """The reader a TypeScript service uses on a worker's saved item cannot drift from Python."""
    from idhazh.contracts.item_health import ItemHealthRow
    from idhazh.contracts.summary import Summary

    projections = typescript_schemas["__worker_output_inputs"]
    for name, native in {
        "WorkerSummary": Summary.json_schema(),
        "WorkerHealth": ItemHealthRow.json_schema(),
    }.items():
        projected = projections[name]
        for field, child in projected["properties"].items():
            assert field in native["properties"], f"{name}.{field} is not a Python field"
            assert (field in projected.get("required", [])) == (
                field in native.get("required", [])
            ), f"{name}.{field} differs in requiredness"
            assert normalized_shape(child, projected) == normalized_shape(
                native["properties"][field], native
            ), f"{name}.{field} differs in type, default or vocabulary"


def test_native_site_limit_projection_matches_pydantic_fields(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.knobs.retention import RetentionConfig

    projected = typescript_schemas["__publication_gate_bindings"]["siteLimitsSchema"]
    native = RetentionConfig.model_json_schema()
    assert set(projected["properties"]) == {"site_budget_mb", "pages_hard_cap_mb"}
    for field, child in projected["properties"].items():
        expected = native["properties"][field]
        for key in ("type", "minimum", "default"):
            assert child.get(key) == expected.get(key), f"{field}.{key} differs"
        # JavaScript cannot represent integers beyond this bound exactly.
        assert child["maximum"] == expected.get("maximum", (1 << 53) - 1), field


def test_native_publication_inventory_projection_matches_pydantic_fields(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.publication_inventory import PublicationInventory

    projected = typescript_schemas["__publication_gate_contract_schemas"]["PublicationInventory"]
    native = PublicationInventory.json_schema()
    assert set(projected["properties"]) == set(native["properties"])
    assert set(projected.get("required", [])) == set(native.get("required", []))
    for field, child in projected["properties"].items():
        assert normalized_shape(child, projected) == normalized_shape(
            native["properties"][field], native
        ), f"PublicationInventory.{field} differs in type, default or vocabulary"


def test_native_summary_input_settings_match_the_python_contracts() -> None:
    from idhazh.contracts.app_config import AppConfig
    from idhazh.contracts.sources import Sources

    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native summary-input contract binding"

    source_config = json.loads((REPO_ROOT / "config" / "sources.json").read_text(encoding="utf-8"))
    sources = Sources.model_validate(source_config)
    app_config = json.loads((REPO_ROOT / "config" / "idhazh.json").read_text(encoding="utf-8"))

    minimal_source = {
        "feeds": [{
            "id": "live-feed", "title": "Live feed",
            "url": "https://example.test/live", "tier": 1,
        }],
        "salience": [],
    }
    source_cases = [
        minimal_source,
        minimal_source | {
            "retired": [{
                "id": "retired-feed", "title": "Retired feed",
                "url": "https://example.test/retired", "tier": 1,
                "status": "retired", "retired_on": "2026-12-01",
            }],
        },
        minimal_source | {
            "retired": [{
                "id": "live-feed", "title": "Duplicate feed",
                "url": "https://example.test/duplicate", "tier": 1,
                "status": "retired", "retired_on": "2026-12-01",
            }],
        },
        minimal_source | {"feeds": [{**minimal_source["feeds"][0], "id": "Not a slug"}]},
        minimal_source | {"feeds": [{**minimal_source["feeds"][0], "title": ""}]},
    ]
    source_expected: list[dict[str, bool | dict[str, str] | None]] = []
    for payload in source_cases:
        try:
            validated_source = Sources.model_validate(payload)
        except ValidationError:
            source_expected.append({"accepted": False, "feedNames": None})
        else:
            source_expected.append({
                "accepted": True,
                "feedNames": {feed.id: feed.title for feed in validated_source.known_feeds()},
            })

    app_without_extract = {key: value for key, value in app_config.items() if key != "extract"}
    app_with_invalid_cap = app_config | {
        "extract": app_config["extract"] | {"truncation_cap_tokens": 255},
    }
    app_cases = [app_config, app_without_extract, app_with_invalid_cap]
    app_expected: list[dict[str, bool | int | None]] = []
    for payload in app_cases:
        try:
            validated_app = AppConfig.model_validate(payload)
        except ValidationError:
            app_expected.append({"accepted": False, "capTokens": None})
        else:
            app_expected.append({
                "accepted": True,
                "capTokens": validated_app.extract.truncation_cap_tokens,
            })

    completed = subprocess.run(
        [bun, "run", "test/summary-input-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({
            "appConfigs": app_cases,
            "sourceCases": source_cases,
            "sourceConfig": source_config,
        }),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
    )
    native = json.loads(completed.stdout)
    assert list(native["feedNames"].items()) == [
        (feed.id, feed.title) for feed in sources.known_feeds()
    ]
    assert native["sourceResults"] == source_expected
    assert native["appResults"] == app_expected


def test_every_raw_and_compact_ledger_has_one_contract_owner() -> None:
    from idhazh.contracts.ledger_name import LedgerName
    from idhazh.contracts.ledgers import Grain, LedgersConfig

    registry = LedgersConfig.model_validate_json(
        (REPO_ROOT / "config" / "ledgers.json").read_text(encoding="utf-8")
    )
    registered = {
        entry.name
        for family in registry.families
        for entry in family.ledgers
        if entry.grain is Grain.RAW_AND_COMPACT
    }
    python_owned = {
        LedgerName(name) for name in python_owned_ledger_bindings()
    }
    typescript_owned = {
        LedgerName(name)
        for name in (
            "discovered-articles",
            "selected-articles",
            "rejected-articles",
            "feed-health-state",
            "plan-runs",
            "pair-verdicts",
            "threshold-history",
            "canary-runs",
            "canary-verdicts",
            "topic-quality",
            "topic-metrics",
            "topic-tree-cases",
            "topic-tree-verdicts",
            "tree-setting-trials",
            "pages-publications",
            "live-telemetry-runs",
            "gardener",
            "visual-prunes",
        )
    }
    assert not python_owned & typescript_owned
    assert python_owned | typescript_owned == registered


def test_python_owned_ledger_columns_match_pydantic_contracts(
    typescript_ledger_columns: dict[str, Any],
) -> None:
    bindings = python_owned_ledger_bindings()
    assert set(typescript_ledger_columns) == {
        export for _, export, _ in bindings.values()
    }
    for name, (model, export, declared_order) in bindings.items():
        expected = stored_columns(model)
        actual = typescript_ledger_columns[export]
        actual_columns = actual["columns"]
        if declared_order is None:
            assert actual_columns == expected, name
        else:
            assert [column["name"] for column in actual_columns] == list(
                declared_order
            ), name
            assert {column["name"]: column for column in actual_columns} == {
                column["name"]: column for column in expected
            }, name
        assert actual["schemaVersion"] == model.schema_version(), name
        assert actual["refusesUnknownKeys"] is True, name
        assert model.model_config.get("extra") == "forbid", name


def test_python_owned_publication_columns_match_pydantic_contracts(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.ledgers import LedgersConfig

    bindings = python_owned_ledger_bindings()
    projection_names = {
        "run-shards",
        "seen",
        "feed-health",
        "feed-retirements",
        "visual-design-attempts",
        "item-health",
        "harvest-corpus-runs",
        "summary-quality-evals",
        "published",
        "counterfactual-scores",
        "selected-top-stories",
        "selection-runs",
    }
    published = typescript_schemas["__publication_gate_bindings"]
    projections = published["pythonOwnedLedgerProjections"]
    registry = LedgersConfig.model_validate_json(
        (REPO_ROOT / "config" / "ledgers.json").read_text(encoding="utf-8")
    )
    assert set(projections) <= {
        ledger.value for ledger in registry.data_explorer_ledgers
    }
    assert set(projections) == projection_names
    for name, projection in projections.items():
        model, _, _ = bindings[name]
        assert projection["schemaVersion"] == model.schema_version(), name
        assert projection["fields"] == stored_columns(
            model, column_type=True
        ), name


def test_shared_ledger_contract_cases_match_pydantic_models(
    typescript_ledger_rules: dict[str, Any],
) -> None:
    bindings = python_owned_ledger_bindings()
    shared_exports = {
        "SeenRowContract": "seen",
        "FeedRetirementRowContract": "feed-retirements",
        "CounterfactualScoreRowContract": "counterfactual-scores",
        "StrictPublishedRowContract": "published",
    }
    assert set(shared_exports) <= set(typescript_ledger_rules)
    for export, ledger in shared_exports.items():
        model = bindings[ledger][0]
        copied = typescript_ledger_rules[export]
        native = model.json_schema()
        assert copied["meta"]["version"] == model.schema_version(), ledger
        held = copied["meta"]["changelog"]
        assert held == [
            {
                "version": line.version,
                "change": line.change,
                "why": line.why,
            }
            for line in model.__changelog__[: len(held)]
        ]
        assert len(held) >= min(len(model.__changelog__), 4)
        assert list(copied["jsonSchema"]["properties"]) == list(
            native["properties"]
        )
        assert normalized_shape(
            copied["jsonSchema"], copied["jsonSchema"]
        ) == normalized_shape(native, native)
        for case in copied["cases"]:
            try:
                model.model_validate(case["row"])
            except ValidationError:
                python_accepts = False
            else:
                python_accepts = True
            assert python_accepts is case["accepted"] is case["typescript"], (
                ledger,
                case["name"],
            )


def test_native_host_snapshot_matches_the_authoritative_contract() -> None:
    from idhazh.contracts.host_fingerprint import (
        HOST_HARDWARE_VERSION,
        HostFingerprintRow,
        HostHardwareRow,
    )

    snapshot = json.loads(
        (
            REPO_ROOT
            / "tests"
            / "fixtures"
            / "host-fingerprints"
            / "host-schema.json"
        ).read_text(encoding="utf-8")
    )
    columns = model_columns(HostFingerprintRow)
    assert all(column["type"]["kind"] == "scalar" for column in columns)
    assert list(snapshot["columns"].items()) == [
        (column["name"], column["type"]["scalar"]) for column in columns
    ]
    assert snapshot["required"] == [
        column["name"] for column in columns if not column["nullable"]
    ]
    row = HostFingerprintRow.model_validate(snapshot["row"])
    assert row.model_dump(mode="json") == snapshot["row"]

    model_fields = {
        "model_load_ms",
        "server_prompt_tokens",
        "server_prompt_seconds",
    }
    hardware = {
        key: value for key, value in snapshot["row"].items()
        if key not in model_fields
    } | {"version": HOST_HARDWARE_VERSION, "job": "record-hardware"}
    captured = HostHardwareRow.model_validate(hardware)
    assert captured.model_dump(mode="json") == hardware
    hardware_columns = [
        (column["name"], column["type"]["scalar"])
        for column in model_columns(HostHardwareRow)
    ]
    assert hardware_columns == [
        item for item in snapshot["columns"].items() if item[0] not in model_fields
    ]
    normalized = HostFingerprintRow.model_validate({**hardware, "job": None})
    assert HostFingerprintRow.from_csv_row(normalized.csv_row()) == normalized


def test_host_compatibility_vocabularies_match_python_contracts(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.base import ServerJob
    from idhazh.contracts.host_fingerprint import (
        HOST_FINGERPRINT_READ_VERSIONS,
        HOST_FINGERPRINT_VERSION,
        HOST_HARDWARE_VERSION,
        HOST_MODEL_FIELDS,
        LEGACY_CPU_FIELDS,
        LEGACY_HOST_VERSIONS,
        RETIRED_HOST_CLOCK,
    )

    bindings = typescript_schemas["__publication_gate_bindings"]
    host = bindings["hostCompatibility"]
    assert host["fingerprintVersion"] == HOST_FINGERPRINT_VERSION
    assert host["hardwareVersion"] == HOST_HARDWARE_VERSION
    assert host["legacyVersions"] == list(LEGACY_HOST_VERSIONS)
    assert host["fingerprintReadVersions"] == sorted(HOST_FINGERPRINT_READ_VERSIONS)
    assert host["legacyCpuFields"] == sorted(LEGACY_CPU_FIELDS)
    assert host["modelFields"] == sorted(HOST_MODEL_FIELDS)
    assert host["retiredClock"] == RETIRED_HOST_CLOCK
    assert bindings["serverJobs"] == [job.value for job in ServerJob]


def test_native_site_gate_checks_historical_writer_files_without_planner_files(
    tmp_path: Path,
) -> None:
    from idhazh.contracts import AppConfig
    from idhazh.contracts.base import ServerJob
    from idhazh.contracts.feed_retirement import FeedRetirementRow, RetirementCause
    from idhazh.contracts.file_envelope import WriterIdentity
    from idhazh.contracts.ledger_name import LedgerName
    from idhazh.contracts.ledgers import LedgersConfig

    day, run_id = "2026-11-19", "2026-11-19-2"
    row = FeedRetirementRow(
        version=FeedRetirementRow.schema_version(), feed_id="example-feed",
        endpoint_key="a" * 64, retired_on=day, decided_by_run=run_id,
        cause=RetirementCause.HTTP_410, evidence_run_ids=("2026-11-19-1",),
    )
    writer = WriterIdentity(
        run_id=run_id, attempt=1, job=ServerJob.RUN_TASKS,
        shard=0, producer="validation", git_sha="a" * 40,
    )
    name = LedgerName.FEED_RETIREMENTS
    site = tmp_path / "build"
    registry = LedgersConfig.from_json(
        (REPO_ROOT / "config" / "ledgers.json").read_text(encoding="utf-8")
    )
    family = next(family for family in registry.families if any(
        entry.name is name for entry in family.ledgers
    ))
    entry = next(entry for entry in family.ledgers if entry.name is name)
    settings = AppConfig.from_json(
        (REPO_ROOT / "config" / "idhazh.json").read_text(encoding="utf-8")
    ).ledger
    bun = shutil.which("bun")
    assert bun, "Install Bun to write the historical site fixture"
    writer_source = REPO_ROOT / "packages/ledger-file-writer"
    common_source = REPO_ROOT / "packages/common-contracts"
    script = f"""
import {{ FeedRetirementRowContract }} from {json.dumps((common_source / "src/index.ts").as_uri())};
import {{ createUnitId, persistLedger }} from {json.dumps((writer_source / "src/index.ts").as_uri())};
import {{ serializeParquet }} from {json.dumps((writer_source / "src/parquet/wasm-serializer.ts").as_uri())};
import initializeWasm, {{ readMetadata, readParquet }} from "parquet-wasm/esm";
import {{ tableFromIPC }} from "apache-arrow";
import {{ readFile, writeFile }} from "node:fs/promises";
import {{ join }} from "node:path";
const request = JSON.parse(await Bun.stdin.text());
const unitId = createUnitId({{
  ledger: request.ledger, covers: request.covers, runId: request.writer.run_id,
  job: request.writer.job, pipelineName: request.writer.pipeline_name,
  taskName: request.writer.task_name, shard: request.writer.shard,
  producer: request.writer.producer,
}});
const result = await persistLedger({{
  ...request.input, rowContract: FeedRetirementRowContract,
  period: {{ tier: "compact", period: "daily", covers: request.covers, builtFrom: 1 }},
  rows: [{{ identity: {{
    ledger: request.ledger, covers: request.covers, run_id: request.writer.run_id,
    attempt: request.writer.attempt, job: request.writer.job,
    pipeline_name: request.writer.pipeline_name, task_name: request.writer.task_name,
    shard: request.writer.shard, unit_id: unitId,
  }}, row: request.row }}],
}});
if (result.status !== "written") throw new Error("historical fixture was not written");
const file = result.files[0];
const target = join(request.input.outputRoot, file.path);
const bytes = await readFile(target);
await initializeWasm();
const metadata = readMetadata(bytes);
const values = new Map([...metadata.fileMetadata().keyValueMetadata()]
  .filter(([key]) => key !== "ARROW:schema"));
values.set("writer", "idhazh.ledger.parquet");
metadata.free();
const table = tableFromIPC(readParquet(bytes).intoIPCStream());
const rendered = await serializeParquet(table, values, request.input.ledgerSettings.compression_compact);
await writeFile(target, rendered.data);
process.stdout.write(JSON.stringify(file.path));
"""
    request = {
        "ledger": name.value,
        "covers": day,
        "row": row.model_dump(mode="json"),
        "writer": writer.model_dump(mode="json"),
        "input": {
            "ledger": name.value,
            "outputRoot": str(site / "state"),
            "writerContext": writer.model_dump(mode="json"),
            "registryEntry": {
                "name": entry.name.value,
                "family": family.name,
                "grain": entry.grain.value,
                "lifecycle_status": family.lifecycle_status.value,
                "prefix": list(entry.prefix),
            },
            "ledgerSettings": settings.model_dump(
                mode="json",
                include={"format", "compression_raw", "compression_compact"},
            ),
        },
    }
    completed = subprocess.run(
        [bun, "-e", script],
        cwd=writer_source,
        input=json.dumps(request),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr
    result = subprocess.run(
        [bun, "run", "src/check-built-site.ts", "--site-tree", str(site)],
        cwd=REPO_ROOT / "tools" / "check-publication",
        text=True, capture_output=True, check=True,
    )
    assert "published-columns checked 1 registered Parquet file" in result.stdout


def test_harvest_receipt_preserves_observation_cells_without_claiming_preparation_landed() -> None:
    from idhazh.contracts.article_corpus import CorpusObservation
    from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun

    observation = CorpusObservation.model_validate({
        "version": "2026-12-06", "run_id": "2026-12-06-1", "attempt": 1,
        "git_sha": "a" * 40, "digest_date": "2026-12-05", "trigger": "manual",
        "observed_at_utc": "2026-12-06T00:00:00.123Z",
        "status": "failed", "input_coverage": "unknown", "fault_reason": "interrupted",
    })
    receipt_cells = observation.model_dump(exclude={"git_sha"}) | {"date": "2026-12-06"}
    receipt = HarvestCorpusRun.model_validate(receipt_cells)
    assert receipt.model_dump(exclude={"date"}) == observation.model_dump(exclude={"git_sha"})
    assert receipt.rows_before is None and receipt.observed_items is None
    assert set(HarvestCorpusRun.model_fields) == (
        set(CorpusObservation.model_fields) - {"git_sha"} | {"date"}
    )
    native = CorpusObservation.json_schema()
    public = HarvestCorpusRun.json_schema()
    for name in ("trigger", "input_coverage", "fault_reason"):
        assert normalized_shape(public["properties"][name], public) == normalized_shape(
            native["properties"][name], native,
        )
    assert set(public["properties"]["status"]["enum"]) == (
        set(native["properties"]["status"]["enum"]) - {"prepared"} | {"applied"}
    )
    for changes in (
        {"status": "prepared"},
        {"status": "applied"},
        {"date": "2026-12-05"},
        {"rows_before": 2, "rows_after": 4, "new_rows": 2, "evicted_rows": 1},
        {"month_target_rows": 2, "month_replaced_after": 3},
        {"eligible_articles": 1, "truncated_candidates": 2},
        {"source_url": "https://example.org/article"},
    ):
        with pytest.raises(ValidationError):
            HarvestCorpusRun.model_validate(receipt_cells | changes)


def test_css_projection_tracks_appearance_owner() -> None:
    from idhazh.contracts.appearance_config import AppearanceConfig
    from idhazh.contracts.knobs.reader_palette import (
        DARK_CONFIDENCE_COLORS,
        LIGHT_CONFIDENCE_COLORS,
    )

    cases = [
        {},
        {"story_comparison_colors": {}},
        {"story_comparison_colors": {"light": {"measure": "#000000"}}},
        {"frame": {"reading_max_px": 1500, "console_max_px": 1200}},
        {"frame": {"gutter_min_px": 32, "gutter_max_px": 16}},
        {"frame": {"zone_rail_rem": 24, "zone_aside_rem": 12}},
        {"frame": None},
        {"theme": {"surface_tint_alpha": 0.16}},
        {"theme": {"movement_good_light": "#96453a"}},
        {"motion": {"duration_fast_ms": 250}},
        {"chart": {"palette": "unknown"}},
        {"console_style": {"layout": {"rail_width_rem": 7}}},
        {"console_style": {"layout": {"rail_width_rem": None}}},
        {"console_style": {"typography": {"ui_face": "unknown"}}},
        {"console_style": {"typography": {"body": {"size_rem": 2}}}},
        {"console_style": {"colors": {"light": {"categorical": ["#000000"] * 8}}}},
        {"reader_palette": {"light": {"sentiment": {
            "positive": {"bg": "#1a7f4b", "text": "#000000", "border": "#ffffff"},
        }}}},
        {"reader_palette": {"light": {"label_ramp": {"count": 5}}}},
        {"reader_palette": {"light": {"label_ramp": {"bg_lightness": 0.36}}}},
        {"story_comparison_colors": {"light": {"above_zero": "#a02b43"}}},
    ]
    completed = subprocess.run(
        [shutil.which("bun") or "bun", "run", "tests/appearance-binding.ts"],
        cwd=REPO_ROOT / "frontend",
        input=json.dumps(cases),
        env=os.environ | {
            "NODE_PATH": os.pathsep.join(filter(None, (
                str(REPO_ROOT / "packages" / "common-contracts" / "node_modules"),
                os.environ.get("NODE_PATH", ""),
            ))),
        },
        text=True,
        capture_output=True,
        check=True,
    )
    native = json.loads(completed.stdout)
    owner = AppearanceConfig.model_validate({})
    for section in (owner.frame, owner.theme, owner.motion):
        for name, value in section.model_dump(mode="json").items():
            if name in native["defaults"]:
                assert native["defaults"][name] == value, name
    assert native["consoleDefaults"] == owner.console_style.model_dump(mode="json")
    assert native["readerDefaults"] == owner.reader_palette.model_dump(mode="json")
    assert native["comparisonDefaults"] == owner.story_comparison_colors.model_dump(mode="json")
    assert native["confidence"]["light"] == sorted(LIGHT_CONFIDENCE_COLORS)
    assert native["confidence"]["dark"] == sorted(DARK_CONFIDENCE_COLORS)
    for case, accepted in zip(cases, native["results"], strict=True):
        try:
            AppearanceConfig.model_validate(case)
            expected = True
        except ValidationError:
            expected = False
        assert accepted == expected, case

    python_schema = AppearanceConfig.model_json_schema()

    def dereference(node: dict[str, Any]) -> dict[str, Any]:
        if "$ref" in node:
            return cast(dict[str, Any], python_schema["$defs"][node["$ref"].split("/")[-1]])
        return node

    def compare_projection(projected: dict[str, Any], source: dict[str, Any], path: str) -> None:
        source = dereference(source)
        if "anyOf" in projected:
            assert "anyOf" in source, path
            for native_branch, python_branch in zip(projected["anyOf"], source["anyOf"], strict=True):
                compare_projection(native_branch, python_branch, path)
            return
        for keyword in (
            "type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
            "minItems", "maxItems", "pattern", "enum",
        ):
            if keyword in projected or keyword in source:
                assert projected.get(keyword) == source.get(keyword), (path, keyword)
        if "properties" in projected:
            source_properties = source["properties"]
            for name, child in projected["properties"].items():
                assert name in source_properties, f"{path}.{name}"
                compare_projection(child, source_properties[name], f"{path}.{name}")
        if "items" in projected and isinstance(projected["items"], dict):
            if isinstance(source.get("items"), dict):
                compare_projection(projected["items"], source["items"], f"{path}[]")

    compare_projection(native["schema"], python_schema, "appearance")
