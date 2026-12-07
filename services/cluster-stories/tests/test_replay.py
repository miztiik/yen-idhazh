"""Does frozen replay preserve coverage, source identity and actual-work accounting?"""

import hashlib
import io
import json
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from idhazh.contracts.story_cluster_replay import BlindedPacket, HumanLabels, RosterEntry
from idhazh.telemetry import machine_api
from local_api_host.propagate_trace_context import create_root_operation
from text_encoder.declare_contracts import EncoderEvent, EventData, Work
from utilities.measure_cluster_replay import read_work
from utilities.score_cluster_replay import score_memberships


def packet() -> BlindedPacket:
    return BlindedPacket(
        source_commit="a" * 40, roster_sha256="b" * 64,
        entries=tuple(
            RosterEntry(
                alias=f"case-{index:06}", day=date(2026, 12, 4 if index == 0 else 5),
                item_id=f"world-{index:02}", replay_item_id=f"world-{index:02}",
                text_sha256=hashlib.sha256(str(index).encode()).hexdigest(),
            )
            for index in range(4)
        ),
    )


def labels() -> HumanLabels:
    return HumanLabels(
        version="2026-12-07", source_commit="a" * 40, roster_sha256="b" * 64,
        provenance="independent-blinded-human",
        labels={
            "case-000000": "event-a", "case-000001": "event-a",
            "case-000002": "event-a", "case-000003": "event-b",
        },
        calibration_events=(), held_out_events=("event-a", "event-b"),
    )


def test_full_memberships_include_false_folds_and_skipped_positive_pairs() -> None:
    readings = score_memberships(
        packet(), labels(), {f"world-{index:02}" for index in range(4)},
        (("world-00", "world-01", "world-03"),), "2026-12-05",
    )
    same, cross = [one for one in readings if one.split == "held-out"]
    assert (same.true_positives, same.false_positives, same.false_negatives) == (0, 1, 1)
    assert (cross.true_positives, cross.false_positives, cross.false_negatives) == (1, 1, 1)
    assert cross.precision == 0.5 and cross.recall == 0.5


def test_labels_must_cover_exact_roster_and_event_disjoint_splits() -> None:
    with pytest.raises(ValueError, match="exactly"):
        score_memberships(
            packet(), labels().model_copy(update={"labels": {"case-000000": "event-a"}}),
            {"world-00"}, (), "2026-12-05",
        )
    with pytest.raises(ValueError, match="exactly one"):
        HumanLabels.model_validate_json(
            labels().model_copy(update={"calibration_events": ("event-a",)}).model_dump_json()
        )
    with pytest.raises(ValueError, match="repeats"):
        score_memberships(
            packet(), labels(), {"world-00", "world-01"},
            (("world-00",), ("world-00", "world-01")), "2026-12-05",
        )


def test_native_work_charges_retries_but_not_duplicate_events_or_foreign_traces() -> None:
    operation = create_root_operation()
    work = Work(
        tokens_in=17, successful_texts=2, forwards=2, model_seconds=0.25,
        elapsed_ms=500.0, skips=1,
    )
    first = EncoderEvent(
        id="first", type="text-encoder.request", time="2026-12-07T12:00:00Z",
        operation=operation, data=EventData(phase="completed", work=work),
    )
    retry = first.model_copy(update={"id": "retry"})
    foreign = first.model_copy(update={"id": "foreign", "operation": create_root_operation()})
    raw = "\n".join(one.model_dump_json() for one in (first, first, retry, foreign)).encode()
    measured = read_work(io.BytesIO(raw), 0, 65536, operation.trace_id)
    assert (measured.tokens_in, measured.forwards, measured.successful_texts) == (34, 4, 4)
    assert measured.model_seconds == 0.5


def test_cost_comparison_requires_the_same_host_and_completed_inputs() -> None:
    from idhazh.contracts.story_cluster_replay import ArmReading
    from utilities.measure_cluster_replay import compare_matched_work

    control = ArmReading(
        run_id="2026-12-07-1", attempt=1, revision="a" * 40, source_commit="a" * 40,
        roster_sha256="b" * 64, task_name="control", day=date(2026, 12, 5),
        host_fingerprint="c" * 16, encoder_preset="config/control.json",
        recipe_sha256="d" * 64, phase="warm", repetition=1, input_arm="matched-full",
        roster_size=2, completed_articles=2, member_groups=(), skips=(),
        tokens_in=100, model_calls=2, model_seconds=2.0, wall_ms=60000.0,
        startup_ms=None, task_receipts=("machine-receipts/control.json",),
        missing_evidence=(), pair_readings=(),
    )
    contender = control.model_copy(update={
        "task_name": "contender", "model_seconds": 1.0, "wall_ms": 30000.0,
    })
    comparison = compare_matched_work(control, contender)
    assert comparison.control_tokens_per_inference_second == 50
    assert comparison.contender_tokens_per_inference_second == 100
    assert comparison.token_rate_change_percent == 100
    assert comparison.article_rate_change_percent == 100
    for changed in (
        contender.model_copy(update={"host_fingerprint": "e" * 16}),
        contender.model_copy(update={"completed_articles": 1}),
    ):
        refused = compare_matched_work(control, changed)
        assert not refused.comparable
        assert refused.token_rate_change_percent is None


