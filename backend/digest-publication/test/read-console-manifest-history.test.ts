/** Does the console read the newest manifest and its bounded predecessor? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
  async function put(relative: string, value: unknown) {
    const target = join(digestRoot, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(value));
  }
  try {
    for (const [date, withInputs] of [
      ["2026-03-09", true], ["2026-03-10", true], ["2026-03-11", false], ["2026-03-12", false],
    ] as const) {
      await put(`${date.replaceAll("-", "/")}/run.json`, manifest(date, withInputs));
    }
    const earlier = manifest("2026-03-11");
    const at = "2026-03-11T00:10:00Z";
    await put("2026/03/11/run.json", {
      ...earlier, version: "2026-03-01",
      runs: [{ ...earlier.runs[0], verticals: [{ id: "ai", planned: 1, published: 2 }] }],
    });
    await put("2026/03/11/digest.json", {
      date: earlier.date, generated_at: at, partial: false, items_planned: 1, items_failed: 0,
      runs: [{ n: 1, at, run_id: `${earlier.date}-1`, items_added: 1 }],
      verticals: [{ id: "ai", display_name: "AI", count: 1 }],
      items: [{
        item_id: "ai-01", vertical: "ai", title: "Headline", source_url: "https://example.test/article",
        source_id: "news", source_name: "News", band: "medium", summary: "A saved story.",
        introduced_by_run: 1,
      }],
    });
    const result = await readConsoleManifestHistory({ digestRoot, today: "2026-03-10", windowDays: 2 });
    expect(result.anchor).toBe("2026-03-12");
    expect(result.first).toBe("2026-03-11");
    expect(result.manifests.map(row => row.date)).toEqual(["2026-03-11", "2026-03-12"]);
    expect(result.manifests[0]?.runs[0]?.verticals[0]?.published).toBe(1);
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
    const target = join(digestRoot, "2026", "03", "31", "run.json");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(manifest("2026-03-30")));
    await expect(readConsoleManifestHistory({
      digestRoot, today: "2026-03-10", windowDays: 1,
    })).rejects.toThrow("another day");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
