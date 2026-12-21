/** Does the native composer match the current Python producer on bounded inputs? */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { DayMetricsSchema } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { FeedHealthRowSchema } from "../../../packages/common-contracts/src/schemas/feed-health.schema";
import { PipelineInputsSchema } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";
import { RunManifestSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";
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

test("complete band matches Python for a failed run and absent evidence", () => {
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
  const samples = [empty, observed];
  const root = resolve(import.meta.dir, "../../..");
  const result = spawnSync(process.env.PYTHON ?? "python", ["-c", python], {
    cwd: root, env: { ...process.env, PYTHONPATH: resolve(root, "backend") },
    input: JSON.stringify(samples), encoding: "utf8", timeout: 30000,
  });
  if (result.error) throw result.error;
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  const expected = JSON.parse(result.stdout) as Array<{ data: unknown; json: string }>;
  expect(samples.map(composeConsoleBand)).toEqual(expected.map(row => ConsoleBandSchema.parse(row.data)));
  expect(samples.map(sample => serializeConsoleBand(composeConsoleBand(sample))))
    .toEqual(expected.map(row => row.json));
}, 30000);
