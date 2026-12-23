/** Does the native composer match the current Python producer on bounded inputs? */
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { DayMetricsSchema } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { FeedHealthRowSchema } from "../../../packages/common-contracts/src/schemas/feed-health.schema";
import { PipelineInputsSchema } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";
import { LLAMA_SERVING_CONTRACT_VERSION } from "../../../packages/common-contracts/src/schemas/llama-serving.schema";
import { composeConsoleBand, type ConsoleBandInputs } from "../src/console-band-compose";
import { serializeConsoleBand } from "../src/serialize-console-band";

const python = String.raw`
import json
import sys
from idhazh.contracts.day_metrics import DayMetrics
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.knobs.collect import CollectConfig
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.run_manifest import RunManifest
from idhazh.telemetry.publish.console_band import BandDay, build
from idhazh.telemetry.publish.settings_moved import checker_moved, inputs_moved

def compose(data):
    manifests = [RunManifest.model_validate(row) for row in data["manifests"]]
    metrics = {row["date"]: DayMetrics.model_validate(row) for row in data["metrics"]}
    days = [
        BandDay(manifest.date, manifest.runs,
                metrics[manifest.date].items_published if manifest.date in metrics else 0)
        for manifest in manifests
    ]
    newest = max((manifest.date for manifest in manifests), default=None)
    inputs = {
        day: [PipelineInputs.model_validate(row) for row in rows]
        for day, rows in data["predecessorInputs"].items()
    }
    inputs.update({
        manifest.date: [run.inputs for run in manifest.runs if run.inputs is not None]
        for manifest in manifests
    })
    planned = {
        run.run_id: run.shards
        for manifest in manifests if manifest.date == newest
        for run in manifest.runs if run.shards is not None
    }
    result = build(
        generated_at=data["generatedAt"], days=days,
        feeds=[FeedHealthRow.model_validate(row) for row in data["feeds"]],
        health_rows=data["healthRows"], record=metrics.get(newest),
        machine_rows=[], planned_shards=planned,
        run=RunConfig(success_floor_pct=data["successFloorPct"]),
        collect=CollectConfig(
            availability_strikes_before_rest=data["quarantineAfter"],
            reliability_floor=data["reliabilityFloor"],
            source_yield_alarm_min_decisions=data["minimumDecisions"],
        ),
        sources=[], decline_rates=data["declineRates"],
        compaction_lag_days=data["compactionLagDays"],
        rows_uncompacted=data["rowsUncompacted"],
        covers_through=data["coversThrough"],
        settings_changes=inputs_moved(inputs, data["first"]),
        checker_changes=checker_moved(data["checkerVersions"], data["first"]),
        feed_history_complete=data["feedHistoryComplete"],
    )
    return {"data": result.model_dump(mode="json"), "json": result.to_json()}

print(json.dumps([compose(data) for data in json.load(sys.stdin)]))
`;

const empty: ConsoleBandInputs = {
  generatedAt: "2026-01-02T12:00:00Z", anchor: "2026-01-02", first: "2026-01-01", windowDays: 2,
  manifests: [], metrics: [], predecessorInputs: {}, checkerVersions: {},
  feeds: [], feedHistoryComplete: true, healthRows: [], hostReadings: [],
  sources: [], declineRates: {}, successFloorPct: 70, quarantineAfter: 2,
  reliabilityFloor: 0.5, minimumDecisions: 30, declineRateFloor: 0,
  declineRateCeiling: 1, compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null,
};

function inputs(temperature: string) {
  return PipelineInputsSchema.parse({
    model_sha256: "a".repeat(64), quantisation: "q4", runtime_build: "r1",
    chat_template_sha256: "b".repeat(64), prompt_sha256: "c".repeat(64),
    output_schema_sha256: "d".repeat(64), truncation_cap_tokens: 100,
    sampling: { temperature }, runtime_flags: { "-t": "4" },
    n_ctx: 1024, n_batch: 32, n_ubatch: 16, n_threads: 4, runner_class: "cpu",
    extractor_version: "e1", sanitizer_version: "s1",
  });
}

function manifest(date: string, failed: number, bytes: number, temperature: string) {
  return RunManifestSchema.parse({ date, runs: [{
    run_id: `${date}-1`, n: 1, started_at: `${date}T00:00:00Z`, completed_at: `${date}T00:10:00Z`,
    status: failed ? "partial" : "completed", commit_sha: "a".repeat(40), runner: "runner",
    items_planned: 2, items_succeeded: 2 - failed, items_failed: failed,
    site_bytes: bytes, site_files: 1, inputs: inputs(temperature),
  }] });
}

