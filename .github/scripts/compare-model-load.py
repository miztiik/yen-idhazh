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
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX, VisualDecision
from idhazh.llm.server import loopback_url, server_argv
from idhazh.stages.common import shard_of
from utilities.digest_recovery_inputs import select_plan
from utilities.model_runtime import BIN_DIR, SERVER_BINARY
from utilities.replay_article_calls import run_calls, select_ids, selected_articles

MEMINFO = Path("/proc/meminfo")
SAMPLE_SECONDS = 1
READY_SAMPLE_SECONDS = 0.1
BUFFER = re.compile(r"load_tensors:\s+(\S+) model buffer size =\s+([\d.]+) MiB")
CACHE = re.compile(r"cache state: \d+ prompts, ([\d.]+) MiB")
REPACK_BUFFERS = {"CPU_REPACK", "AMX"}


class TrialFailure(RuntimeError):
    """One setting failed; its counterpart can still run."""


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


def sample(pid, readings, *, ready=False):
    system = read_kib(MEMINFO, "MemAvailable", "SwapTotal", "SwapFree")
    readings["min_available_kib"] = min(readings["min_available_kib"], system["MemAvailable"])
    swap = system["SwapTotal"] - system["SwapFree"]
    readings["peak_swap_used_kib"] = max(readings["peak_swap_used_kib"], swap)
    try:
        process = read_kib(Path(f"/proc/{pid}/status"), "VmRSS", "VmHWM", "RssAnon", "RssFile", "VmLck")
    except FileNotFoundError:
        return
    if ready:
        readings.update(ready_available_kib=system["MemAvailable"], ready_server_rss_kib=process.get("VmRSS"))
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
    assigned = {item.item_id for item in shard_of(plan, shard=args.source_shard, shards=plan.shards)}
    item_ids = select_ids(args.article_ids, limit=2)
    if len(item_ids) != 2 or not set(item_ids) <= assigned:
        raise ValueError("the two selected articles must belong to this shard")
    source = args.input / f"items-{args.source_shard}"
    rows = [
        ItemHealthRow.model_validate_json((source / f"{item_id}.health.json").read_bytes())
        for item_id in item_ids
    ]
    if any(
        row.run_id != plan.run_id or row.machine_job != ServerJob.WORK
        or row.machine_shard != args.source_shard or row.outcome != "ok"
        or row.item_id != item_id or row.item_index is None
        for row, item_id in zip(rows, item_ids, strict=True)
    ):
        raise ValueError("the saved shard does not cover the two successful articles")
    if rows[0].item_index >= rows[1].item_index:
        raise ValueError("the selected articles do not follow the original execution order")
    files = {
        f"{row.item_id}.article.json": (source / f"{row.item_id}.article.json").read_bytes()
        for row in rows
    }
    articles = selected_articles(plan, files, item_ids)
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
        folder = root / "outputs" / item / "items"
        path = folder / f"{item}.health.json"
        if path.is_file():
            row = ItemHealthRow.model_validate_json(path.read_bytes())
            visual_path = folder / f"{item}{PAYLOAD_SUFFIX}"
            decision = (
                VisualDecision.model_validate_json(visual_path.read_bytes())
                if visual_path.is_file() else None
            )
            readings.append({
                "item_id": item, "outcome": row.outcome, "model_calls": row.model_calls,
                "failure_code": row.code, "visual_state": decision.visual_state if decision else None,
                "prompt_tokens": row.input_tokens, "generated_tokens": row.output_tokens,
                "cached_tokens": row.cached_tokens, "prefill_ms": row.prefill_ms,
                "decode_ms": row.decode_ms, "summarize_ms": row.summarize_ms,
            })
    return readings


def phase_rates(rows):
    """Pool only rows with a complete timing and token count for each phase."""
    prefill = [r for r in rows if r["prefill_ms"] and r["prompt_tokens"] is not None
               and r["cached_tokens"] is not None]
    decode = [r for r in rows if r["decode_ms"] and r["generated_tokens"] is not None]
    return {
        phase: {
            "articles": len(measured), "tokens": tokens, "ms": ms,
            "tokens_per_second": 1000 * tokens / ms if ms else None,
        }
        for phase, measured, tokens, ms in (
            ("prefill", prefill, sum(r["prompt_tokens"] - r["cached_tokens"] for r in prefill),
             sum(r["prefill_ms"] for r in prefill)),
            ("decode", decode, sum(r["generated_tokens"] for r in decode), sum(r["decode_ms"] for r in decode)),
        )
    }


