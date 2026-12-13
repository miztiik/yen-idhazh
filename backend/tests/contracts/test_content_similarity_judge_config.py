"""Does the judge read its own required settings and revision date without changing its model?"""

import dataclasses
import io
import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request

import pytest
from support.bounded_judge import bounded_reply, bounded_settings, wire
from support.config import canary_config
from support.paths import CONFIG_DIR

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.content_similarity_judge.model_reader import ModelReader
from idhazh.contracts.story_similarity_pair_verdict import SameStoryVerdict
from idhazh.llm import server
from idhazh.similarity import judge, stamps

pytestmark = pytest.mark.contract


def declaration(root: Path, **changes: object) -> Path:
    """Write the named judge file and cluster recipe with real execution knobs."""
    cluster_settings = root / "cluster-stories" / "settings.json"
    cluster_settings.parent.mkdir(parents=True, exist_ok=True)
    cluster_settings.write_bytes((CONFIG_DIR / "cluster-stories" / "settings.json").read_bytes())
    preset_path = root / "cluster-stories" / "presets" / "initial.json"
    preset_path.parent.mkdir(parents=True, exist_ok=True)
    preset_raw = json.loads(
        (CONFIG_DIR / "cluster-stories" / "presets" / "initial.json").read_text(encoding="utf-8")
    )
    judge_changes = dict(changes)
    if "draw" in judge_changes:
        preset_raw["draw"] = judge_changes.pop("draw")
    preset_path.write_text(json.dumps(preset_raw), encoding="utf-8", newline="\n")

    path = root / "judges" / "content-similarity-judge.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.loads(
        (CONFIG_DIR / "judges" / "content-similarity-judge.json").read_text(encoding="utf-8")
    )
    raw.update(judge_changes)
    path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")
    return path


def known_answer_pairs(root: Path, **changes: object) -> Path:
    """Write the known-answer pairs file beside the judge's, with some keys changed."""
    path = root / "judges" / "content-similarity-canaries.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = canary_config().model_dump(mode="json", exclude_none=True)
    raw.update(changes)
    path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")
    return path


def committed(block: str) -> dict[str, object]:
    """One nested block of the committed judge or cluster-recipe file."""
    source_file = (
        CONFIG_DIR / "cluster-stories" / "presets" / "initial.json"
        if block == "draw"
        else CONFIG_DIR / "judges" / "content-similarity-judge.json"
    )
    raw = json.loads(source_file.read_text(encoding="utf-8"))
    return dict(raw[block])


def test_the_judge_reads_draw_from_cluster_recipe_and_thresholds_from_its_own_file(
    tmp_path: Path,
) -> None:
    settings = config.load(CONFIG_DIR)
    execution = judge_settings.load(CONFIG_DIR)
    raw = json.loads(
        (CONFIG_DIR / "judges" / "content-similarity-judge.json").read_text(encoding="utf-8")
    )
    assert "draw" not in raw
    expected = {
        name: raw[name] for name in type(execution).model_fields if name in raw
    } | {"draw": committed("draw")}
    assert execution.model_dump(mode="json") == expected
    digest = next(
        digest
        for digest in settings.digests
        if digest.path == "config/judges/content-similarity-judge.json"
    )
    assert len(digest.sha256) == 64

    path = declaration(tmp_path)
    duplicated = json.loads(path.read_text(encoding="utf-8")) | {"draw": committed("draw")}
    path.write_text(json.dumps(duplicated), encoding="utf-8", newline="\n")
    with pytest.raises(ValueError, match="draw moved"):
        judge_settings.load(tmp_path)


def test_a_written_judge_file_changes_the_sampler_and_the_stamp_together(tmp_path: Path) -> None:
    declaration(
        tmp_path,
        draw=committed("draw") | {"pair_budget": 7},
        flush_every_pairs=2,
        judge_temperature=0.4,
        bounded_thinking=None,
    )
    settings = dataclasses.replace(judge_settings.load_runtime(CONFIG_DIR), config_dir=tmp_path)
    prompt_file = settings.app.prompt_files.compare_articles
    prompt_path = tmp_path / prompt_file
    prompt_path.parent.mkdir(parents=True)
    prompt_path.write_bytes((CONFIG_DIR / prompt_file).read_bytes())
    execution = judge_settings.load(tmp_path)
    assert execution.draw.pair_budget == 7 and execution.flush_every_pairs == 2
    sampling = judge.decode_settings(settings)
    assert sampling["temperature"] == 0.4
    assert stamps.judge_inputs(settings).judge_temperature == 0.4
    assert sampling["seed"] == judge.entry_of(settings).sampling["seed"]
    assert sampling["top_p"] == judge.entry_of(settings).sampling["top_p"]


