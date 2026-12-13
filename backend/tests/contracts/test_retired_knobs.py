"""Is a config still spelling a knob this build removed refused by name?"""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, read_text

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.collect import (
    RETIRED_PLAN_SETTINGS,
    SUPERSEDED_COLLECT_NAMES,
    CollectConfig,
)
from idhazh.contracts.knobs.console import ConsoleConfig
from idhazh.contracts.knobs.observability import SUPERSEDED_RETENTION_NAMES, ObservabilityConfig
from idhazh.contracts.knobs.placement import (
    CLUSTER_RECIPE_FILE,
    RETIRED_ASSEMBLE_SETTINGS,
    SUPERSEDED_ASSEMBLE_NAMES,
    AssembleConfig,
)
from idhazh.contracts.taxonomy import Taxonomy

pytestmark = pytest.mark.contract

PLANNER_FILE = " in config/feed-ingest-plan.json"


@pytest.mark.parametrize(
    ("removed", "value"),
    [
        ("pan_days", 7),
        ("zoom_factor", 1.5),
        ("band_outlier_rows", 10),
        ("plot_min_fill_share", 0.85),
        ("panel_groups", []),
        ("judged_panel_ids", []),
        ("precision_axis_multiple", 10.0),
    ],
)
def test_a_console_knob_with_no_surviving_reader_is_refused(removed: str, value: object) -> None:
    with pytest.raises(ValidationError) as raised:
        ConsoleConfig.model_validate({removed: value})
    assert raised.value.errors()[0]["loc"] == (removed,)
    assert raised.value.errors()[0]["type"] == "extra_forbidden"


def test_the_council_block_is_refused_naming_its_own_file() -> None:
    with pytest.raises(ValidationError) as refused:
        AppConfig.model_validate({"council": {}})
    assert "config.council" in str(refused.value)
    assert "config/llm_council.json" in str(refused.value)


def test_a_config_still_carrying_a_removed_knob_is_refused_by_name() -> None:
    """Decision 2: a removed knob fails loudly and names what to use instead.

    Every model here forbids unknown keys, so all three names already failed -
    with "extra inputs are not permitted", which does not tell an operator where
    their number went. Ignoring the key would be worse still: an edit that takes
    no effect is a value somebody believes.

    The old value is not carried forward either. `keep_months` was set against a
    check that compared `months * 30` against the console window instead of the
    shards that window selects, so honouring it would honour the defect.
    """
    for block, removed, successor in (
        (
            "observability",
            "keep_months",
            "series.full-grain.value in config/gardener/telemetry-aggregate.json",
        ),
        (
            "observability",
            "hard_delete_after_months",
            "series.aggregate in config/gardener/telemetry-aggregate.json",
        ),
        ("collect", "quarantine_after_failures", "availability_strikes_before_rest"),
    ):
        model = ObservabilityConfig if block == "observability" else CollectConfig
        with pytest.raises(ValidationError) as raised:
            model.model_validate({removed: 13})
        assert f"{block}.{removed}" in str(raised.value)
        assert successor in str(raised.value)


def test_an_age_whose_store_is_gone_says_so_instead_of_naming_a_successor() -> None:
    """The ledgers these three governed were deleted, so there is nowhere to send the value.

    `refuse_a_removed_knob` reads an empty replacement as "gone and nothing
    replaces it". Pointing the two ages at the eval ledger's own windows would be
    worse than silence: they govern the `summary-quality-evals` ledger, which is still there,
    so an operator would move their number onto a live ledger's age. And
    `runtime_counters_scrape` switched off a row in a ledger that no longer
    exists, so honouring it today would switch off nothing at all.
    """
    for removed, value in (
        ("public_scores_keep_months", 13),
        ("public_feed_health_keep_months", 13),
        ("runtime_counters_scrape", False),
        ("public_telemetry_keep_months", 13),
        ("public_run_timeline_keep_months", 13),
        ("telemetry_publish", False),
        ("visual_aggregate_keep_months", 14),
    ):
        with pytest.raises(ValidationError, match="nothing replaces it") as raised:
            ObservabilityConfig.model_validate({removed: value})
        assert f"observability.{removed}" in str(raised.value)


def test_every_removed_name_is_sent_somewhere_or_said_to_be_gone() -> None:
    """The map is what the refusal message reads, so it is the map that is asserted.

    Every cleanup age that left `observability` went to the declaration of the
    gardener task that spends it, so its replacement names that file. The two
    score ages also say why no number is set there: every eval row is kept for
    ever.
    """
    assert dict(SUPERSEDED_COLLECT_NAMES) == {
        "quarantine_after_failures": "availability_strikes_before_rest",
        **RETIRED_PLAN_SETTINGS,
    }
    gone = {
        "public_scores_keep_months",
        "public_feed_health_keep_months",
        "runtime_counters_scrape",
        "public_telemetry_keep_months",
        "public_run_timeline_keep_months",
        "telemetry_publish",
        "visual_aggregate_keep_months",
    }
    assert {name for name, successor in SUPERSEDED_RETENTION_NAMES.items() if not successor} == gone
    for name, successor in SUPERSEDED_RETENTION_NAMES.items():
        if successor:
            assert " in config/gardener/" in successor and ".json" in successor, (
                f"observability.{name} is sent to {successor!r}, which names no declaration"
            )
    for name in ("scores_full_grain_months", "score_archive_keep_months"):
        assert "keeps every eval row for ever" in SUPERSEDED_RETENTION_NAMES[name]