def run_trial(args, work, argv, base, articles, mode, readings, cutoff):
    with args.weights.open("rb") as weights, open(os.devnull, "wb") as sink:
        shutil.copyfileobj(weights, sink, length=1024 * 1024)
    resident, size = map(int, subprocess.check_output(
        ["fincore", "--bytes", "--noheadings", "--output", "RES,SIZE", "--", args.weights],
        text=True,
    ).split())
    if resident < size:
        raise TrialFailure("file cache was not fully warm")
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
                time.sleep(READY_SAMPLE_SECONDS)
            else:
                raise TrialFailure("server exited or did not become ready")
            readings["ready_seconds"] = time.monotonic() - started
            sample(server.pid, readings, ready=True)
            if f"(load_mode = {mode})" not in log.read_text(errors="replace"):
                raise TrialFailure("server did not report the requested load mode")

            print(f"Trial {args.trial}: {mode} started its only replay of {len(articles)} articles.", flush=True)
            requested = time.monotonic()
            with (root / "replay.log").open("wb") as replay_log:
                client = subprocess.Popen(
                    [sys.executable, *sys.argv, "--replay-mode", mode, "--replay-root", str(root)],
                    stdout=replay_log, stderr=subprocess.STDOUT,
                )
                try:
                    while client.poll() is None:
                        if server.poll() is not None:
                            raise TrialFailure("model server exited during replay")
                        if time.monotonic() >= cutoff:
                            raise TrialFailure("replay reached its time limit")
                        sample(server.pid, readings)
                        time.sleep(SAMPLE_SECONDS)
                    readings["replay_exit"] = client.returncode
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
            readings["phases"] = phase_rates(readings["articles"])
            readings["swap_pages_out"] = swap_pages_out() - swap_at_start
            kills_at_end = oom_kills()
            readings["oom_kill_delta"] = (
                None if kills_at_start is None or kills_at_end is None
                else kills_at_end - kills_at_start
            )

    if readings["replay_exit"] != 0:
        raise TrialFailure("native replay reported a failure; see article outcomes")
    if len(readings["articles"]) != len(articles) or readings.get("peak_server_rss_kib", 0) <= 0:
        raise TrialFailure("replay did not supply all article and memory readings")
    print(f"Trial {args.trial}: {mode} finished in {readings['batch_seconds'] / 60:.1f} minutes.", flush=True)


def compare_work(first, second, article_count):
    """Describe whether the small replay supports a matched speed comparison."""
    trials = (first, second)
    cells = ("item_id", "outcome", "model_calls", "prompt_tokens", "generated_tokens", "cached_tokens")
    work = [[tuple(row[key] for key in cells) for row in trial.get("articles", [])] for trial in trials]
    repacking = [
        {name: size for name, size in trial.get("weight_buffers_mib", {}).items() if name in REPACK_BUFFERS}
        for trial in trials
    ]
    return {
        "same_completed_work": (
            all(not trial.get("failure") for trial in trials) and len(work[0]) == article_count
            and work[0] == work[1] and all(row[1] == "ok" for row in work[0])
        ),
        "phase_timings_complete": all(
            trial.get("phases", {}).get(phase, {}).get("articles") == article_count
            for trial in trials for phase in ("prefill", "decode")
        ),
        "same_weight_repacking": (
            all(trial.get("requested_mode_observed") for trial in trials)
            and repacking[0] == repacking[1]
        ),
        "used_amx_for_both": all("AMX" in buffers for buffers in repacking),
        "no_swapping_or_oom_kills": all(
            trial.get("swap_pages_out") == 0 and trial.get("oom_kill_delta") == 0
            and trial.get("peak_swap_used_kib") == 0
            for trial in trials
        ),
        "unlocked_weights": all(trial.get("peak_server_locked_kib") == 0 for trial in trials),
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
              "source_shard": args.source_shard, "file_cache": "warm for each setting", "trials": {}}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            with tempfile.TemporaryDirectory(dir=work) as scratch:
                _, articles, provenance, digest = load_batch(args, Path(scratch))
            if provenance.model_sha256 != model.sha256 or provenance.runtime_build != args.build:
                raise ValueError("retained weights or runtime provenance did not match")
            report["article_count"] = len(articles)
            report["articles_sha256"] = digest
            for mode in modes:
                argv = server_argv(
                    binary=SERVER_BINARY, weights=args.weights, model=model,
                    server={**model.server, "--load-mode": mode}, port=port,
                )
                readings = report["trials"][mode] = {}
                try:
                    cutoff = time.monotonic() + args.trial_minutes * 60
                    run_trial(args, work, argv, base, articles, mode, readings, cutoff)
                except TrialFailure as error:
                    readings["failure"] = str(error)
                    print(f"Trial {args.trial}: {mode} failed: {error}", flush=True)
                finally:
                    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            report["checks"] = compare_work(report["trials"]["none"], report["trials"]["mmap"], len(articles))
            if any(trial.get("failure") for trial in report["trials"].values()):
                raise RuntimeError("one or both settings did not complete successfully; see the report")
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
    parser.add_argument("--article-ids", required=True)
    parser.add_argument("--ready-seconds", type=int, required=True)
    parser.add_argument("--trial-minutes", type=int, required=True)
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