@pytest.mark.parametrize("override", [True, False], ids=["judge-override", "preset-fallback"])
def test_only_judge_completions_use_the_timeout_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, override: bool,
) -> None:
    settings = bounded_settings(tmp_path)
    preset_minutes = judge.entry_of(settings).request_timeout_minutes
    override_minutes = preset_minutes + 1
    path = tmp_path / judge_settings.JUDGE_FILE
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw.pop("request_timeout_minutes", None)
    if override:
        raw["request_timeout_minutes"] = override_minutes
    path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")

    timeouts: dict[str, set[float]] = {}

    def open_reply(outbound: Request, *, timeout: float) -> io.BytesIO:
        assert outbound.get_method() == "POST"
        route = urlsplit(outbound.full_url).path
        timeouts.setdefault(route, set()).add(timeout)
        data = outbound.data
        assert isinstance(data, bytes)
        payload = json.loads(data)
        assert route == "/v1/chat/completions"
        return io.BytesIO(wire(bounded_reply(payload, verdict=("YES",))))

    monkeypatch.setattr(server, "open_without_proxy", open_reply)
    host = tmp_path.name.replace("_", "-")
    reader = ModelReader.from_settings(settings, base_url=f"http://{host}.invalid:8080")

    result = reader.read_pair("One report.", "Another report.", settings=settings)
    assert result.verdict is SameStoryVerdict.YES and result.usable and result.calls == 2
    assert timeouts == {
        "/v1/chat/completions": {(override_minutes if override else preset_minutes) * 60},
    }


def test_the_legacy_judge_file_acquires_diagnostic_defaults_without_a_new_stamp(
    tmp_path: Path,
) -> None:
    path = declaration(tmp_path, version="2026-11-19")
    raw = json.loads(path.read_text(encoding="utf-8"))
    del raw["diagnostics"]
    path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")

    legacy = judge_settings.load(tmp_path)

    assert legacy.version == "2026-11-19"
    assert legacy.diagnostics.model_dump() == committed("diagnostics")
    assert legacy.draw.model_dump() == committed("draw")
    assert legacy.thresholds.model_dump() == raw["thresholds"]


@pytest.mark.parametrize("key", ["lower_slice_edge_ratio", "upper_slice_edge_ratio"])
@pytest.mark.parametrize("explicit_null", [False, True], ids=["missing", "null"])
def test_an_unset_taper_preserves_legacy_config(
    tmp_path: Path, key: str, explicit_null: bool,
) -> None:
    draw = committed("draw")
    draw.pop(key, None)
    if explicit_null:
        draw[key] = None
    declaration(tmp_path, draw=draw)

    settings = judge_settings.load(tmp_path).draw
    assert getattr(settings, key) is None
    assert key not in settings.model_dump()


@pytest.mark.parametrize(
    "key", ["draw", "thresholds", "flush_every_pairs", "judge_temperature", "version"]
)
def test_a_missing_owned_knob_is_refused_at_the_judge_reader(tmp_path: Path, key: str) -> None:
    path = declaration(tmp_path)
    if key == "draw":
        preset_path = tmp_path / "cluster-stories" / "presets" / "initial.json"
        preset_raw = json.loads(preset_path.read_text(encoding="utf-8"))
        del preset_raw["draw"]
        preset_path.write_text(json.dumps(preset_raw), encoding="utf-8", newline="\n")
    else:
        raw = json.loads(path.read_text(encoding="utf-8"))
        del raw[key]
        path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")
    with pytest.raises(ValueError, match=key):
        judge_settings.load(tmp_path)


