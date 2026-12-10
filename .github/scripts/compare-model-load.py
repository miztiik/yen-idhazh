"""Compare two server load modes with one fixed prompt each on the same runner."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from idhazh.config import load
from idhazh.contracts.knobs.model_server import port_of_base_url
from idhazh.llm.server import loopback_url, server_argv
from utilities.model_runtime import BIN_DIR, SERVER_BINARY

MEMINFO = Path("/proc/meminfo")
SAMPLE_SECONDS = 0.25
BUFFER = re.compile(r"load_tensors:\s+(\S+) model buffer size =\s+([\d.]+) MiB")
REPACK_BUFFERS = {"AMX", "CPU_REPACK"}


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


def run_trial(args, work, argv, base, request_file, mode, readings):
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
    readings.update(
        total_ram_kib=start["MemTotal"], initial_available_kib=start["MemAvailable"],
        min_available_kib=start["MemAvailable"],
        initial_swap_used_kib=start["SwapTotal"] - start["SwapFree"],
        peak_swap_used_kib=start["SwapTotal"] - start["SwapFree"],
        cached_weight_bytes_at_start=resident,
    )
    log = work / f"{mode}.log"
    curl = ["curl", "--disable", "--noproxy", "*", "--silent", "--fail"]
    started = time.monotonic()
    with log.open("wb") as stream:
        server = subprocess.Popen(
            argv, stdout=stream, stderr=subprocess.STDOUT,
            env={**os.environ, "LD_LIBRARY_PATH": BIN_DIR.resolve().as_posix()},
        )
        try:
            deadline = started + args.ready_seconds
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

            response = work / "response.json"
            requested = time.monotonic()
            with request_file.open("rb") as request, response.open("wb") as reply:
                with subprocess.Popen(
                    [*curl, "--max-time", str(args.request_seconds), "--header",
                     "Content-Type: application/json", "--data-binary", "@-", f"{base}/completion"],
                    stdin=request, stdout=reply,
                ) as client:
                    while client.poll() is None:
                        if server.poll() is not None:
                            client.terminate()
                            raise RuntimeError("model server exited during its only request")
                        sample(server.pid, readings)
                        time.sleep(SAMPLE_SECONDS)
                    if client.returncode != 0:
                        raise RuntimeError(f"the only request failed (curl exit {client.returncode})")
            readings["request_seconds"] = time.monotonic() - requested
            result = json.loads(response.read_text(encoding="utf-8"))
            timings = result["timings"]
            readings.update(
                prompt_tokens=timings["prompt_n"], cached_tokens=timings["cache_n"],
                generated_tokens=result["tokens_predicted"], prompt_ms=timings["prompt_ms"],
                generation_ms=timings["predicted_ms"],
                generation_tokens_per_second=timings["predicted_per_second"],
                reply_sha256=hashlib.sha256(result["content"].encode()).hexdigest(),
            )
        finally:
            readings["server_exit"] = server.poll()
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
            text = log.read_text(errors="replace")
            readings["weight_buffers_mib"] = {name: float(size) for name, size in BUFFER.findall(text)}
            readings["requested_mode_observed"] = f"(load_mode = {mode})" in text
            kills_at_end = oom_kills()
            readings["oom_kill_delta"] = (
                None if kills_at_start is None or kills_at_end is None
                else kills_at_end - kills_at_start
            )

    if (
        not readings["requested_mode_observed"]
        or not readings["weight_buffers_mib"].keys() & REPACK_BUFFERS
        or readings["generated_tokens"] != args.max_new_tokens
        or readings["cached_tokens"] != 0
        or min(readings["prompt_tokens"], readings["prompt_ms"], readings["generation_ms"]) <= 0
        or readings.get("peak_server_rss_kib", 0) <= 0
    ):
        raise RuntimeError("the run did not supply the required load, memory and fixed-token evidence")


def compare(args):
    settings = load()
    model = settings.models.summarizer
    port = port_of_base_url(settings.app.model_server.base_url)
    base = loopback_url(port)
    if base != settings.app.model_server.base_url or model.server.get("--load-mode") != "none":
        raise ValueError("expected the current no-mapping preset on the configured loopback")
    capture = json.loads(args.capture.read_text(encoding="utf-8"))
    provenance = json.loads((args.capture.parents[1] / "items/inputs.json").read_text(encoding="utf-8"))
    prompt = capture["prompt"]
    digest = hashlib.sha256(prompt.encode()).hexdigest()
    if (
        capture["call"] != "summary" or digest != capture["prompt_sha256"]
        or provenance["model_sha256"] != model.sha256 or provenance["runtime_build"] != args.build
    ):
        raise ValueError("retained prompt, weights or runtime provenance did not match")

    cpu = next(line.partition(":")[2].strip() for line in Path("/proc/cpuinfo").read_text().splitlines()
               if line.startswith("model name"))
    report = {"cpu": cpu, "build": args.build, "model_sha256": model.sha256,
              "item_id": capture["item_id"], "prompt_sha256": digest,
              "fixed_tokens": args.max_new_tokens, "file_cache": "warm for each trial",
              "trials": {}, "comparable": False}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            request = work / "request.json"
            request.write_text(json.dumps({
                "prompt": prompt, "n_predict": args.max_new_tokens, "temperature": 0,
                "seed": model.sampling["seed"], "cache_prompt": False, "ignore_eos": True,
            }), encoding="utf-8")
            for mode in ("none", "mmap"):
                argv = server_argv(
                    binary=SERVER_BINARY, weights=args.weights, model=model,
                    server={**model.server, "--load-mode": mode}, port=port,
                )
                readings = report["trials"][mode] = {}
                run_trial(args, work, argv, base, request, mode, readings)
            first, second = report["trials"].values()
            for key in ("prompt_tokens", "reply_sha256"):
                if first[key] != second[key]:
                    raise RuntimeError(f"trials differed in {key}")
            if first["weight_buffers_mib"].keys() & REPACK_BUFFERS != second["weight_buffers_mib"].keys() & REPACK_BUFFERS:
                raise RuntimeError("trials used different weight repacking backends")
            report["comparable"] = True
    finally:
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--build", required=True)
    parser.add_argument("--max-new-tokens", type=int, required=True)
    parser.add_argument("--ready-seconds", type=int, required=True)
    parser.add_argument("--request-seconds", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    compare(parser.parse_args())