function observedManifest(date: string, revision: string, blobDigest: string | null) {
  const saved = manifest(date, 0, 1000000, "0");
  const run = saved.runs[0]!;
  const primary = {
    repo: "fixture/model", file: "model.gguf", revision, byte_count: 100,
    content_id: { kind: "sha256", digest: run.inputs!.model_sha256 },
  };
  const companions = blobDigest === null ? [] : [{
    repo: primary.repo, file: "chat_template.jinja", revision, byte_count: 10,
    content_id: { kind: "git-blob", digest: blobDigest },
  }];
  return RunManifestSchema.parse({ ...saved, runs: [{
    ...run,
    inputs: { ...run.inputs, model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: "models/example.json",
      model_id: "example", preset_sha256: "b".repeat(64), files: [primary, ...companions],
    } },
    models: [{ role: "summarize", model_ref: {
      id: "example", repo: primary.repo, file: primary.file, revision, byte_count: primary.byte_count,
      quantisation: "q4", sha256: primary.content_id.digest, companion_files: companions,
    } }],
  }] });
}

test("the band matches Python for failed runs, missing evidence and verified model companions", async () => {
  const metrics = DayMetricsSchema.parse({
    date: "2026-01-02", revision: 1, runs: 1, model_id: "model", items_published: 1,
    items_planned: 2, items_failed: 1, visuals_rendered: 0, items_truncated: 1,
    summaries_scored: 0, extraction_suspect: 0, sources_present: 1,
    sources: [{ source_id: "source", published: 1, truncated: 1 }],
  });
  const feed = FeedHealthRowSchema.parse({
    date: "2026-01-02", run_id: "2026-01-02-1", feed_id: "feed",
    checked_at: "2026-01-02T00:00:00Z", outcome: "blocked",
  });
  const observed: ConsoleBandInputs = {
    ...empty,
    manifests: [manifest("2026-01-01", 0, 1000000, "0"), manifest("2026-01-02", 1, 1100000, "1")],
    metrics: [metrics],
    feeds: [feed], feedHistoryComplete: false,
    healthRows: [{
      date: "2026-01-02", run_id: "2026-01-02-1", outcome: "failed", code: "context_exceeded",
      summarize_ms: "30000", prefill_ms: "1000", input_tokens: "100", cached_tokens: "0",
    }],
    checkerVersions: { "2026-01-01": ["judge;metrics-v1"], "2026-01-02": ["judge;metrics-v2"] },
  };
  const firstRevision = "a".repeat(40);
  const laterRevision = "b".repeat(40);
  const firstBlob = "c".repeat(40);
  const laterBlob = "d".repeat(40);
  const withCompanions: ConsoleBandInputs = {
    ...empty, generatedAt: "2026-01-08T12:00:00Z", anchor: "2026-01-08", windowDays: 8,
    manifests: [
      manifest("2026-01-01", 0, 1000000, "0"),
      observedManifest("2026-01-02", firstRevision, null),
      manifest("2026-01-03", 0, 1000000, "0"),
      observedManifest("2026-01-04", firstRevision, firstBlob),
      observedManifest("2026-01-05", laterRevision, firstBlob),
      observedManifest("2026-01-06", laterRevision, laterBlob),
      observedManifest("2026-01-07", laterRevision, null),
      observedManifest("2026-01-08", laterRevision, laterBlob),
    ],
  };
  const samples = [empty, observed, withCompanions];
  const root = resolve(import.meta.dir, "../../..");
  const child = Bun.spawn([process.env.PYTHON ?? "python", "-c", python], {
    cwd: root, env: { ...process.env, PYTHONPATH: resolve(root, "backend") },
    stdin: Buffer.from(JSON.stringify(samples)), stdout: "pipe", stderr: "pipe",
    signal: AbortSignal.timeout(30_000),
  });
  const [status, stdout, stderr] = await Promise.all([
    child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
  ]);
  expect(stderr).toBe("");
  expect(status).toBe(0);
  const expected = JSON.parse(stdout) as Array<{ data: unknown; json: string }>;
  const bands = samples.map(composeConsoleBand);
  expect(bands).toEqual(expected.map(row => ConsoleBandSchema.parse(row.data)));
  expect(bands[2]?.settings_moved?.changes).toEqual(
    ["2026-01-04", "2026-01-06", "2026-01-07", "2026-01-08"]
      .map(date => ({ date, inputs: ["model_observation"] })),
  );
  expect(samples.map(sample => serializeConsoleBand(composeConsoleBand(sample))))
    .toEqual(expected.map(row => row.json));
}, 30000);
