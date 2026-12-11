"""Does the row a shard recorded outlive the process that recorded it?

The recorder validates 119 cells an item at a time and used to hand them to a
log line and to nothing else. A log line is a CI artifact that expires, so the
census was rebuilt later out of the article and the summary payloads, which
between them cannot carry most of those cells. These tests read the file the
work stage now leaves beside those payloads, over a real work stage against
captured pages and recorded replies - no network and nothing mocked
(Guardrail #7).

Sibling question, sibling module: `test_work_records.py` asks what a shard SAYS
while it runs. This one asks what SURVIVES it.

Every test uses the bounded fixture plan, so the cost does not move when the
archive grows (Guardrail #12).
"""

from __future__ import annotations

import json
import logging
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager, nullcontext
from dataclasses import replace
from pathlib import Path
from typing import Any, Final

import pytest
from pytest import LogCaptureFixture, MonkeyPatch
from support.paths import CONFIG_DIR, FIXTURES_DIR, REPO_ROOT, read_text

from idhazh import config
from idhazh.contracts.base import ServerJob
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.item_health import FailureCode, ItemHealthRow, ItemOutcome, ItemStage
from idhazh.contracts.model_server_pin import MODEL_SERVER_PIN_VERSION, ModelServerPin
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.fetch import FetchResult
from idhazh.stages import common
from idhazh.stages.work import _run_label_command, stage_work
from idhazh.telemetry import host, machine_api
from idhazh.telemetry.digest_processes import DigestWorkProcesses
from idhazh.telemetry.record import HEALTH_SUFFIX
from idhazh.telemetry.task_probe import ReadyWorkWindow

from ._builders import (
    _work_stage,
    a_server_that_refuses_every_completion,
    captured_article_fetch,
    plan,
    summary_turn_reply,
    with_an_analysis_service,
)
from .test_degrade import headless_page_fetch, headless_plan

SUMMARIZE_AND_PLAN_REPLY: Final = (
    FIXTURES_DIR / "completions" / "summarize-and-plan" / "summary-and-plan.json"
)


def worked(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    *,
    degraded: bool = False,
    server_pid: int | None = None,
) -> tuple[RunPlan, Path]:
    """One real work stage, and the items directory it wrote."""
    run_plan, items_dir, _ = _work_stage(
        tmp_path,
        monkeypatch,
        replies=(summary_turn_reply(SUMMARIZE_AND_PLAN_REPLY.read_bytes()),),
        fetcher=headless_page_fetch if degraded else captured_article_fetch,
        run_plan=headless_plan() if degraded else None,
        server_pid=server_pid,
    )
    assert run_plan.items, "an empty plan would exercise no item recording"
    return run_plan, items_dir


def rows(items_dir: Path) -> dict[str, ItemHealthRow]:
    """Every persisted census row, by the item it describes.

    Read inside the test rather than at module scope, so an unexpected shape
    fails the test that wanted it instead of the whole file (CLAUDE.md section
    13).
    """
    return {
        path.name.removesuffix(HEALTH_SUFFIX): ItemHealthRow.from_json(read_text(path))
        for path in sorted(items_dir.glob(f"*{HEALTH_SUFFIX}"))
    }


def closed(caplog: LogCaptureFixture) -> list[dict[str, Any]]:
    """Every `item.done` record the run emitted, parsed.

    Flat records are one JSON object with no `ctx`, so the nested events sharing
    this logger are dropped by shape rather than by name.
    """
    found: list[dict[str, Any]] = []
    for line in caplog.messages:
        if not line.startswith("{"):
            continue
        payload = json.loads(line)
        if "ctx" not in payload and payload.get("name") == "item.done":
            found.append(payload)
    return found


