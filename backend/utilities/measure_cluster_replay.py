"""How does replay charge native forwards once and retain owned worker receipts?"""

from asyncio import CancelledError
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Protocol

from cluster_stories.declare_contracts import ClusterEvent
from text_encoder.declare_contracts import EncoderEvent, Work

from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.story_cluster_replay import ArmReading, MatchedCost
from idhazh.telemetry import machine_api, machine_evidence, task_probe
from idhazh.telemetry.host import process_start_ticks


class EventStream(Protocol):
    def seek(self, offset: int, whence: int = 0) -> int: ...

    def readline(self, size: int = -1) -> bytes: ...


def read_work(log: EventStream, offset: int, max_line_bytes: int, trace: str) -> Work:
    log.seek(offset)
    events: dict[str, EncoderEvent] = {}
    while raw := log.readline(max_line_bytes + 1):
        if len(raw) > max_line_bytes:
            raise ValueError("Native encoder event exceeds its bound")
        # Both children write only their native CloudEvents into this private file.
        if b'"/services/text-encoder"' not in raw:
            continue
        event = EncoderEvent.model_validate_json(raw)
        if event.operation.trace_id != trace or event.data.work is None:
            continue
        previous = events.get(event.id)
        if previous is not None and previous != event:
            raise ValueError("Native event identity has contradictory work")
        events[event.id] = event
    work = [event.data.work for event in events.values() if event.data.work is not None]
    return Work(
        tokens_in=sum(one.tokens_in for one in work),
        successful_texts=sum(one.successful_texts for one in work),
        forwards=sum(one.forwards for one in work),
        model_seconds=sum(one.model_seconds for one in work),
        elapsed_ms=sum(one.elapsed_ms for one in work),
        skips=sum(one.skips for one in work),
    )


def read_completions(
    log: EventStream, offset: int, max_line_bytes: int, trace: str,
) -> tuple[int, int]:
    log.seek(offset)
    completed: list[tuple[int, int]] = []
    while raw := log.readline(max_line_bytes + 1):
        if len(raw) > max_line_bytes:
            raise ValueError("Native cluster event exceeds its bound")
        if b'"/services/cluster-stories"' not in raw:
            continue
        event = ClusterEvent.model_validate_json(raw)
        representation = event.data.representation
        if event.operation.trace_id == trace and representation is not None:
            completed.append((
                representation.completed_articles, representation.plain_lead_fallbacks,
            ))
    if len(completed) != 1:
        raise ValueError("Replay requires one native completed-article accounting event")
    return completed[0]


@contextmanager
def profile_worker(
    recording: task_probe.Recording | None, writer: WriterIdentity,
    day: str, task: str, pid: int, store: Path,
) -> Iterator[machine_api.TaskClose]:
    result = machine_api.TaskClose()
    if recording is None:
        yield result
        return
    ticks = process_start_ticks(pid)
    if ticks is None:
        raise machine_api.MachineApiError("Owned worker start ticks unavailable")
    identity = machine_api.ProfileIdentity(
        run_id=writer.run_id, pipeline_name="cluster-stories-evidence", task_name=task,
    )
    expected = task_probe.task_file(
        writer, pipeline=identity.pipeline_name, task=task, day=day,
    )
    handle = recording.client.start(identity, machine_api.ProcessTarget(pid=pid, start_ticks=ticks))
    try:
        yield result
    except (KeyboardInterrupt, CancelledError):
        result.outcome = "cancelled"
        raise
    except BaseException:
        result.outcome = "error"
        raise
    finally:
        # Native explicit stop validates the saved process pin while the child is alive.
        measurement = recording.client.stop(handle, identity, result.outcome)
        recording.record(expected, store, {**measurement, **result.facts})


def receipt_paths(
    recording: task_probe.Recording | None, writer: WriterIdentity,
    day: str, tasks: tuple[str, ...], store: Path,
) -> tuple[str, ...]:
    if recording is None:
        return ()
    paths: list[str] = []
    for task in tasks:
        expected = task_probe.task_file(
            writer, pipeline="cluster-stories-evidence", task=task, day=day,
        )
        proof = machine_evidence.read_receipt(store, expected)
        if proof is None:
            raise machine_api.MachineApiError("Replay task has no verified native receipt")
        paths.append(expected.receipt)
    return tuple(paths)


def compare_matched_work(control: ArmReading, contender: ArmReading) -> MatchedCost:
    missing: list[str] = []
    if (
        control.day != contender.day or control.repetition != contender.repetition
        or control.phase != contender.phase or control.input_arm != "matched-full"
        or contender.input_arm != "matched-full"
        or control.roster_sha256 != contender.roster_sha256
        or control.roster_size != contender.roster_size
        or control.completed_articles != control.roster_size
        or contender.completed_articles != contender.roster_size
    ):
        missing.append("identical-completed-inputs")
    if (
        control.host_fingerprint is None
        or control.host_fingerprint != contender.host_fingerprint
        or control.run_id != contender.run_id or control.attempt != contender.attempt
        or not control.task_receipts or not contender.task_receipts
    ):
        missing.append("same-host-native-receipts")
    if (
        not control.model_seconds or not contender.model_seconds
        or control.tokens_in is None or contender.tokens_in is None
        or not control.wall_ms or not contender.wall_ms
    ):
        missing.append("observed-positive-clocks")
    control_tokens = contender_tokens = control_articles = contender_articles = None
    if not missing:
        assert control.model_seconds is not None and contender.model_seconds is not None
        assert control.tokens_in is not None and contender.tokens_in is not None
        control_tokens = control.tokens_in / control.model_seconds
        contender_tokens = contender.tokens_in / contender.model_seconds
        control_articles = control.completed_articles * 60000 / control.wall_ms
        contender_articles = contender.completed_articles * 60000 / contender.wall_ms
    return MatchedCost(
        day=control.day, phase=control.phase, repetition=control.repetition,
        comparable=not missing, missing_evidence=tuple(missing),
        control_task=control.task_name, contender_task=contender.task_name,
        control_tokens_per_inference_second=control_tokens,
        contender_tokens_per_inference_second=contender_tokens,
        token_rate_change_percent=(
            (contender_tokens / control_tokens - 1) * 100
            if control_tokens and contender_tokens is not None else None
        ),
        control_articles_per_wall_minute=control_articles,
        contender_articles_per_wall_minute=contender_articles,
        article_rate_change_percent=(
            (contender_articles / control_articles - 1) * 100
            if control_articles and contender_articles is not None else None
        ),
    )
