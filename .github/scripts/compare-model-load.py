"""Compare two server load modes by replaying one saved Digest batch on the same runner."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import replace
from pathlib import Path

from idhazh.config import load
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.knobs.model_server import port_of_base_url
from idhazh.llm.server import loopback_url, server_argv
from idhazh.stages.common import shard_of
from utilities.digest_recovery_inputs import select_plan
from utilities.model_runtime import BIN_DIR, SERVER_BINARY
from utilities.replay_article_calls import run_calls, selected_articles

MEMINFO = Path("/proc/meminfo")
SAMPLE_SECONDS = 1
BUFFER = re.compile(r"load_tensors:\s+(\S+) model buffer size =\s+([\d.]+) MiB")
CACHE = re.compile(r"cache state: \d+ prompts, ([\d.]+) MiB")
REPACK_BUFFERS = {"CPU_REPACK", "AMX"}
MINIMUM_CACHE_MIB = 3584
COMPARABLE_CACHE_DELTA_MIB = 256
MINIMUM_HEADROOM_GAIN_KIB = 1024 * 1024
MAXIMUM_TIME_RATIO = 1.05


def read_kib(path, *fields):
    return {
        key: int(value.split()[0])
        for line in path.read_text().splitlines()
        for key, _, value in [line.partition(":")]
        if key in fields
    }


def oom_kills():
    group = next(
        (line.removeprefix("0::") for line in Path("/proc/self/cgroup").read_text().splitlines()
         if line.startswith("0::")),
        None,
    )
    if group is None:
        return None
    try:
        events = (Path("/sys/fs/cgroup") / group.lstrip("/") / "memory.events").read_text()
    except FileNotFoundError:
        return None
    return next((int(line.split()[1]) for line in events.splitlines()
                 if line.startswith("oom_kill ")), None)


def swap_pages_out():
    return next(int(line.split()[1]) for line in Path("/proc/vmstat").read_text().splitlines()
                if line.startswith("pswpout "))


def describe_cpu():
    first_cpu = Path("/proc/cpuinfo").read_text().partition("\n\n")[0]
    facts = {k.strip(): v.strip() for k, _, v in (line.partition(":") for line in first_cpu.splitlines())}
    return {
        "model": facts["model name"],
        "vendor": facts["vendor_id"],
        "amx_tile": "amx_tile" in facts["flags"].split(),
    }


def sample(pid, readings):
    system = read_kib(MEMINFO, "MemAvailable", "SwapTotal", "SwapFree")
    readings["min_available_kib"] = min(readings["min_available_kib"], system["MemAvailable"])
    swap = system["SwapTotal"] - system["SwapFree"]
    readings["peak_swap_used_kib"] = max(readings["peak_swap_used_kib"], swap)
    process = read_kib(Path(f"/proc/{pid}/status"), "VmHWM", "RssAnon", "RssFile", "VmLck")
    for field, cell in (
        ("VmHWM", "peak_server_rss_kib"), ("RssAnon", "peak_server_anon_kib"),
        ("RssFile", "peak_server_file_kib"), ("VmLck", "peak_server_locked_kib"),
    ):
        if field in process:
            readings[cell] = max(readings.get(cell, 0), process[field])


def stop_owned(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def load_batch(args, scratch):
    """Confirm the original attempt, its shard membership and its execution order."""
    plan_files = args.input / "plan"
    saved = {path.name: path.read_bytes() for path in plan_files.iterdir()}
    plan, _ = select_plan(
        saved, scratch, execution=args.source_run, attempt=args.source_attempt,
        commit=args.source_commit,
    )
    if not plan.shards or not 0 <= args.source_shard < plan.shards:
        raise ValueError("the source shard does not belong to this plan")
    assigned = shard_of(plan, shard=args.source_shard, shards=plan.shards)
    source = args.input / f"items-{args.source_shard}"
    rows = [
        ItemHealthRow.model_validate_json((source / f"{item.item_id}.health.json").read_bytes())
        for item in assigned
    ]
    if len(rows) != args.article_count or any(
        row.run_id != plan.run_id or row.machine_job != ServerJob.WORK
        or row.machine_shard != args.source_shard or row.outcome != "ok"
        or row.item_id != item.item_id or row.item_index is None
        for row, item in zip(rows, assigned, strict=True)
    ):
        raise ValueError("the saved shard does not cover the expected successful articles")
    rows.sort(key=lambda row: row.item_index)
    if [row.item_index for row in rows] != list(range(args.article_count)):
        raise ValueError("the saved shard has no complete recorded execution order")
    files = {
        f"{row.item_id}.article.json": (source / f"{row.item_id}.article.json").read_bytes()
        for row in rows
    }
    articles = selected_articles(plan, files, [row.item_id for row in rows])
    provenance = PipelineInputs.model_validate_json((source / "inputs.json").read_bytes())
    digest = hashlib.sha256(b"".join(files.values())).hexdigest()
    return plan, articles, provenance, digest


def replay_batch(args):
    settings = load()
    model = settings.models.summarizer
    model = model.model_copy(update={"server": {**model.server, "--load-mode": args.replay_mode}})
    settings = replace(settings, models=settings.models.model_copy(update={"summarizer": model}))
    with tempfile.TemporaryDirectory(dir=args.replay_root) as scratch:
        plan, articles, _, _ = load_batch(args, Path(scratch))
    identity = WriterIdentity(
        run_id=f"{plan.date}-{os.environ['GITHUB_RUN_ID']}", attempt=1, job=ServerJob.WORK,
        shard=args.source_shard, producer="utilities.replay_article_calls",
        git_sha=os.environ["GITHUB_SHA"],
    )
    run_calls(args.replay_root, plan=plan, articles=articles, settings=settings, identity=identity)


def replay_readings(root, articles):
    readings = []
    for article in articles:
        item = article.item_id
        path = root / "outputs" / item / "items" / f"{item}.health.json"
        if path.is_file():
            row = ItemHealthRow.model_validate_json(path.read_bytes())
            readings.append({
                "item_id": item, "outcome": row.outcome, "model_calls": row.model_calls,
                "prompt_tokens": row.input_tokens, "generated_tokens": row.output_tokens,
                "cached_tokens": row.cached_tokens, "summarize_ms": row.summarize_ms,
            })
    return readings


def run_trial(args, work, argv, base, articles, mode, readings, cutoff):
    with args.weights.open("rb") as weights, open(os.devnull, "wb") as sink:
        shutil.copyfileobj(weights, sink, length=1024 * 1024)
    resident, size = map(int, subprocess.check_output(
        ["fincore", "--bytes", "--noheadings", "--output", "RES,SIZE", "--", args.weights],
        text=True,
    ).split())
    if resident < size:
        raise RuntimeError("the file cache was not fully warm before this trial")
    start = read_kib(MEMINFO, "MemTotal", "MemAvailable", "SwapTotal", "SwapFree")
    kills_at_start = oom_kills()
    swap_at_start = swap_pages_out()
    readings.update(
        total_ram_kib=start["MemTotal"], initial_available_kib=start["MemAvailable"],
        min_available_kib=start["MemAvailable"],
        initial_swap_used_kib=start["SwapTotal"] - start["SwapFree"],
        peak_swap_used_kib=start["SwapTotal"] - start["SwapFree"],
        cached_weight_bytes_at_start=resident,
    )
    log = work / f"{mode}.log"
    root = work / mode
    root.mkdir()
    curl = ["curl", "--disable", "--noproxy", "*", "--silent", "--fail"]
    started = time.monotonic()
    with log.open("wb") as stream:
        server = subprocess.Popen(
            argv, stdout=stream, stderr=subprocess.STDOUT,
            env={**os.environ, "LD_LIBRARY_PATH": BIN_DIR.resolve().as_posix()},
        )
        try:
            deadline = min(cutoff, started + args.ready_seconds)
            while time.monotonic() < deadline and server.poll() is None:
                sample(server.pid, readings)
                health = subprocess.run(
                    [*curl, "--max-time", "1", f"{base}/health"],
                    stdout=subprocess.DEVNULL, check=False,
                )
                if health.returncode == 0:
                    break
                time.sleep(SAMPLE_SECONDS)
            else:
                raise RuntimeError("server exited or did not become ready before the cutoff")
            readings["ready_seconds"] = time.monotonic() - started
            if f"(load_mode = {mode})" not in log.read_text(errors="replace"):
                raise RuntimeError("server did not report the requested load mode")

            print(f"Trial {args.trial}: {mode} started its single replay of {args.article_count} articles.", flush=True)
            requested = time.monotonic()
            with (root / "replay.log").open("wb") as replay_log:
                client = subprocess.Popen(
                    [sys.executable, *sys.argv, "--replay-mode", mode, "--replay-root", str(root)],
                    stdout=replay_log, stderr=subprocess.STDOUT,
                )
                try:
                    while client.poll() is None:
                        if server.poll() is not None:
                            raise RuntimeError("model server exited during the replay")
                        if time.monotonic() >= cutoff:
                            raise RuntimeError("the comparison reached its deadline")
                        sample(server.pid, readings)
                        time.sleep(SAMPLE_SECONDS)
                    readings["replay_exit"] = client.returncode
                    if client.returncode != 0:
                        raise RuntimeError(f"the native replay failed (exit {client.returncode})")
                    sample(server.pid, readings)
                finally:
                    stop_owned(client)
            readings["batch_seconds"] = time.monotonic() - requested
        finally:
            readings["server_exit"] = server.poll()
            stop_owned(server)
            text = log.read_text(errors="replace")
            readings["weight_buffers_mib"] = {name: float(size) for name, size in BUFFER.findall(text)}
            readings["requested_mode_observed"] = f"(load_mode = {mode})" in text
            readings["prompt_cache_peak_mib"] = max(map(float, CACHE.findall(text)), default=None)
            readings["articles"] = replay_readings(root, articles)
            readings["swap_pages_out"] = swap_pages_out() - swap_at_start
            kills_at_end = oom_kills()
            readings["oom_kill_delta"] = (
                None if kills_at_start is None or kills_at_end is None
                else kills_at_end - kills_at_start
            )

    if len(readings["articles"]) != args.article_count or readings.get("peak_server_rss_kib", 0) <= 0:
        raise RuntimeError("the replay did not supply all article and memory readings")
    print(f"Trial {args.trial}: {mode} finished in {readings['batch_seconds'] / 60:.1f} minutes.", flush=True)


def judge_pair(first, second):
    """Keep the proposed production bar separate from whether the test executed."""
    trials = (first, second)
    caches = [trial["prompt_cache_peak_mib"] for trial in trials]
    cells = ("item_id", "outcome", "model_calls", "prompt_tokens", "generated_tokens", "cached_tokens")
    work = [[tuple(row[key] for key in cells) for row in trial["articles"]] for trial in trials]
    repacking = [
        {name: size for name, size in trial["weight_buffers_mib"].items() if name in REPACK_BUFFERS}
        for trial in trials
    ]
    return {
        "same_completed_work": work[0] == work[1] and all(row[1] == "ok" for row in work[0]),
        "same_weight_repacking": repacking[0] == repacking[1],
        "comparable_near_full_cache": (
            all(cache is not None and cache >= MINIMUM_CACHE_MIB for cache in caches)
            and max(caches) - min(caches) <= COMPARABLE_CACHE_DELTA_MIB
        ),
        "at_least_one_gib_more_available": (
            second["min_available_kib"] - first["min_available_kib"] >= MINIMUM_HEADROOM_GAIN_KIB
        ),
        "no_swapping_or_oom_kills": all(
            trial["swap_pages_out"] == 0 and trial["oom_kill_delta"] == 0
            and trial["peak_swap_used_kib"] == 0
            for trial in trials
        ),
        "unlocked_weights": all(trial.get("peak_server_locked_kib") == 0 for trial in trials),
        "not_more_than_five_percent_slower": (
            second["batch_seconds"] <= first["batch_seconds"] * MAXIMUM_TIME_RATIO
        ),
    }


def compare(args):
    settings = load()
    model = settings.models.summarizer
    port = port_of_base_url(settings.app.model_server.base_url)
    base = loopback_url(port)
    if base != settings.app.model_server.base_url or model.server.get("--load-mode") != "none":
        raise ValueError("expected the current no-mapping preset on the configured loopback")
    if os.environ.get("GITHUB_RUN_ATTEMPT") != "1":
        raise ValueError("the comparison is not repeatable through workflow retries")
    modes = (args.first_mode, "mmap" if args.first_mode == "none" else "none")
    report = {"trial": args.trial, "cpu": describe_cpu(), "mode_order": modes,
              "build": args.build, "model_sha256": model.sha256,
              "source_run": args.source_run, "source_attempt": args.source_attempt,
              "source_shard": args.source_shard, "article_count": args.article_count,
              "file_cache": "warm for each trial", "trials": {}, "qualifies": False}
    cutoff = time.monotonic() + args.pair_minutes * 60
    args.output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            with tempfile.TemporaryDirectory(dir=work) as scratch:
                _, articles, provenance, digest = load_batch(args, Path(scratch))
            if provenance.model_sha256 != model.sha256 or provenance.runtime_build != args.build:
                raise ValueError("retained weights or runtime provenance did not match")
            report["articles_sha256"] = digest
            for mode in modes:
                argv = server_argv(
                    binary=SERVER_BINARY, weights=args.weights, model=model,
                    server={**model.server, "--load-mode": mode}, port=port,
                )
                readings = report["trials"][mode] = {}
                try:
                    run_trial(args, work, argv, base, articles, mode, readings, cutoff)
                finally:
                    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            report["checks"] = judge_pair(report["trials"]["none"], report["trials"]["mmap"])
            report["qualifies"] = all(report["checks"].values())
    finally:
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--build", required=True)
    parser.add_argument("--trial", type=int, required=True)
    parser.add_argument("--first-mode", choices=("none", "mmap"), required=True)
    parser.add_argument("--source-run", required=True)
    parser.add_argument("--source-attempt", type=int, required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--source-shard", type=int, required=True)
    parser.add_argument("--article-count", type=int, required=True)
    parser.add_argument("--ready-seconds", type=int, required=True)
    parser.add_argument("--pair-minutes", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--replay-mode", choices=("none", "mmap"))
    parser.add_argument("--replay-root", type=Path)
    args = parser.parse_args()
    if args.replay_mode is not None:
        if args.replay_root is None:
            parser.error("--replay-root is required for the internal replay")
        replay_batch(args)
    else:
        compare(args)
