/** Does the console read the newest manifest and its bounded predecessor? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readConsoleManifestHistory } from "../src/read-console-manifest-history";

const inputs = {
  model_sha256: "a".repeat(64), quantisation: "q4", runtime_build: "r1",
  chat_template_sha256: "b".repeat(64), prompt_sha256: "c".repeat(64),
  output_schema_sha256: "d".repeat(64), truncation_cap_tokens: 100,
  sampling: { temperature: "0" }, runtime_flags: { "-t": "4" },
  n_ctx: 1024, n_batch: 32, n_ubatch: 16, n_threads: 4, runner_class: "cpu",
  extractor_version: "e1", sanitizer_version: "s1",
};

function manifest(date: string, withInputs = false) {
  return {
    date, runs: [{
      run_id: `${date}-1`, n: 1, started_at: `${date}T00:00:00Z`, completed_at: `${date}T00:10:00Z`,
      status: "completed", commit_sha: "a".repeat(40), runner: "runner",
      items_planned: 1, items_succeeded: 1, items_failed: 0, site_bytes: 100, site_files: 1,
      inputs: withInputs ? inputs : null,
    }],
  };
}

test("anchors on the newest manifest and finds the nearest independent predecessor", async () => {
  const root = await mkdtemp(join(process.cwd(), ".console-manifests-"));
  const digestRoot = join(root, "digest");
  const stateRoot = join(root, "state");
  const configRoot = join(root, "config");
  async function put(rootPath: string, relative: string, value: unknown) {
    const target = join(rootPath, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(value));
  }
  try {
    await mkdir(stateRoot);
    const registry = JSON.parse(await readFile(resolve(import.meta.dir, "../../../config/ledgers.json"), "utf8"));
    registry.families.find((family: { name: string }) => family.name === "day-metrics").ledgers[0].prefix = ["day-metrics", "records"];
    await put(configRoot, "ledgers.json", registry);
    for (const [date, withInputs] of [
      ["2026-03-09", true], ["2026-03-10", true], ["2026-03-11", false], ["2026-03-12", false],
    ] as const) {
      await put(digestRoot, `${date.replaceAll("-", "/")}/run.json`, manifest(date, withInputs));
    }
    const earlier = manifest("2026-03-11");
    const at = "2026-03-11T00:10:00Z";
    await put(digestRoot, "2026/03/11/run.json", {
      ...earlier, version: "2026-03-01",
      runs: [{ ...earlier.runs[0], verticals: [{ id: "ai", planned: 1, published: 2 }] }],
    });
    await put(digestRoot, "2026/03/11/digest.json", {
      date: earlier.date, generated_at: at, partial: false, items_planned: 1, items_failed: 0,
      runs: [{ n: 1, at, run_id: `${earlier.date}-1`, items_added: 1 }],
      verticals: [{ id: "ai", display_name: "AI", count: 1 }],
      items: [{
        item_id: "ai-01", vertical: "ai", title: "Headline", source_url: "https://example.test/article",
        source_id: "news", source_name: "News", band: "medium", summary: "A saved story.",
        introduced_by_run: 1,
      }],
    });
    await put(stateRoot, "day-metrics/records/2026/03/12.json", {
      date: "2026-03-12", revision: 1, runs: 1, model_id: "model", items_published: 1,
      items_planned: 1, items_failed: 0, visuals_rendered: 0, items_truncated: 0,
      summaries_scored: 0, extraction_suspect: 0, sources_present: 1,
      sources: [{ source_id: "source", published: 1, truncated: 0 }],
    });
    const result = await readConsoleManifestHistory({ digestRoot, stateRoot, configRoot, today: "2026-03-10", windowDays: 2 });
    expect(result.anchor).toBe("2026-03-12");
    expect(result.first).toBe("2026-03-11");
    expect(result.manifests.map(row => row.date)).toEqual(["2026-03-11", "2026-03-12"]);
    expect(result.manifests[0]?.runs[0]?.verticals[0]?.published).toBe(1);
    expect(result.metrics.map(row => row.date)).toEqual(["2026-03-12"]);
    expect(Object.keys(result.predecessorInputs)).toEqual(["2026-03-10"]);
    expect(result.predecessorInputs["2026-03-10"]?.[0]?.model_sha256).toBe(inputs.model_sha256);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

test("rejects a manifest stored under another date", async () => {
  const root = await mkdtemp(join(process.cwd(), ".console-manifests-"));
  try {
    const digestRoot = join(root, "digest");
    const stateRoot = join(root, "state");
    await mkdir(stateRoot);
    const target = join(digestRoot, "2026", "03", "31", "run.json");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(manifest("2026-03-30")));
    await expect(readConsoleManifestHistory({
      digestRoot, stateRoot, configRoot: resolve(import.meta.dir, "../../../config"), today: "2026-03-10", windowDays: 1,
    })).rejects.toThrow("another day");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