def test_an_unrelated_knob_in_a_block_with_no_removed_name_is_untouched() -> None:
    """The refusal fires on the removed name and on nothing else."""
    assert ObservabilityConfig.model_validate({"sample_rate": 0.5}).sample_rate == 0.5
    assert CollectConfig.model_validate(
        {"availability_strikes_before_rest": 3}
    ).availability_strikes_before_rest == 3


def test_the_prune_block_is_refused_naming_both_collection_declarations() -> None:
    """The two collections' ages left for the declarations of the tasks that prune them.

    An old local config that still carries the block would otherwise fail with
    "extra inputs are not permitted", and its operator would not know the age
    they set now lives in two files under `config/gardener/`.
    """
    old = {
        "collections": {"workflow-artifacts": {"retain_days": 30, "max_deletes_per_run": 50}},
        "dry_run": True,
    }
    with pytest.raises(ValidationError) as raised:
        AppConfig.model_validate({"prune": old})
    refusal = str(raised.value)
    assert "config.prune is now window.value in config/gardener/workflow-artifacts.json" in refusal
    assert "config/gardener/workflow-runs.json" in refusal
    for successor in ("workflow-artifacts", "workflow-runs"):
        assert (CONFIG_DIR / "gardener" / f"{successor}.json").is_file(), successor


def test_a_setting_only_the_python_plan_read_is_refused_by_name() -> None:
    """A current config still spelling one is told where it went, or that it is gone."""
    for name, successor in RETIRED_PLAN_SETTINGS.items():
        with pytest.raises(ValidationError) as raised:
            CollectConfig.model_validate({name: 1})
        if not successor:
            expected = f"collect.{name} is gone and nothing replaces it"
        else:
            expected = f"collect.{name} is now {successor if '.' in successor else f'collect.{successor}'}"
        assert expected in str(raised.value)


def test_a_file_dated_before_the_plan_settings_left_loses_them_on_read() -> None:
    """The day before the removal still loads; a file written after it must not spell them."""
    payload = json.loads(read_text(CONFIG_DIR / "idhazh.json"))
    payload["collect"] = {**payload["collect"], **dict.fromkeys(RETIRED_PLAN_SETTINGS, 1)}

    payload["version"] = "2026-12-12"
    migrated = AppConfig.model_validate(payload).model_dump(mode="json")
    assert set(RETIRED_PLAN_SETTINGS).isdisjoint(migrated["collect"])

    payload["version"] = AppConfig.schema_version()
    with pytest.raises(ValidationError, match=r"collect\.max_per_source is gone"):
        AppConfig.model_validate(payload)


def test_every_successor_a_refusal_names_exists() -> None:
    """Pointing at a successor that does not exist is the same defect one level down."""
    planner = json.loads(read_text(CONFIG_DIR / "feed-ingest-plan.json"))
    for name, successor in RETIRED_PLAN_SETTINGS.items():
        if successor.endswith(PLANNER_FILE):
            node = planner
            for part in successor.removesuffix(PLANNER_FILE).split("."):
                assert part in node, f"collect.{name} is sent to {successor!r}, which does not exist"
                node = node[part]
        elif successor == "taxonomy.source_tiers":
            assert "source_tiers" in Taxonomy.model_fields
        elif successor:
            assert successor in CollectConfig.model_fields, f"collect.{name} -> {successor}"

    cluster_recipe = json.loads(
        read_text(CONFIG_DIR / CLUSTER_RECIPE_FILE.removeprefix("config/"))
    )
    suffix = f" in {CLUSTER_RECIPE_FILE}"
    for name, successor in SUPERSEDED_ASSEMBLE_NAMES.items():
        assert successor.endswith(suffix), f"assemble.{name} -> {successor}"
        node = cluster_recipe
        for part in successor.removesuffix(suffix).split("."):
            assert part in node, f"assemble.{name} is sent to {successor!r}, which does not exist"
            node = node[part]


def test_retired_assemble_clustering_settings_refuse_current_and_discard_pre_2026_12_13() -> None:
    """Story-clustering settings moved to config/cluster-stories/presets/initial.json."""
    for name, successor in SUPERSEDED_ASSEMBLE_NAMES.items():
        with pytest.raises(ValidationError) as raised:
            AssembleConfig.model_validate({name: 1})
        assert f"assemble.{name} is now {successor}" in str(raised.value)

    payload = json.loads(read_text(CONFIG_DIR / "idhazh.json"))
    payload["assemble"] = {
        **payload["assemble"],
        "group_identical_titles": True,
        "same_story": {"floor_min": 0.85},
        "same_story_window_hours": 36.0,
    }
    payload["version"] = "2026-12-12"
    migrated = AppConfig.model_validate(payload).model_dump(mode="json")
    assert set(RETIRED_ASSEMBLE_SETTINGS).isdisjoint(migrated["assemble"])

    payload["version"] = AppConfig.schema_version()
    for name, successor in RETIRED_ASSEMBLE_NAMES_FOR_APP.items():
        single = {**payload, "assemble": {**migrated["assemble"], name: 1}}
        with pytest.raises(ValidationError) as raised:
            AppConfig.model_validate(single)
        assert f"assemble.{name} is now {successor}" in str(raised.value)


RETIRED_ASSEMBLE_NAMES_FOR_APP = RETIRED_ASSEMBLE_SETTINGS
