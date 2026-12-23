/** Do retained run manifests keep their clocks, identities and accounting? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readRunManifest } from "../src/read-run-manifest";
import { DigestDaySchema } from "../src/schemas/digest-day.schema";
import { RunManifestSchema, RUN_VERTICAL_RECOUNT_VERSION } from "../src/schemas/digest-run-manifest.schema";
import { serializeRunManifest } from "../src/serialize-run-manifest";

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../../../tests/fixtures/contracts/run-manifest/${name}`, import.meta.url), "utf8"));
}

describe("run manifest", () => {
  test("reads retained runs, preserves wire aliases and discards retired fields", () => {
    const raw = fixture("two-runs.json");
    const runs = raw.runs as Record<string, unknown>[];
    runs[0]!.pipeline_fingerprints = {};
    runs[0]!.determinism_violations = 2;
    for (const run of runs) {
      for (const count of run.verticals as Record<string, unknown>[]) {
        delete count.eligible_feeds;
        delete count.feed_floor;
      }
    }
    const parsed = RunManifestSchema.parse(raw);
    for (const run of parsed.runs) {
      expect(run).not.toHaveProperty("pipeline_fingerprints");
      expect(run).not.toHaveProperty("determinism_violations");
      expect(run).toHaveProperty("items_routed");
      expect(run).toHaveProperty("route_ms");
      expect(run.verticals.every(count => count.eligible_feeds === null && count.feed_floor === null)).toBe(true);
    }
    expect(RunManifestSchema.safeParse(fixture("runs-with-a-gap.json")).success).toBe(true);
    expect(RunManifestSchema.parse(JSON.parse(serializeRunManifest(parsed, {
      retainedJson: JSON.stringify(raw),
    })))).toEqual(parsed);
  });

  test("rejects duplicated, foreign or unbalanced runs", () => {
    const raw = fixture("two-runs.json");
    const original = raw.runs as Record<string, unknown>[];
    for (const runs of [
      [original[0], original[0]],
      [{ ...original[0], run_id: "2020-01-01-1" }],
      [{ ...original[0], items_planned: -1 }],
      [{ ...original[0], status: "completed", completed_at: null }],
      [{ ...original[0], items_succeeded: 0, items_failed: 0, items_skipped: 0, items_planned: 1 }],
    ]) {
      expect(RunManifestSchema.safeParse({ ...raw, runs }).success).toBe(false);
    }
  });

  test("recounts former whole-day vertical totals against the run that introduced each story", () => {
    const raw = readFileSync(new URL("../../../tests/fixtures/contracts/run-manifest/two-runs.json", import.meta.url), "utf8");
    const legacy = raw.replace('"id": "ai","planned": 2,"published": 2', '"id": "ai","planned": 2,"published": 3');
    const value = JSON.parse(legacy);
    const day = DigestDaySchema.parse(JSON.parse(readFileSync(new URL(
      "../../../tests/fixtures/contracts/digest-day/two-runs.json", import.meta.url,
    ), "utf8")));

    expect(RunManifestSchema.safeParse(value).success).toBe(false);
    const migrated = readRunManifest(value, day);
    expect(migrated.version).toBe(RUN_VERTICAL_RECOUNT_VERSION);
    expect(migrated.runs.map(run => run.verticals.find(count => count.id === "ai")?.published)).toEqual([1, 1]);
    const output = serializeRunManifest(migrated, { retainedJson: legacy, retainedDay: day });
    expect(output).toContain('"temperature": 0.0');
    expect(RunManifestSchema.parse(JSON.parse(output))).toEqual(migrated);
    expect(() => readRunManifest({ ...value, version: RUN_VERTICAL_RECOUNT_VERSION }, day)).toThrow("cannot publish more");
    expect(() => readRunManifest({ ...value, date: "2026-08-22" }, day)).toThrow();
  });

  test("keeps retained model-setting float spellings and writes typed rates as floats", () => {
    const raw = readFileSync(new URL("../../../tests/fixtures/contracts/run-manifest/two-runs.json", import.meta.url), "utf8");
    const manifest = RunManifestSchema.parse(JSON.parse(raw));
    manifest.runs.reverse();
    manifest.runs[0]!.evaluation_sample_rate = 1;
    manifest.runs[0]!.same_story_floor_applied = 0;
    const output = serializeRunManifest(manifest, { retainedJson: raw });
    expect(output.match(/"temperature": 0\.0/g)).toHaveLength(3);
    expect(output.match(/"top_p": 1\.0/g)).toHaveLength(3);
    expect(output).toContain('"evaluation_sample_rate": 1.0');
    expect(output).toContain('"same_story_floor_applied": 0.0');
    expect(RunManifestSchema.parse(JSON.parse(output))).toEqual(manifest);
  });

  test("requires number sources for model settings on new runs", () => {
    const raw = readFileSync(new URL("../../../tests/fixtures/contracts/run-manifest/two-runs.json", import.meta.url), "utf8");
    const configJson = readFileSync(new URL("../../../config/models/ornith-1.5-9b-q4km.json", import.meta.url), "utf8");
    const config = JSON.parse(configJson);
    const manifest = RunManifestSchema.parse(JSON.parse(raw));
    const run = manifest.runs[0]!;
    const model = run.models.find(entry => entry.role === "summarize")!;
    model.model_ref.id = config.summarizer.id;
    model.model_ref.inference = {};
    model.model_ref.server = config.summarizer.server;
    model.model_ref.request = {};
    run.models = [model];
    manifest.runs = [run];
    expect(() => serializeRunManifest(manifest)).toThrow("original validated JSON number source");
    const output = serializeRunManifest(manifest, { modelConfigJson: configJson });
    expect(output).toContain('"--slot-prompt-similarity": 0.1');
    expect(RunManifestSchema.parse(JSON.parse(output))).toEqual(manifest);
  });
});