@pytest.mark.parametrize(
    ("block", "changes", "refused"),
    [
        ("draw", {"slice_width": 0.03}, "does not divide 1"),
        ("draw", {"thin_band_half_width": 0.065}, "whole number of"),
        ("draw", {"thin_band_half_width": 0.005}, "whole number of"),
        ("draw", {"thin_slices_each_end": 6}, "thin_slices_each_end"),
        ("draw", {"coarse_slice_width": 0.035}, "whole number of"),
        ("draw", {"lower_slice_edge_ratio": 0.0}, "lower_slice_edge_ratio"),
        ("draw", {"lower_slice_edge_ratio": 1.01}, "lower_slice_edge_ratio"),
        ("draw", {"lower_slice_edge_ratio": True}, "lower_slice_edge_ratio"),
        ("draw", {"upper_slice_edge_ratio": 0.0}, "upper_slice_edge_ratio"),
        ("draw", {"upper_slice_edge_ratio": 1.01}, "upper_slice_edge_ratio"),
        ("draw", {"upper_slice_edge_ratio": True}, "upper_slice_edge_ratio"),
        ("draw", {"slice_overflow_factor": 0.99}, "slice_overflow_factor"),
        ("draw", {"min_pairs_per_slice": 0}, "min_pairs_per_slice"),
        (
            "draw",
            {
                "bucket_weights": {
                    "fully_dissimilar": 0,
                    "lower_thin": 20,
                    "middle_coarse": 10,
                    "upper_thin": 60,
                    "fully_similar": 5,
                }
            },
            "fully_dissimilar",
        ),
        (
            "draw",
            {"fully_similar": {"weight": 5, "minimum": 2, "maximum": 6}},
            "fully_similar",
        ),
        (
            "draw",
            {"fully_dissimilar": {"weight": 5, "minimum": 1, "maximum": 4}},
            "fully_dissimilar",
        ),
        ("draw", {"pair_budget": 0}, "pair_budget"),
        ("draw", {"unknown_knob": 1}, "unknown_knob"),
        ("thresholds", {"upper_start": 0.8}, "need 0.1200"),
        ("thresholds", {"lower_start": 0.95}, "apart"),
        ("thresholds", {"upper_start": 1.0}, "fully similar end"),
        ("thresholds", {"lower_start": -1.0}, "fully dissimilar end"),
        ("thresholds", {"upper_start": 0.9900000005}, "fully similar end"),
        ("thresholds", {"lower_start": -0.9900000005}, "fully dissimilar end"),
        ("thresholds", {"lower_share_level": 0.95}, "lower_share_level 0.95 is not below"),
        ("thresholds", {"max_window_nights": 6}, "max_window_nights 6 is below"),
        ("thresholds", {"max_window_nights": 0}, "max_window_nights"),
        ("thresholds", {"pull_minimum_nights": 29}, "pull_minimum_nights 29 is above"),
        ("thresholds", {"far_gap": 0.01}, "far_gap 0.01 is not above"),
        ("thresholds", {"far_gap_step": 0.01}, "far_gap_step 0.01 is under"),
        ("thresholds", {"lowest_lower_threshold": -1.0}, "lowest_lower_threshold -1.0 leaves"),
        ("thresholds", {"highest_upper_threshold": 1.0}, "highest_upper_threshold 1.0 leaves"),
        ("thresholds", {"smallest_gap": 0.1}, "smallest_gap 0.1 is under"),
        ("thresholds", {"lowest_lower_threshold": 0.75}, "is below lowest_lower_threshold"),
        ("thresholds", {"highest_upper_threshold": 0.9}, "is above highest_upper_threshold"),
        ("thresholds", {"smallest_gap": 0.25}, "closer than smallest_gap"),
        ("diagnostics", {"cutoff": 1.01}, "cutoff"),
        ("diagnostics", {"score_bins": 2.0}, "score_bins"),
        ("diagnostics", {"score_baseline_days": 29}, "cannot exceed"),
        ("diagnostics", {"score_baseline_lookback_days": 91}, "score_baseline_lookback_days"),
        ("diagnostics", {"score_psi_share_floor": 0.025}, "uniform share"),
        ("diagnostics", {"probability_bins": True}, "probability_bins"),
        ("diagnostics", {"fit_pair_limit": 1051}, "fit_pair_limit"),
        ("diagnostics", {"publication_floor": 0.85}, "publication_floor"),
    ],
)
def test_settings_the_night_could_not_run_on_are_refused_at_the_judge_reader(
    tmp_path: Path, block: str, changes: dict[str, object], refused: str
) -> None:
    declaration(tmp_path, **{block: committed(block) | changes})
    with pytest.raises(ValueError, match=refused):
        judge_settings.load(tmp_path)


@pytest.mark.parametrize(
    "version",
    [
        20261118,
        "2026-11-18T00:00",
        "2026-02-30",
        "\u0662\u0660\u0662\u0666-\u0661\u0661-\u0661\u0668",
        "9999-12-31",
    ],
    ids=["an integer", "a time", "a day that does not exist", "non-ascii digits", "a day to come"],
)
def test_a_version_that_is_not_a_past_date_is_refused_at_the_judge_reader(
    tmp_path: Path, version: object
) -> None:
    declaration(tmp_path, version=version)
    with pytest.raises(ValueError, match="version"):
        judge_settings.load(tmp_path)


def test_a_version_of_today_is_read(tmp_path: Path) -> None:
    today = datetime.now(UTC).date().isoformat()
    declaration(tmp_path, version=today)
    assert judge_settings.load(tmp_path).version == today


def test_the_versions_a_night_read_are_one_line_of_ascii_json_keyed_by_file(
    tmp_path: Path,
) -> None:
    declaration(tmp_path, version="2026-11-17")
    known_answer_pairs(tmp_path, version="2026-11-18")
    assert judge_settings.config_versions(tmp_path) == (
        '{"judges/content-similarity-canaries.json":"2026-11-18",'
        '"judges/content-similarity-judge.json":"2026-11-17"}'
    )


