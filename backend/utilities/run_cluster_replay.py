"""How does a frozen comparison execute real owned APIs and preserve body-free evidence?"""

import tempfile
import time
from contextlib import ExitStack
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal

from cluster_stories.declare_contracts import HEALTH_PATH, ClusterStoriesRequest, Health
from cluster_stories.load_settings import load_settings
from cluster_stories.own_services import ClusterClient, own_cluster
from local_api_host.propagate_trace_context import create_root_operation
from text_encoder.declare_contracts import HEALTH_PATH as ENCODER_HEALTH_PATH
from text_encoder.declare_contracts import Health as EncoderHealth
from text_encoder.own_encoder import own_encoder

from idhazh.atomic_write import write_atomic
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.story_cluster_replay import (
    ArmReading,
    BlindedPacket,
    HumanLabels,
    ReplaySettings,
)
from idhazh.telemetry import machine_evidence, native_capture, task_probe
from utilities.measure_cluster_replay import (
    EventStream,
    compare_matched_work,
    profile_worker,
    read_completions,
    read_work,
    receipt_paths,
)
from utilities.own_replay_analysis import own_analysis
from utilities.prepare_cluster_replay import prepare_arm
from utilities.score_cluster_replay import score_memberships


def window_roster(request: ClusterStoriesRequest, window_hours: float) -> set[str]:
    lower = request.cutoff - timedelta(hours=window_hours)
    return {
        one.article.item_id for one in request.articles
        if one.article.published_at is not None
        and lower <= datetime.fromisoformat(one.article.published_at.replace("Z", "+00:00"))
        <= request.cutoff
    }


def execute_arm(
    client: ClusterClient, encoder_pid: int, log: EventStream, request: ClusterStoriesRequest,
    packet: BlindedPacket, labels: HumanLabels | None, settings: ReplaySettings,
    writer: WriterIdentity, recording: task_probe.Recording | None, output: Path,
    *, preset_file: str, arm: str, repetition: int, startup_ms: float,
    roster: set[str], analysis_pid: int | None = None,
) -> ArmReading:
    task = f"replay-{request.date.strftime('%d')}-{Path(preset_file).stem}-{arm}-{repetition}"
    encoder_task, cluster_task = f"{task}-encode", f"{task}-cluster"
    tasks: tuple[str, ...] = (encoder_task, cluster_task)
    client.operation = create_root_operation()
    offset = log.seek(0, 2)
    cluster_pid = Health.model_validate_json(client.read(HEALTH_PATH)).pid
    start = time.monotonic()
    with ExitStack() as stack:
        encode_close = stack.enter_context(profile_worker(
            recording, writer, writer.run_id[:10], encoder_task, encoder_pid, output,
        ))
        stack.enter_context(profile_worker(
            recording, writer, writer.run_id[:10], cluster_task, cluster_pid, output,
        ))
        if analysis_pid is not None:
            analysis_task = f"{task}-analysis"
            tasks += (analysis_task,)
            stack.enter_context(profile_worker(
                recording, writer, writer.run_id[:10], analysis_task, analysis_pid, output,
            ))
        result = client.cluster(request)
        work = read_work(log, offset, settings.max_event_bytes, client.operation.trace_id)
        completed_count, fallbacks = read_completions(
            log, offset, settings.max_event_bytes, client.operation.trace_id,
        )
        encode_close.facts.update({
            "tokens_in": work.tokens_in, "model_calls": work.forwards,
            "model_seconds": work.model_seconds,
        })
    wall_ms = (time.monotonic() - start) * 1000
    if work.successful_texts < completed_count:
        raise ValueError("Native encoder work cannot account for completed articles")
    groups = tuple(one.full_member_item_ids for one in result.clusters)
    receipts = receipt_paths(
        recording, writer, writer.run_id[:10], tasks, output,
    )
    missing = []
    if labels is None:
        missing.append("independent-blinded-human-labels")
    if not receipts:
        missing.append("owned-linux-worker-receipts")
    if recording is None or recording.opening is None:
        missing.append("verified-host-fingerprint")
    phase: Literal["cold", "warm"] = "cold" if repetition == 0 else "warm"
    reading = ArmReading(
        run_id=writer.run_id, attempt=writer.attempt, revision=writer.git_sha,
        source_commit=settings.source_commit, roster_sha256=packet.roster_sha256,
        task_name=task, day=request.date, encoder_preset=preset_file,
        host_fingerprint=(
            recording.opening.row.fingerprint
            if recording is not None and recording.opening is not None
            and isinstance(recording.opening.row, HostHardwareRow) else None
        ),
        recipe_sha256=result.recipe.recipe_sha256,
        phase=phase, repetition=repetition, input_arm=arm, roster_size=len(roster),
        completed_articles=completed_count, plain_lead_fallbacks=fallbacks, member_groups=groups,
        skips=tuple(one.model_dump(mode="json") for one in result.skips),
        tokens_in=work.tokens_in, model_calls=work.forwards, model_seconds=work.model_seconds,
        wall_ms=wall_ms + (startup_ms if repetition == 0 else 0),
        startup_ms=startup_ms if repetition == 0 else None,
        task_receipts=receipts, missing_evidence=tuple(missing),
        pair_readings=score_memberships(
            packet, labels, roster, groups, request.date.isoformat(),
        ),
    )
    write_atomic(output / f"{task}.json", reading.model_dump_json(indent=2))
    return reading