def test_owned_process_target_refuses_a_stale_start_tick() -> None:
    import os

    from idhazh.telemetry.host import process_start_ticks

    ticks = process_start_ticks(os.getpid())
    if ticks is None:
        pytest.skip("Native process pins require Linux procfs")
    identity = machine_api.ProfileIdentity(
        run_id="2026-12-07-1", pipeline_name="cluster-stories-evidence", task_name="inspect",
    )
    client = machine_api.MachineApi("http://127.0.0.1:3004", timeout_ms=100, max_response_bytes=100)
    with pytest.raises(machine_api.MachineApiError, match="pin unavailable"):
        client._opening(
            identity, machine_api.ProcessTarget(pid=os.getpid(), start_ticks=ticks + 1),
        )


def test_owned_analysis_exits_cleanly_when_its_pipe_closes(tmp_path: Path) -> None:
    import tempfile

    import psutil
    from utilities.load_cluster_replay import read_settings
    from utilities.own_replay_analysis import own_analysis
    from utilities.prepare_cluster_replay import prepare_arm

    from cluster_stories.load_settings import load_settings

    root = Path(__file__).resolve().parents[3]
    settings = read_settings(root / "config/cluster-stories/replay.json")
    settings_file, recipe = prepare_arm(
        root, tmp_path, settings, settings.encoder_presets[0], "plain-lead",
    )
    with tempfile.TemporaryFile() as log:
        with own_analysis(tmp_path, recipe, load_settings(settings_file), log.fileno()) as pid:
            assert pid is not None and psutil.pid_exists(pid)
        assert not psutil.pid_exists(pid)


def test_real_replay_repeats_charge_actual_forwards_and_partial_coverage(tmp_path: Path) -> None:
    from idhazh.contracts.file_envelope import WriterIdentity
    from idhazh.contracts.story_cluster_replay import ArmReading
    from utilities.load_cluster_replay import read_settings
    from utilities.run_cluster_replay import run_one_representation

    from cluster_stories.declare_contracts import Article, ClusterStoriesRequest, Placement
    from cluster_stories.declare_uuid_contracts import (
        AcceptedActiveSlice,
        ResolveClusterIdsRequest,
    )

    root = Path(__file__).resolve().parents[3]
    settings = read_settings(root / "config/cluster-stories/replay.json")
    settings = settings.model_copy(update={"source_commit": "a" * 40})
    cutoff = datetime(2026, 12, 5, 23, tzinfo=UTC)
    placements = tuple(
        Placement(
            day=date(2026, 12, 4 if index == 0 else 5),
            article=Article.model_validate_json(json.dumps({
                "item_id": f"world-{index:02}", "vertical": "world",
                "source_url": f"https://example.test/{index}", "source_id": "feed",
                "source_name": "Newsroom", "title": "Storm closes airport",
                "summary": "Rain flooded the runway." if index < 3 else "rain " * 700,
                "published_at": f"2026-12-0{4 if index == 0 else 5}T12:00:00Z",
                "time_source": "feed", "band": "high", "truncated": False,
                "rank_score": 1.0, "introduced_by_run": 1,
            })),
        )
        for index in range(4)
    )
    request = ClusterStoriesRequest(
        date=cutoff.date(), cutoff=cutoff, articles=placements,
        uuid=ResolveClusterIdsRequest(
            accepted_base="a" * 40, source_delivery="replay", cutoff=cutoff,
            admitted_fresh_keys=(), accepted=AcceptedActiveSlice(cutoff=cutoff, clusters=()),
        ),
    )
    writer = WriterIdentity.for_pipeline_task(
        run_id="2026-12-07-1", attempt=1, shard=0, git_sha="a" * 40,
        producer="host-probes", pipeline_name="cluster-stories-evidence", task_name="replay",
    )
    run_one_representation(
        root, settings, packet(), request, tmp_path, tmp_path, writer, None, None,
        settings.encoder_presets[0], "headline-summary", "headline-summary",
    )
    first = ArmReading.model_validate_json(
        (tmp_path / "replay-05-minilm-replay-headline-summary-0.json").read_bytes()
    )
    repeated = ArmReading.model_validate_json(
        (tmp_path / "replay-05-minilm-replay-headline-summary-1.json").read_bytes()
    )
    assert first.roster_size == 4 and first.completed_articles == 3
    assert first.model_calls == 7 and repeated.model_calls == 7
    assert first.tokens_in == repeated.tokens_in and first.tokens_in > 0
    assert first.phase == "cold" and repeated.phase == "warm"
    assert first.member_groups == repeated.member_groups
    assert any(one["item_id"] == "world-03" and one["code"] == "TOKEN_LIMIT"
               for one in first.skips)