def test_every_item_the_shard_closed_left_its_row_on_disk(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """One row an item, and no row for an item the plan never named.

    The bijection is the assertion. A file for only some planned items is a shard
    that measured an item and dropped it, which is the defect this payload
    exists to end, and an extra file is a row about an item nobody planned.
    """
    run_plan, items_dir = worked(tmp_path, monkeypatch)

    assert set(rows(items_dir)) == {item.item_id for item in run_plan.items}


def test_the_file_is_the_row_the_shard_reported_cell_for_cell(
    tmp_path: Path, monkeypatch: MonkeyPatch, caplog: LogCaptureFixture
) -> None:
    """The log and the file have to be one reading, not two.

    The log line is the only account of a shard that anybody trusted before this
    payload existed. If the two ever disagree, a reader has no way to tell which
    one measured the item - so the test compares all 119 cells rather than the
    handful a caller happens to use.
    """
    caplog.set_level(logging.INFO, logger="idhazh")
    run_plan, items_dir = worked(tmp_path, monkeypatch)

    written = rows(items_dir)
    reported = closed(caplog)

    assert len(reported) == len(run_plan.items)
    assert {record["item_id"] for record in reported} == set(written) == {
        item.item_id for item in run_plan.items
    }
    for record in reported:
        said = ItemHealthRow.model_validate(
            {column: record[column] for column in ItemHealthRow.csv_columns()}
        )
        assert json.loads(written[said.item_id].to_json()) == json.loads(said.to_json())


def test_every_row_a_shard_seals_names_the_job_and_the_worker_that_read_it(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """`machine_job` and `machine_shard` together are the key to this machine's host record.

    A shard is not a key on its own: `plan`, `work` and `assemble` each draw a
    machine and each write shard 0, so three of the four columns resolve to
    three host records rather than one. The work stage is the only place that
    knows both, which is why this asserts on the rows it sealed rather than on
    the census that reads them later.
    """
    _, items_dir = worked(tmp_path, monkeypatch)

    written = rows(items_dir)

    assert written, "no rows means the loop below asserts nothing"
    assert {(row.machine_job, row.machine_shard) for row in written.values()} == {
        (ServerJob.WORK, 0)
    }


def test_a_headless_item_reaches_the_model_and_leaves_a_row(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """An absent source headline is not an extraction failure."""
    run_plan, items_dir = worked(tmp_path, monkeypatch, degraded=True)

    written = rows(items_dir)

    assert set(written) == {item.item_id for item in run_plan.items}
    for planned in run_plan.items[:2]:
        row = written[planned.item_id]
        assert row.code is not FailureCode.NO_TITLE, planned.item_id
        assert row.summary_ms is not None, planned.item_id


def test_work_records_short_summary_against_its_article_not_as_a_feed_fault(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    accepted = summary_turn_reply(SUMMARIZE_AND_PLAN_REPLY.read_bytes())
    rejected = json.loads(accepted)
    message = rejected["choices"][0]["message"]
    reply = json.loads(message["content"])
    reply["summary"] = "No details yet."
    message["content"] = json.dumps(reply)
    run_plan, items_dir, _ = _work_stage(
        tmp_path,
        monkeypatch,
        run_plan=plan(item_count=2),
        replies=(json.dumps(rejected).encode("utf-8"), accepted),
    )
    recorded = [
        ItemHealthRow.read(items_dir / f"{item.item_id}{HEALTH_SUFFIX}")
        for item in run_plan.items
    ]
    failed, = [row for row in recorded if row.outcome is ItemOutcome.FAILED]
    assert any(row.outcome is ItemOutcome.OK for row in recorded)
    source = next(item for item in run_plan.items if item.item_id == failed.item_id)

    assert failed.stage is ItemStage.SUMMARIZE
    assert failed.code is FailureCode.SUMMARY_TOO_SHORT
    assert failed.detail == "summary has 15 characters; requires at least 60"
    assert (failed.source_id, failed.url_key, failed.run_id) == (
        source.source_id, source.url_key, run_plan.run_id,
    )
    assert failed.counts_against_source is False
    assert failed.model_calls == 1 and failed.output_tokens is not None


def test_an_item_the_shard_abandoned_leaves_a_row_too(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """An item that never ran is a measurement, and it is the only one there is.

    A shard that stops on its own clock appends nothing to the list it hands the
    slowest-item reading, deliberately - an item that never ran has no duration
    to be slowest. So this branch is the one place the payload cannot be written
    from the list of finished items, and the only proof it was written is a file
    for an item that produced nothing else.
    """
    run_plan = plan()
    settings = config.load(CONFIG_DIR)
    out_of_time = replace(
        settings,
        app=settings.app.model_copy(
            update={
                "run": settings.app.run.model_copy(
                    update={"shard_timeout_minutes": 1, "shard_wrap_up_minutes": 1}
                )
            }
        ),
    )
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")

    with (
        with_an_analysis_service(out_of_time) as read,
        a_server_that_refuses_every_completion() as server,
    ):
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=captured_article_fetch,
            model_endpoint=server.endpoint,
        )

    written = rows(tmp_path / "run" / run_plan.date / "items")

    assert set(written) == {item.item_id for item in run_plan.items}
    assert {row.code for row in written.values()} == {FailureCode.SHARD_OUT_OF_TIME}


def test_an_empty_shard_needs_no_controller_or_host_instrument(
    tmp_path: Path, monkeypatch: MonkeyPatch, caplog: LogCaptureFixture,
) -> None:
    settings = config.load(CONFIG_DIR)
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")
    run_plan = RunPlan(
        version=RunPlan.schema_version(), date="2026-09-15",
        run_id="2026-09-15-1", generated_at="2026-09-15T06:00:00Z",
    )

    stage_work(run_plan, settings=settings, scorer=None, shard=1, shards=2)

    assert not (tmp_path / "run").exists()
    assert "model-server PID not supplied" not in caplog.text


@contextmanager
def native_item_listener(proc: Path, monkeypatch: MonkeyPatch, *, live: bool = False) -> Iterator[None]:
    bun = shutil.which("bun")
    assert bun is not None
    probes = json.loads(read_text(CONFIG_DIR / "host-probes.json"))
    max_response = probes["max_request_body_bytes"] * (probes["task_profile"]["max_retained_samples"] + 1)
    with (
        (proc / "listener.log").open("w+", encoding="utf-8") as log,
        subprocess.Popen(
            [
                bun, "run", "--no-install", "test/serve-item-window-oracle.ts", str(proc),
                *(["--live-proc"] if live else []),
            ],
            cwd=REPO_ROOT / "services" / "host-probes", stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=log,
        ) as child,
    ):
        output = child.stdout
        assert output is not None
        ready: queue.Queue[bytes] = queue.Queue(1)
        reader = threading.Thread(target=lambda: ready.put(output.readline()), daemon=True)
        reader.start()
        try:
            try:
                origin = ready.get(timeout=15).decode("ascii").strip()
            except queue.Empty:
                log.seek(0)
                pytest.fail(f"Host Probes fixture did not announce readiness: {log.read()}")
            log.seek(0)
            assert origin.startswith("http://127.0.0.1:"), log.read()
            monkeypatch.setenv("IDHAZH_MACHINE_API_ORIGIN", origin)
            monkeypatch.setenv("IDHAZH_MACHINE_API_TIMEOUT_MS", "15000")
            monkeypatch.setenv("IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES", str(max_response))
            yield
        finally:
            if child.stdin is not None:
                child.stdin.close()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise
            finally:
                reader.join()
        log.seek(0)
        assert child.returncode == 0, log.read()


@pytest.mark.parametrize("scenario", ["sampled", "start-unavailable", "owner-lost", "failure"])
def test_ready_digest_work_records_finalized_items_even_if_the_profile_cannot_close(
    tmp_path: Path, monkeypatch: MonkeyPatch, scenario: str,
) -> None:
    proc = tmp_path / "proc"
    worker = proc / str(os.getpid())
    worker.mkdir(parents=True)

    def write_pin(ticks: int) -> None:
        (worker / "stat").write_text(
            f"{os.getpid()} (worker) S 1 1 1 0 -1 0 0 0 0 0 100 200 0 0 20 0 1 0 {ticks}\n",
            encoding="ascii",
        )

    if scenario != "start-unavailable":
        write_pin(42)
    (proc / "stat").write_text("cpu 10 0 0 20 0 0 0 0 0 0\n", encoding="ascii")
    (proc / "meminfo").write_text("MemTotal: 8000 kB\nMemAvailable: 6000 kB\n", encoding="ascii")
    (proc / "settled.json").write_text(json.dumps({
        "stat": "cpu 20 0 0 30 0 0 0 0 0 0\n",
        "meminfo": "MemTotal: 8000 kB\nMemAvailable: 4000 kB\n",
    }), encoding="ascii")
    monkeypatch.setattr(host, "PROC", proc)
    failure = scenario == "failure"
    run_plan = plan(item_count=2 if failure else 1)
    item = run_plan.items[0]
    items = tmp_path / "run" / run_plan.date / "items"
    retained: list[TaskPerformanceRow] = []

    def retain(measurement: Mapping[str, object]) -> None:
        assert (items / f"{item.item_id}{HEALTH_SUFFIX}").is_file()
        retained.append(TaskPerformanceRow.model_validate({
            "version": TaskPerformanceRow.schema_version(), "date": run_plan.date,
            "run_id": run_plan.run_id, "pipeline_name": "digest", "task_name": "work", "shard": 0,
            **measurement,
        }))

    def fetch(url: str) -> FetchResult:
        if scenario == "owner-lost":
            write_pin(43)
        if failure:
            if url == item.canonical_url:
                return FetchResult(FetchOutcome.PERMANENT, status=404)
            raise RuntimeError("fetch boundary failed")
        return captured_article_fetch(url)

    identity = machine_api.ProfileIdentity(
        run_id=run_plan.run_id, pipeline_name="digest", task_name="work",
    )
    with native_item_listener(proc, monkeypatch):
        client = machine_api.MachineApi.for_job()
        assert client is not None
        owned = DigestWorkProcesses(client, tmp_path)
        expected = pytest.raises(RuntimeError, match="fetch boundary failed") if failure else nullcontext()
        with expected, ReadyWorkWindow(
            client.profile(identity, retain, ready_work=True, owned=owned), owned=owned,
        ) as window:
            _work_stage(
                tmp_path, monkeypatch, run_plan=run_plan, fetcher=fetch, work_window=window,
                replies=(summary_turn_reply(SUMMARIZE_AND_PLAN_REPLY.read_bytes()),),
            )
    (row,) = retained
    assert row.work_window == "ready-work" and row.completed_count == 1
    assert row.started_at is not None and row.finished_at is not None
    assert row.elapsed_ms is not None and row.elapsed_ms > 0
    assert row.outcome == ("error" if failure else "success")
    assert row.process_inventory_coverage == "partial"
    assert row.process_measurements is not None
    assert {reading.role for reading in row.process_measurements} == {
        "command-supervisor", "digest-worker", "machine-api", "model-server",
    }
    assert row.worker_cpu_time_ms is None and row.worker_rss_peak_kib is None
    if failure:
        assert row.model_calls is None
        assert not (items / f"{run_plan.items[1].item_id}{HEALTH_SUFFIX}").exists()
    else:
        recorded = ItemHealthRow.read(items / f"{item.item_id}{HEALTH_SUFFIX}")
        assert (row.model_calls, row.tokens_in, row.tokens_out) == (
            recorded.model_calls, recorded.input_tokens, recorded.output_tokens,
        )
    if scenario in {"sampled", "failure"}:
        assert (row.machine_memory_available_min_kib, row.machine_memory_total_kib) == (4000, 8000)
        assert row.machine_cpu_busy_pct is not None
    else:
        assert row.machine_cpu_busy_pct is None and row.worker_cpu_time_ms is None
        assert row.machine_memory_available_min_kib is None and row.machine_memory_total_kib is None


@pytest.mark.skipif(sys.platform != "linux", reason="real Linux process counters")
def test_digest_label_child_closes_before_its_parent_reaps_it(
    tmp_path: Path, monkeypatch: MonkeyPatch,
) -> None:
    run = plan(item_count=1)
    item = run.items[0]
    request = json.dumps({
        "max_items": 1,
        "sections": {"ids": ["local"], "floor": 0.1, "margin": 0.1},
        "tags": {"ids": ["news"], "floor": 0.1},
        "items": [{"item_id": item.item_id, "kind": "phrases", "matched_tags": ["news"]}],
    }).encode("ascii")
    identity = machine_api.ProfileIdentity(run_id=run.run_id, pipeline_name="digest", task_name="work")
    with native_item_listener(tmp_path, monkeypatch, live=True):
        client = machine_api.MachineApi.for_job()
        assert client is not None
        scope = DigestWorkProcesses(client, tmp_path)
        reply = _run_label_command(
            request, deadline=time.monotonic() + 15, reply_limit=len(request),
            observe=lambda pid, deadline: scope.measure_label(identity, pid, deadline),
        )
    assert json.loads(reply) == [{"item_id": item.item_id, "section_id": None, "tags": ["news"]}]
    assert scope.label is not None and scope.label.role == "label-command"
    assert scope.label.cpu_time_ms is not None and scope.label.rss_peak_sampled_kib is not None


@pytest.mark.parametrize("collection", ["memory-on", "memory-off"])
def test_native_window_files_item_health_even_with_memory_off(
    tmp_path: Path, monkeypatch: MonkeyPatch, collection: str,
) -> None:
    """Replay concrete kernel snapshots through the real native HTTP route."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("MEMORY_PROFILING", "inherit")
    settings = config.load(CONFIG_DIR)
    settings.app.observability.memory_profiling_enabled = collection == "memory-on"
    settings.app.logging.waiting_heartbeat_seconds = 0
    proc = tmp_path / "proc"
    worker = os.getpid()
    server = worker + 1
    for pid in (worker, server):
        (proc / str(pid)).mkdir(parents=True)

    def stat(pid: int, faults: int) -> str:
        return f"{pid} (recorded) S 1 1 1 0 -1 0 0 0 {faults} 0 100 200 0 0 20 0 1 0 12\n"

    def write(reading: dict[str, str]) -> None:
        for name, value in reading.items():
            (proc / name).write_text(value, encoding="ascii")

    opening = {
        "stat": "cpu 10 0 0 20\n",
        "meminfo": "MemAvailable: 6000 kB\n",
        "loadavg": "0.25 0.1 0.1 1/5 42\n",
        f"{worker}/stat": stat(worker, 3),
        f"{server}/stat": stat(server, 10),
        f"{server}/status": "VmRSS: 512 kB\nVmHWM: 8192 kB\nRssAnon: 256 kB\n",
    }
    settled = {
        "stat": "cpu 117 0 0 3913 0 0 0 0 4 0\n",
        "meminfo": "MemTotal: 16000 kB\nMemAvailable: 7000 kB\nCached: 3000 kB\n"
                   "SwapFree: 0 kB\nSwapTotal: 1024 kB\n",
        "loadavg": "1.25 0.1 0.1 1/5 42\n",
        f"{worker}/status": "VmRSS: 512 kB\nRssAnon: 256 kB\n",
        f"{server}/status": "VmRSS: 4096 kB\nVmHWM: 6144 kB\nRssAnon: 2048 kB\n",
        f"{server}/stat": stat(server, 15),
    }
    monkeypatch.setattr(host, "PROC", proc)
    write(opening)
    (proc / "settled.json").write_text(json.dumps(settled), encoding="ascii")
    Path("llama-server.pin.json").write_text(ModelServerPin(
        version=MODEL_SERVER_PIN_VERSION, pid=server, start_ticks=12,
        started_at="2026-11-26T00:00:00Z",
    ).to_json(), encoding="ascii")
    full_plan = headless_plan()
    run_plan = full_plan.model_copy(update={"items": full_plan.items[:1]})
    with native_item_listener(proc, monkeypatch), with_an_analysis_service(settings) as selected:
        _, items_dir, _ = _work_stage(
            tmp_path, monkeypatch, run_plan=run_plan, settings=selected, fetcher=headless_page_fetch,
            replies=(SUMMARIZE_AND_PLAN_REPLY.read_bytes(),), server_pid=server,
        )
    item = run_plan.items[0]
    row = ItemHealthRow.from_json(read_text(items_dir / f"{item.item_id}{HEALTH_SUFFIX}"))
    assert row.summarize_ms is not None
    expected: dict[str, int | float | None] = dict.fromkeys(host.HostCells.__dataclass_fields__)
    expected.update(cpu_busy_pct=2.67, cpu_busy_max=2.67, cpu_busy_min=2.67, load_1m=1.25)
    if collection == "memory-on":
        expected.update(
            llama_rss_bytes=4096 * 1024, llama_rss_anon_bytes=2048 * 1024,
            llama_rss_peak_bytes=8192 * 1024, llama_major_faults=5, python_rss_bytes=512 * 1024,
            python_rss_anon_bytes=256 * 1024, os_mem_available_min_bytes=6000 * 1024,
            os_mem_available_bytes=7000 * 1024, os_mem_total_bytes=16000 * 1024,
            os_mem_cached_bytes=3000 * 1024, os_swap_free_bytes=0, os_swap_total_bytes=1024 * 1024,
        )
    assert {name: getattr(row, name) for name in expected} == expected