def run_comparison(
    root: Path, settings: ReplaySettings, packet: BlindedPacket,
    requests: tuple[ClusterStoriesRequest, ...], output: Path, assets: Path,
    writer: WriterIdentity, labels: HumanLabels | None,
) -> None:
    opening = machine_evidence.capture_opening(
        root, output, machine_evidence.ExpectedFile(
            native_capture.writer_for_task(
                writer.run_id, writer.git_sha, pipeline="cluster-stories-evidence",
                task="replay-host", shard=writer.shard, attempt=writer.attempt,
            ),
            writer.run_id[:10],
        ),
        ask_placement=False,
    )
    recording = task_probe.Recording.for_job(root, opening)
    fitting: dict[str, set[str]] = {}
    # The full-text control and contender run first. Their actual native refusals,
    # not estimated word counts or truncated inputs, determine the common roster.
    arms = ("headline-summary",)
    for arm in arms:
        for preset_file in settings.encoder_presets:
            for request in requests:
                with tempfile.TemporaryDirectory(prefix="cluster-replay-") as scratch:
                    temporary = Path(scratch)
                    settings_file, recipe = prepare_arm(root, temporary, settings, preset_file, arm)
                    cluster_settings = load_settings(settings_file)
                    selected_assets = (
                        root / settings.control_assets
                        if preset_file == settings.encoder_presets[0] else assets
                    )
                    start = time.monotonic()
                    with tempfile.TemporaryFile() as log, own_encoder(
                        temporary / cluster_settings.encoder_settings_file,
                        temporary / preset_file, selected_assets, stderr=log.fileno(),
                    ) as encoder, own_cluster(
                        temporary, settings_file, encoder, stderr=log.fileno(),
                    ) as client:
                        encoder_pid = EncoderHealth.model_validate_json(
                            encoder.read(ENCODER_HEALTH_PATH)
                        ).pid
                        startup = (time.monotonic() - start) * 1000
                        roster = window_roster(request, recipe.window_hours)
                        for repeat in range(settings.repetitions):
                            reading = execute_arm(
                                client, encoder_pid, log, request, packet, labels, settings,
                                writer, recording, output, preset_file=preset_file, arm=arm,
                                repetition=repeat, startup_ms=startup, roster=roster,
                            )
                            if repeat == 0:
                                full_skips = {
                                    one["item_id"] for one in reading.skips
                                }
                                completed = roster - full_skips
                                day = request.date.isoformat()
                                fitting[day] = fitting.get(day, roster) & completed
    # Re-encode exactly the same texts that both pinned runtimes fitted. The
    # shortened representations are never used to define model eligibility.
    for preset_file in settings.encoder_presets:
        for request in requests:
            matched = request.model_copy(update={
                "articles": tuple(
                    one for one in request.articles
                    if one.article.item_id in fitting[request.date.isoformat()]
                ),
            })
            run_one_representation(
                root, settings, packet, matched, output, assets, writer, labels, recording,
                preset_file, "headline-summary", "matched-full",
            )
    for request in requests:
        for repeat in range(settings.repetitions):
            matched_readings = tuple(
                ArmReading.model_validate_json((output / (
                    f"replay-{request.date.strftime('%d')}-{Path(preset).stem}"
                    f"-matched-full-{repeat}.json"
                )).read_bytes())
                for preset in settings.encoder_presets
            )
            comparison = compare_matched_work(matched_readings[0], matched_readings[1])
            write_atomic(
                output / f"matched-cost-{request.date.isoformat()}-{repeat}.json",
                comparison.model_dump_json(indent=2),
            )
    for arm in settings.sentence_arms:
        for preset_file in settings.encoder_presets:
            for request in requests:
                run_one_representation(
                    root, settings, packet, request, output, assets, writer, labels, recording,
                    preset_file, arm, arm,
                )


def run_one_representation(
    root: Path, settings: ReplaySettings, packet: BlindedPacket, request: ClusterStoriesRequest,
    output: Path, assets: Path, writer: WriterIdentity, labels: HumanLabels | None,
    recording: task_probe.Recording | None, preset_file: str, representation: str, name: str,
) -> None:
    with tempfile.TemporaryDirectory(prefix="cluster-replay-") as scratch:
        temporary = Path(scratch)
        settings_file, recipe = prepare_arm(
            root, temporary, settings, preset_file, representation,
        )
        cluster_settings = load_settings(settings_file)
        selected_assets = (
            root / settings.control_assets
            if preset_file == settings.encoder_presets[0] else assets
        )
        start = time.monotonic()
        with tempfile.TemporaryFile() as log, own_analysis(
            temporary, recipe, cluster_settings, log.fileno(),
        ) as analysis_pid, own_encoder(
            temporary / cluster_settings.encoder_settings_file,
            temporary / preset_file, selected_assets, stderr=log.fileno(),
        ) as encoder, own_cluster(
            temporary, settings_file, encoder, stderr=log.fileno(),
        ) as client:
            encoder_pid = EncoderHealth.model_validate_json(encoder.read(ENCODER_HEALTH_PATH)).pid
            startup = (time.monotonic() - start) * 1000
            for repeat in range(settings.repetitions):
                execute_arm(
                    client, encoder_pid, log, request, packet, labels, settings,
                    writer, recording, output, preset_file=preset_file, arm=name,
                    repetition=repeat, startup_ms=startup,
                    roster=window_roster(request, recipe.window_hours),
                    analysis_pid=analysis_pid,
                )
