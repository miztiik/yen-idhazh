"""Do the native TypeScript copies still match the Python-owned contracts?"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, cast

import pytest
from pydantic import ValidationError
from support.paths import REPO_ROOT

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
    return cast(dict[str, Any], json.loads(completed.stdout))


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


def test_native_typescript_shapes_match_the_python_owned_contracts(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts import file_envelope
    from idhazh.contracts.feed_health import FeedHealthRow
    from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
    from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow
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
        "CanaryRunRow": CanaryRunRow.json_schema(),
        "CanaryVerdictRow": CanaryVerdictRow.json_schema(),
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


def test_accepted_story_cluster_days_matches_typescript_retention() -> None:
    from datetime import date

    from utilities.digest_assemble import accepted_days

    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native TypeScript contract binding gate"
    script = """
import { resolve } from "node:path";
import { acceptedStoryClusterDays } from "./src/index.ts";

const configDir = resolve("../../config");
const probes = ["2026-12-06", "2026-12-15", "2029-12-31", "2030-01-01"];
const out: Record<string, string[]> = {};
for (const probe of probes) {
  out[probe] = await acceptedStoryClusterDays(probe, configDir);
}
console.log(JSON.stringify(out));
"""
    completed = subprocess.run(
        [bun, "--no-install", "--eval", script],
        cwd=REPO_ROOT / "packages" / "ledger-file-writer",
        text=True,
        capture_output=True,
        check=True,
    )
    ts_days: dict[str, list[str]] = json.loads(completed.stdout)
    for stamp, expected in ts_days.items():
        actual = list(accepted_days(date.fromisoformat(stamp), config_dir=REPO_ROOT / "config"))
        assert actual == expected



def test_council_record_fields_and_refusal_vocabulary_match(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.council_run_record import CouncilRunRecord

    native = CouncilRunRecord.json_schema()
    copied = typescript_schemas["CouncilRunRecord"]
    assert list(copied["properties"]) == list(native["properties"])
    assert normalized_shape(copied["properties"]["refused_ledger"], copied) == normalized_shape(
        native["properties"]["refused_ledger"], native,
    )
    assert CouncilRunRecord.schema_version() == copied["properties"]["version"]["const"]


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
    from idhazh.telemetry.record import HEALTH_SUFFIX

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
    assert typescript_schemas["__worker_output_suffixes"]["health"] == HEALTH_SUFFIX


def test_native_publication_schema_copies_match_the_pydantic_contracts(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.app_config import AppConfig
    from idhazh.contracts.appearance_config import AppearanceConfig
    from idhazh.contracts.console_band import ConsoleBand
    from idhazh.contracts.digest_day import DigestDay
    from idhazh.contracts.digest_view import DigestView
    from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
    from idhazh.contracts.publication_inventory import PublicationInventory
    from idhazh.contracts.run_manifest import RunManifest
    from idhazh.contracts.search_index import SearchIndex

    native = {
        "AppConfig": AppConfig.json_schema(),
        "AppearanceConfig": AppearanceConfig.json_schema(),
        "ConsoleBand": ConsoleBand.json_schema(),
        "DigestDay": DigestDay.json_schema(),
        "DigestView": DigestView.json_schema(),
        "RunManifest": RunManifest.json_schema(),
        "SearchIndex": SearchIndex.json_schema(),
        "ModelGuardrailsCanaries": ModelGuardrailsCanariesConfig.model_json_schema(),
        "PublicationInventory": PublicationInventory.json_schema(),
    }
    assert typescript_schemas["__publication_contract_schemas"] == native


def test_native_summary_input_settings_match_the_python_contracts() -> None:
    from idhazh.contracts.app_config import AppConfig
    from idhazh.contracts.sources import Sources
    from idhazh.extract import words_at_token_cap

    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native summary-input contract binding"

    source_config = json.loads((REPO_ROOT / "config" / "sources.json").read_text(encoding="utf-8"))
    sources = Sources.model_validate(source_config)
    app_config = json.loads((REPO_ROOT / "config" / "idhazh.json").read_text(encoding="utf-8"))
    app = AppConfig.model_validate(app_config)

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
    source_expected = []
    for payload in source_cases:
        try:
            validated = Sources.model_validate(payload)
        except ValidationError:
            source_expected.append({"accepted": False, "feedNames": None})
        else:
            source_expected.append({
                "accepted": True,
                "feedNames": {feed.id: feed.title for feed in validated.known_feeds()},
            })

    app_without_extract = {key: value for key, value in app_config.items() if key != "extract"}
    app_with_invalid_cap = app_config | {
        "extract": app_config["extract"] | {"truncation_cap_tokens": 255},
    }
    app_cases = [app_config, app_without_extract, app_with_invalid_cap]
    app_expected = []
    for payload in app_cases:
        try:
            validated = AppConfig.model_validate(payload)
        except ValidationError:
            app_expected.append({"accepted": False, "capTokens": None})
        else:
            app_expected.append({
                "accepted": True,
                "capTokens": validated.extract.truncation_cap_tokens,
            })

    cap_tokens = [0, 1, 100, app.extract.truncation_cap_tokens - 1,
                  app.extract.truncation_cap_tokens, app.extract.truncation_cap_tokens + 1, 100_000]
    completed = subprocess.run(
        [bun, "run", "test/summary-input-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({
            "appConfigs": app_cases,
            "capTokens": cap_tokens,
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
    assert native["capWords"] == [words_at_token_cap(cap) for cap in cap_tokens]


def test_published_ledger_column_copy_matches_python_writers(
    typescript_schemas: dict[str, Any],
) -> None:
    from idhazh.contracts.file_envelope import RowIdentity
    from idhazh.contracts.host_fingerprint import (
        HOST_FINGERPRINT_VERSION,
        HOST_HARDWARE_VERSION,
        LEGACY_CPU_FIELDS,
        RETIRED_HOST_CLOCK,
    )
    from idhazh.contracts.ledger_name import LedgerName
    from idhazh.contracts.ledgers import LedgersConfig
    from idhazh.contracts.task_performance import TASK_PERFORMANCE_VERSION
    from idhazh.ledger import arrow_schema, host_storage, keys
    from idhazh.ledger.persist import _task_layout_columns, file_columns
    from idhazh.ledger.arrow_schema import ColumnType, LogicalField, LogicalType

    def type_shape(value: ColumnType | LogicalType, nullable: bool, column_type: bool) -> dict[str, Any]:
        if isinstance(value, ColumnType):
            return {
                "kind": "scalar",
                "nullable": nullable,
                "columnType": column_type,
                "scalar": value.value,
            }
        shape: dict[str, Any] = {
            "kind": value.kind,
            "nullable": nullable,
            "columnType": column_type,
        }
        if value.kind == "scalar":
            shape["scalar"] = value.scalar
        elif value.kind == "list":
            assert value.item_type is not None
            shape["itemNullable"] = value.item_nullable
            shape["itemType"] = type_shape(value.item_type, value.item_type.nullable, False)
        else:
            shape["fields"] = [field_shape(field) for field in value.fields]
        return shape

    def field_shape(field: LogicalField) -> dict[str, Any]:
        return {
            "name": field.name,
            "nullable": field.nullable,
            "type": type_shape(field.type, field.type.nullable, False),
        }

    def columns_shape(columns: tuple[Any, ...]) -> list[dict[str, Any]]:
        return [
            {
                "name": column.name,
                "nullable": column.nullable,
                "type": type_shape(
                    column.type,
                    column.nullable if isinstance(column.type, ColumnType) else column.type.nullable,
                    isinstance(column.type, ColumnType),
                ),
            }
            for column in columns
        ]

    copied = typescript_schemas["__published_ledger_columns"]
    registry = LedgersConfig.model_validate_json(
        (REPO_ROOT / "config" / "ledgers.json").read_text(encoding="utf-8")
    )
    assert copied["publishedLedgers"] == [
        ledger.value for ledger in registry.data_explorer_ledgers
    ]

    published = set(copied["publishedLedgers"])
    planner_ledgers = {
        "discovered-articles", "selected-articles", "feed-health-state", "plan-runs",
    }
    contract_ledgers = published - planner_ledgers
    assert set(copied["contracts"]) == contract_ledgers
    expected_contracts = {}
    for name in sorted(contract_ledgers):
        model = keys.door_contract(LedgerName(name))
        expected_contracts[name] = {
            "schemaVersion": model.schema_version(),
            "identityColumns": [
                {"name": column.name, "version": RowIdentity.__column_versions__.get(column.name, "")}
                for column in arrow_schema.columns_of(RowIdentity)
                if column.name not in model.model_fields
            ],
            "fields": columns_shape(file_columns(model)),
        }
    assert copied["contracts"] == expected_contracts

    host = copied["host"]
    assert host["hardwareVersion"] == HOST_HARDWARE_VERSION
    assert host["fingerprintVersion"] == HOST_FINGERPRINT_VERSION
    assert host["modelFields"] == sorted(host_storage._MODEL_CELLS)
    assert host["legacyCpuFields"] == sorted(LEGACY_CPU_FIELDS)
    assert host["retiredClockField"] == RETIRED_HOST_CLOCK
    expected_host_layouts = {}
    for historical in (False, True):
        for legacy_cpu in (False, True):
            for retired_clock in (False, True):
                key = f"{int(historical)}:{int(legacy_cpu)}:{int(retired_clock)}"
                expected_host_layouts[key] = columns_shape(host_storage.columns_for(
                    host_storage.HostLayout(historical, legacy_cpu, retired_clock)
                ))
    assert host["layouts"] == expected_host_layouts

    task = copied["taskPerformance"]
    envelope_versions = list(dict.fromkeys(
        layout["envelopeVersion"] for layout in task["layouts"]
    ))
    expected_layouts = set()
    for envelope_version in envelope_versions:
        for columns in _task_layout_columns(TASK_PERFORMANCE_VERSION, envelope_version):
            expected_layouts.add(json.dumps({
                "envelopeVersion": envelope_version,
                "fields": columns_shape(columns),
            }, sort_keys=True))
    actual_layouts = {
        json.dumps(layout, sort_keys=True) for layout in task["layouts"]
    }
    assert actual_layouts == expected_layouts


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
