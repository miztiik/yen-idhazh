import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { access, readFile, rmdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import { readDigestWorkerItems } from "../../../backend/digest-publication/src/read-digest-worker-items";
import {
  admitRestoredDigestInputs, admitRetainedInventory, restoreDigestInputs, verifyRetainedArchive,
} from "../src/restore-digest-inputs";

const revision = "a".repeat(40);
const bytes = new TextEncoder().encode("retained archive");
const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const run = {
  id: 21, run_attempt: 2, head_sha: revision, path: ".github/workflows/digest.yml",
  status: "completed", conclusion: "failure", run_started_at: "2026-12-19T00:00:00Z",
};
const artifact = (id: number, name: string) => ({
  id, name, digest, expired: false, created_at: "2026-12-19T00:01:00Z",
  workflow_run: { id: run.id, head_sha: revision },
});
const inventory = (entries: unknown[]) => ({ total_count: entries.length, entries });
async function zipFiles(files: ReadonlyMap<string, Uint8Array>): Promise<Buffer> {
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  zip.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const done = new Promise<Buffer>((resolve, reject) => {
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
  for (const [name, value] of files) zip.addBuffer(Buffer.from(value), name);
  zip.end();
  return done;
}
async function zipFile(name: string, value: Uint8Array): Promise<Buffer> {
  return zipFiles(new Map([[name, value]]));
}
async function zipSelection(
  articles: unknown[] = [],
  identity: Record<string, unknown> = {},
): Promise<Buffer> {
  return zipFile("selected-articles.json", Buffer.from(JSON.stringify({
    schema_version: "2026-12-11", run_id: "2026-12-19-21", attempt: 2, date: "2026-12-19",
    evaluated_at: "2026-12-19T00:00:00Z", producer_sha: revision,
    config_sha256: "b".repeat(64), rank_offset: 0, articles, ...identity,
  })));
}
const jobs = [
  { name: "work (0)", conclusion: "success" },
  { name: "work (1)", conclusion: "failure" },
  { name: "work (2)", conclusion: "success" },
];
const artifacts = [
  artifact(1, "planner-article-text-21-2"),
  artifact(2, "items-0"),
];
const at = "2026-12-19T00:00:00Z";
const url = "https://article.example/story";
const urlKey = deriveUrlKey(url);
const itemId = deriveDigestItemId(urlKey);
const selectedRow = {
  url_key: urlKey, canonical_url: url, item_id: itemId, feed_id: "feed", publisher_id: null,
  title: "Headline", categories: [], author: null, published_at: at, published_at_source: "source",
  weight: 1, word_count: 2, substance_word_count: 2, article_text: "Saved text",
  editorial_rank: 1, estimated_work: 2, worker_assignment: 0, tier: 1,
  timing_at: at, timing_basis: "published_at", age_hours: 0, freshness_cutoff_at: at,
  occurrence_id: "00000000-0000-4000-8000-000000000000", fetched_at: at,
  extractor_version: "1", sanitizer_version: "1",
  ratings: { feed_authority_score: 1, recency_score: 0, base_article_score: 1, marginal_score: 1,
    adjustments: ["article_pass_rate", "substance_quality_score", "domain_diversity_penalty",
      "feed_diversity_penalty", "novelty_bonus"].map(term => ({ term, value: 0 })) },
};

function workerPayloads(): Map<string, Record<string, unknown>> {
  const identity = { item_id: itemId, url_key: urlKey };
  const runIdentity = { run_id: "2026-12-19-21", date: "2026-12-19" };
  const summary = "A saved summary.";
  return new Map([
    [`${itemId}.article.json`, {
      ...identity, canonical_url: url, source_id: "feed", tier: 1, rank_score: 1, fetched_at: at,
      status: "ok", title: "Headline", text: "Saved text", extractor_version: "1", sanitizer_version: "1", section_id: null, tags: [],
    }],
    [`${itemId}.summary.json`, {
      ...identity, summary, output_digest: deriveSummaryOutputDigest(summary), model_id: "model",
      generated_at: at, status: "ok",
    }],
    [`${itemId}.eval.json`, {
      ...identity, ...runIdentity, source_url: url, title: "Headline", vertical: null, model_id: "model",
      summary_attempt: 1, hhem: 0.9, hhem_full: 0.8, hhem_delta: 0.1, truncation_flagged: false,
      compression: 0.5, band: "high", summary_words: 2, output_digest: deriveSummaryOutputDigest(summary),
      scorer_version: "scorer", scored_at: at,
    }],
    [`${itemId}.health.json`, {
      ...identity, ...runIdentity, canonical_url: url, vertical: null, source_id: "feed",
      stage: "summarize", outcome: "ok", machine_shard: 0, machine_job: "work",
    }],
    [`${itemId}.visual.json`, {
      ...identity, kind: "none", model_id: "model", decided_at: at, asked_the_model: false,
    }],
    ["inputs.json", {
      model_sha256: "1".repeat(64), quantisation: "Q4", runtime_build: "runtime",
      chat_template_sha256: "2".repeat(64), prompt_sha256: "3".repeat(64), turn_markers_sha256: null,
      output_schema_sha256: "4".repeat(64), truncation_cap_tokens: 8192,
      sampling: { temperature: "0.0000" }, runtime_flags: { "-ctk": "runtime-default" }, n_ctx: 8192,
      n_batch: 512, n_ubatch: 512, n_threads: 4, runner_class: "runner",
      extractor_version: "1", sanitizer_version: "1",
    }],
  ]);
}
const encodePayloads = (payloads: ReadonlyMap<string, Record<string, unknown>>) =>
  new Map([...payloads].map(([name, value]) => [name, Buffer.from(JSON.stringify(value))]));
const withDigest = (id: number, name: string, value: Uint8Array) => ({
  ...artifact(id, name), digest: `sha256:${createHash("sha256").update(value).digest("hex")}`,
});

describe("retained attempt admission", () => {
  test("uses the complete job matrix, including empty trailing workers", () => {
    const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory(artifacts));
    expect(admitted.shardCount).toBe(3);
    expect([...admitted.failedShards]).toEqual([1]);
    expect([...admitted.workers.keys()]).toEqual([0]);
    verifyRetainedArchive(admitted.selection, bytes);
    expect(() => verifyRetainedArchive(admitted.selection, new Uint8Array([0]))).toThrow();
  });

  test("refuses incomplete, duplicate, noncontiguous or ambiguous matrix inventories", () => {
    for (const candidate of [
      { total_count: 4, entries: jobs },
      inventory([jobs[0], jobs[2]]),
      inventory([jobs[0], jobs[0]]),
      inventory([{ name: "work (00)", conclusion: "success" }]),
      inventory([{ name: "work (0)", conclusion: null }]),
    ]) {
      expect(() => admitRetainedInventory("21", run, candidate, inventory(artifacts))).toThrow();
    }
  });

  test("refuses foreign, expired, old-attempt, ambiguous and undispatched artifacts", () => {
    for (const candidate of [
      [{ ...artifacts[0], expired: true }],
      [{ ...artifacts[0], workflow_run: { id: 21, head_sha: "b".repeat(40) } }],
      [{ ...artifacts[0], created_at: "2026-12-18T23:59:59Z" }],
      [artifact(1, "planner-article-text-21-1")],
      [artifacts[0], artifacts[0]],
      [artifacts[0], artifact(3, "items-3")],
      [artifacts[0], artifact(3, "items-00")],
      [{ ...artifacts[0], digest: "sha256:wrong" }],
    ]) {
      expect(() => admitRetainedInventory("21", run, inventory(jobs), inventory(candidate))).toThrow();
    }
  });

  test("selects a trusted work-receipts archive per planned shard and leaves out any it cannot trust", () => {
    const receipts = (id: number, shard: number | string) => artifact(id, `work-receipts-${shard}`);
    const admitted = admitRetainedInventory(
      "21", run, inventory(jobs), inventory([...artifacts, receipts(10, 0), receipts(11, 2)]),
    );
    expect([...admitted.receipts.keys()]).toEqual([0, 2]);
    for (const untrusted of [
      [{ ...receipts(10, 0), expired: true }],
      [{ ...receipts(10, 0), workflow_run: { id: 21, head_sha: "b".repeat(40) } }],
      [{ ...receipts(10, 0), created_at: "2026-12-18T23:59:59Z" }],
      [{ ...receipts(10, 0), digest: "sha256:wrong" }],
      [receipts(10, 3)],
      [receipts(10, "00")],
      [receipts(10, 0), receipts(11, 0)],
    ]) {
      const left = admitRetainedInventory("21", run, inventory(jobs), inventory([...artifacts, ...untrusted]));
      expect(left.receipts.size).toBe(0);
      expect([...left.workers.keys()]).toEqual([0]);
    }
  });

  test("refuses a different or incomplete source execution", () => {
    for (const candidate of [
      { ...run, id: 22 }, { ...run, status: "in_progress" }, { ...run, conclusion: "cancelled" },
      { ...run, path: ".github/workflows/other.yml" }, { ...run, run_started_at: "2026-02-30T00:00:00Z" },
    ]) {
      expect(() => admitRetainedInventory("21", candidate, inventory(jobs), inventory(artifacts))).toThrow();
    }
    expect(() => admitRetainedInventory("021", run, inventory(jobs), inventory(artifacts))).toThrow();
  });

  test("stages an empty selection only in a new directory and refuses to overwrite it", async () => {
    const bytes = await zipSelection();
    const platformDigest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const selected = { ...artifact(1, "planner-article-text-21-2"), digest: platformDigest };
    const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([selected]));
    const destination = join(import.meta.dir, `retained-staging-${process.pid}`);
    const options = {
      inventory: admitted, archives: new Map([["selection", bytes]]), destination,
      maxExpandedBytes: 4096, maxFileBytes: 4096, maxMembers: 4,
    };
    const result = await restoreDigestInputs(options);
    try {
      expect(result.members).toEqual([]);
      expect(result.shardCount).toBe(3);
      await writeFile(join(destination, "foreign"), "keep", { flag: "wx" });
      await expect(restoreDigestInputs(options)).rejects.toThrow();
      await access(join(destination, "foreign"));
    } finally {
      await unlink(join(destination, "foreign"));
      await rmdir(destination);
    }
  });

  test("refuses selection evidence from a different source run, attempt or revision", async () => {
    const destination = join(import.meta.dir, `retained-identity-${process.pid}`);
    for (const identity of [
      { run_id: "2026-12-19-22" },
      { attempt: 1 },
      { producer_sha: "b".repeat(40) },
    ]) {
      const selectedBytes = await zipSelection([], identity);
      const selected = {
        ...artifact(1, "planner-article-text-21-2"),
        digest: `sha256:${createHash("sha256").update(selectedBytes).digest("hex")}`,
      };
      const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([selected]));
      await expect(restoreDigestInputs({
        inventory: admitted, archives: new Map([["selection", selectedBytes]]), destination,
        maxExpandedBytes: 4096, maxFileBytes: 4096, maxMembers: 4,
      })).rejects.toThrow("Selected articles identify another source attempt");
      await expect(access(destination)).rejects.toThrow();
    }
  });

  test("refuses missing successful output or malformed worker data before creating a directory", async () => {
    const selectedBytes = await zipSelection([selectedRow]);
    const selected = { ...artifact(1, "planner-article-text-21-2"),
      digest: `sha256:${createHash("sha256").update(selectedBytes).digest("hex")}` };
    const destination = join(import.meta.dir, `retained-refusal-${process.pid}`);
    const common = { destination, maxExpandedBytes: 8192, maxFileBytes: 8192, maxMembers: 4 };
    const missing = admitRetainedInventory("21", run, inventory(jobs), inventory([selected]));
    await expect(restoreDigestInputs({
      ...common, inventory: missing, archives: new Map([["selection", selectedBytes]]),
    })).rejects.toThrow("Missing worker archive");
    await expect(access(destination)).rejects.toThrow();

    const workerBytes = await zipFile(`${itemId}.article.json`, Buffer.from("{}"));
    const worker = { ...artifact(2, "items-0"),
      digest: `sha256:${createHash("sha256").update(workerBytes).digest("hex")}` };
    const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([selected, worker]));
    await expect(restoreDigestInputs({
      ...common, inventory: admitted, archives: new Map([["selection", selectedBytes], ["items-0", workerBytes]]),
    })).rejects.toThrow("Invalid worker payload");
    await expect(access(destination)).rejects.toThrow();
  });

  test("validates and stages the original bytes of all six worker payload families", async () => {
    const source = encodePayloads(workerPayloads());
    const selection = await zipSelection([selectedRow]);
    const worker = await zipFiles(source);
    const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([
      withDigest(1, "planner-article-text-21-2", selection), withDigest(2, "items-0", worker),
    ]));
    const destination = join(import.meta.dir, `retained-full-${process.pid}`);
    const result = await restoreDigestInputs({
      inventory: admitted, archives: new Map([["selection", selection], ["items-0", worker]]),
      destination, maxExpandedBytes: 65536, maxFileBytes: 65536, maxMembers: 8,
    });
    try {
      expect(result.members).toEqual([...source.keys()].sort());
      expect(result.completedShards).toHaveLength(1);
      expect(result.completedShards[0]?.artifact_name).toBe("items-0");
      expect(result.completedShards[0]?.shard).toBe(0);
      expect(new Map(result.completedShards[0]?.members.map(member => [member.name, member.bytes])))
        .toEqual(source);
      const admittedItems = readDigestWorkerItems({
        selection: result.selection, dispatchCount: result.shardCount,
        accountingDate: result.selection.date, completedShards: result.completedShards,
      });
      expect(admittedItems.items[0]?.article?.item_id).toBe(itemId);
      expect(admittedItems.failedItemIds).toEqual([]);
      const admitted = admitRestoredDigestInputs(result);
      expect(admitted.source).toEqual({ runId: "21", attempt: 2, revision });
      expect(admitted.workers.items[0]?.article?.item_id).toBe(itemId);
      for (const [name, contents] of source) {
        expect(await readFile(join(destination, name))).toEqual(contents);
      }
    } finally {
      for (const name of source.keys()) await unlink(join(destination, name));
      await rmdir(destination);
    }
  });

  test("rejects contract-invalid data in every worker family before staging", async () => {
    const selection = await zipSelection([selectedRow]);
    const destination = join(import.meta.dir, `retained-contract-${process.pid}`);
    const invalid: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      [`${itemId}.article.json`, { status: "fetch_failed" }],
      [`${itemId}.summary.json`, { output_digest: "0".repeat(64) }],
      [`${itemId}.eval.json`, { hhem_delta: 0.5 }],
      [`${itemId}.health.json`, { outcome: "failed" }],
      [`${itemId}.visual.json`, { spec: "unexpected" }],
      ["inputs.json", { truncation_cap_tokens: 0 }],
    ];
    for (const [name, patch] of invalid) {
      const payloads = workerPayloads();
      payloads.set(name, { ...payloads.get(name), ...patch });
      const worker = await zipFiles(encodePayloads(payloads));
      const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([
        withDigest(1, "planner-article-text-21-2", selection), withDigest(2, "items-0", worker),
      ]));
      await expect(restoreDigestInputs({
        inventory: admitted, archives: new Map([["selection", selection], ["items-0", worker]]),
        destination, maxExpandedBytes: 65536, maxFileBytes: 65536, maxMembers: 8,
      })).rejects.toThrow("Invalid worker payload");
      await expect(access(destination)).rejects.toThrow();
    }
  });

  test("rejects valid payloads that identify another item, run or shard", async () => {
    const selection = await zipSelection([selectedRow]);
    const destination = join(import.meta.dir, `retained-mismatch-${process.pid}`);
    const invalid: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
      [`${itemId}.summary.json`, { item_id: deriveDigestItemId(deriveUrlKey("https://article.example/other")) },
        "Worker payload identifies another item"],
      [`${itemId}.eval.json`, { run_id: "2026-12-19-22" }, "Worker payload identifies another run"],
      [`${itemId}.health.json`, { machine_shard: 1 }, "Worker payload identifies another shard"],
      [`${itemId}.article.json`, { source_id: "another-feed" }, "Worker payload identifies another source or URL"],
      [`${itemId}.health.json`, { canonical_url: "https://article.example/other" },
        "Worker payload identifies another source or URL"],
      [`${itemId}.eval.json`, { source_url: "https://article.example/other" },
        "Worker payload identifies another source or URL"],
    ];
    for (const [name, patch, message] of invalid) {
      const payloads = workerPayloads();
      payloads.set(name, { ...payloads.get(name), ...patch });
      const worker = await zipFiles(encodePayloads(payloads));
      const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([
        withDigest(1, "planner-article-text-21-2", selection), withDigest(2, "items-0", worker),
      ]));
      await expect(restoreDigestInputs({
        inventory: admitted, archives: new Map([["selection", selection], ["items-0", worker]]),
        destination, maxExpandedBytes: 65536, maxFileBytes: 65536, maxMembers: 8,
      })).rejects.toThrow(message);
      await expect(access(destination)).rejects.toThrow();
    }
  });

  test("refuses another shard's item or disagreeing shared inputs", async () => {
    const selection = await zipSelection([selectedRow]);
    const payloads = workerPayloads();
    const first = await zipFiles(encodePayloads(payloads));
    const destination = join(import.meta.dir, `retained-shards-${process.pid}`);
    const changedInputs = { ...payloads.get("inputs.json"), quantisation: "Q8" };
    for (const [secondPayloads, message] of [
      [new Map([[`${itemId}.article.json`, payloads.get(`${itemId}.article.json`)!]]), "Unplanned worker file"],
      [new Map([["inputs.json", changedInputs]]), "Worker shared bytes disagree"],
    ] as const) {
      const second = await zipFiles(encodePayloads(secondPayloads));
      const admitted = admitRetainedInventory("21", run, inventory(jobs), inventory([
        withDigest(1, "planner-article-text-21-2", selection),
        withDigest(2, "items-0", first), withDigest(3, "items-1", second),
      ]));
      await expect(restoreDigestInputs({
        inventory: admitted, archives: new Map([["selection", selection], ["items-0", first], ["items-1", second]]),
        destination, maxExpandedBytes: 65536, maxFileBytes: 65536, maxMembers: 16,
      })).rejects.toThrow(message);
      await expect(access(destination)).rejects.toThrow();
    }
  });
});