def test_draw_bucket_budgets_splits_by_largest_remainder_and_deterministic_ties() -> None:
    from idhazh.contracts.knobs.content_similarity_judge import (
        DrawBucketWeights,
        DrawConfig,
        ThresholdsConfig,
    )
    from idhazh.contracts.story_similarity_pair_verdict import PairBucket

    draw = judge_settings.load(CONFIG_DIR).draw
    assert draw.bucket_budgets() == {
        PairBucket.FULLY_DISSIMILAR: 8,
        PairBucket.LOWER_THIN: 30,
        PairBucket.MIDDLE_COARSE: 15,
        PairBucket.UPPER_THIN: 90,
        PairBucket.FULLY_SIMILAR: 7,
    }

    # Remainder tie (5 vs 5 out of 10) breaks by descending weight (3 beats 1).
    weight_tie = draw.model_copy(
        update={
            "pair_budget": 5,
            "bucket_weights": DrawBucketWeights(
                fully_dissimilar=1,
                lower_thin=3,
                middle_coarse=2,
                upper_thin=2,
                fully_similar=2,
            ),
        }
    )
    assert weight_tie.bucket_budgets() == {
        PairBucket.FULLY_DISSIMILAR: 0,
        PairBucket.LOWER_THIN: 2,
        PairBucket.MIDDLE_COARSE: 1,
        PairBucket.UPPER_THIN: 1,
        PairBucket.FULLY_SIMILAR: 1,
    }

    # Equal remainder and equal weight break by score order.
    score_tie = draw.model_copy(
        update={
            "pair_budget": 7,
            "bucket_weights": DrawBucketWeights(
                fully_dissimilar=1,
                lower_thin=1,
                middle_coarse=1,
                upper_thin=1,
                fully_similar=1,
            ),
        }
    )
    assert score_tie.bucket_budgets() == {
        PairBucket.FULLY_DISSIMILAR: 2,
        PairBucket.LOWER_THIN: 2,
        PairBucket.MIDDLE_COARSE: 1,
        PairBucket.UPPER_THIN: 1,
        PairBucket.FULLY_SIMILAR: 1,
    }

    raw_draw = committed("draw")
    raw_draw.pop("slice_overflow_factor")
    raw_draw.pop("min_pairs_per_slice")
    defaulted = DrawConfig.model_validate(raw_draw)
    assert (defaulted.slice_overflow_factor, defaulted.min_pairs_per_slice) == (1.0, 1)

    raw_thresholds = committed("thresholds")
    assert ThresholdsConfig.model_validate(raw_thresholds).effective_max_window_nights == 14
    raw_thresholds.pop("max_window_nights")
    fixed_window = ThresholdsConfig.model_validate(raw_thresholds)
    assert fixed_window.max_window_nights is None
    assert fixed_window.effective_max_window_nights == fixed_window.window_nights == 7

    for bad in (float("nan"), float("inf")):
        with pytest.raises(ValueError):
            DrawConfig.model_validate(committed("draw") | {"slice_overflow_factor": bad})


def test_offline_settings_use_their_own_named_file_and_defaults(tmp_path: Path) -> None:
    from idhazh.contracts.knobs.content_similarity_judge import ContentSimilarityEvaluationConfig

    committed = judge_settings.load_evaluation(CONFIG_DIR)
    assert committed == ContentSimilarityEvaluationConfig()
    path = tmp_path / "judges" / "content-similarity-evaluation.json"
    path.parent.mkdir(parents=True)
    path.write_text(
        json.dumps({"max_cases": 3, "confidence_level": 0.8, "resamples": 17, "resample_seed": -4}),
        encoding="utf-8",
    )
    assert judge_settings.load_evaluation(tmp_path).model_dump() == {
        "max_cases": 3, "confidence_level": 0.8, "resamples": 17, "resample_seed": -4,
    }


@pytest.mark.parametrize(
    "changes",
    [
        {"max_cases": True}, {"max_cases": 0}, {"resamples": 0}, {"resamples": 1.5},
        {"resample_seed": False}, {"confidence_level": 0}, {"confidence_level": 1},
        {"confidence_level": float("nan")}, {"base_url": "https://invalid.test:443"},
    ],
)
def test_offline_settings_refuse_invalid_bounds_and_destination_fields(
    changes: dict[str, object],
) -> None:
    from idhazh.contracts.knobs.content_similarity_judge import ContentSimilarityEvaluationConfig

    with pytest.raises(ValueError):
        ContentSimilarityEvaluationConfig.model_validate(changes)
