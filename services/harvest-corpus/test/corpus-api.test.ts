/** Does the real native route isolate scratch preparation and retain truthful terminal evidence? */
import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRootContext, CorpusFaultReasonSchema, deriveDigestItemId } from "@idhazh/common-contracts";
import { ARTICLE_VERSION } from "@idhazh/common-contracts/schemas/article";
import { createHash } from "node:crypto";
import { DATE, RUN_ID, selectedArticle, selection } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { CORPUS_VERSION, CorpusFault, CorpusSealSchema, CorpusSnapshotSchema, CorpusStartupSchema } from "../src/declare-corpus-contracts";
import { CorpusSettingsSchema } from "../src/load-corpus-settings";
import {
  CORPUS_HEALTH_PATH, CORPUS_SCHEMA_PATH, createCorpusApp, HARVEST_CORPUS_PATH, PREPARE_CORPUS_UPDATE_PATH,
} from "../src/create-corpus-app";
import type { CorpusDiagnostic } from "../src/create-corpus-event";
import { runCorpusOperation } from "../src/run-corpus-operation";
import { readCorpusSnapshot } from "../src/read-corpus-snapshot";
import { namedCorpusPart } from "../src/read-rolling-corpus";
import { ROLLING_CORPUS_VERSION } from "../src/declare-rolling-corpus";

const configured = CorpusSettingsSchema.parse(await Bun.file(new URL("../../../config/corpus-harvester/harvest-corpus.json", import.meta.url)).json());
const settings = { ...configured, rotation: { ...configured.rotation, min_substance_words: 1 } };
const empty = CorpusSnapshotSchema.parse({
  version: CORPUS_VERSION, rows: 0, parts: [], rotation_month: null, month_capacity_rows: null,
  month_refresh_percent: null, opening_rows_remaining: 0, evicted_keys_this_month: [],
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "corpus-api-"));
  await mkdir(join(root, "backend", "var", "baseline"), { recursive: true });
  await writeFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), JSON.stringify(empty));
  await mkdir(join(root, "config"));
  await writeFile(join(root, "config", "sources.json"), JSON.stringify({
    feeds: [{ id: "example", publisher_id: "publisher-a" }, { id: "another-feed", publisher_id: "publisher-a" }],
    retired: [{ id: "former-feed", publisher_id: "publisher-b" }],
    publishers: [{ id: "publisher-a" }, { id: "publisher-b" }],
  }));
  const startup = CorpusStartupSchema.parse({
    group: "corpus", nonce: crypto.randomUUID(), directory: "backend/var/evidence",
    server: {
      hostname: "127.0.0.1", port: 8792, idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
    },
    run: { run_id: "700", attempt: 1, started_at: new Date().toISOString(), context: createRootContext() },
    harvest: {
      run_id: "700", attempt: 1, git_sha: "a".repeat(40),
      digest_date: new Date().toISOString().slice(0, 10), trigger: "manual",
      input_root: null, snapshot_root: "backend/var/baseline", scratch_root: "backend/var/output",
    },
  });
  const events: CorpusDiagnostic[] = [];
  const app = createCorpusApp({ root, startup, settings, writeEvent: event => events.push(event) });
  return { root, startup, app, events };
}

async function post(app: ReturnType<typeof createCorpusApp>, body: unknown = {}, path = PREPARE_CORPUS_UPDATE_PATH) {
  return app.fetch(new Request(`http://localhost${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
}

function article(n: number, canonical = `https://example.org/article/${n}`) {
  return {
    version: "2026-12-05", item_id: `ai-${String(n).padStart(2, "0")}`,
    url_key: createHash("sha256").update(canonical).digest("hex"),
    source_url: canonical, canonical_url: canonical, source_id: "example", tier: 1, vertical: "ai",
    rank_score: 0, carried_by: 1, text: `Saved article body ${n}.\nSecond paragraph.`, word_count: 6,
    fetched_at: "2026-12-08T01:00:00Z",
    status: "ok", extractor_version: "extractor-1", sanitizer_version: "sanitizer-1",
  };
}

test("the update route keeps distinct clean legacy and context-cropped bodies", async () => {
  const { root, startup, app: original } = await setup();
  const downloads = join(root, "backend", "var", "downloads");
  await mkdir(downloads);
  const good = { ...article(2), truncated: true, truncated_at_tokens: 10 };
  const { vertical: _vertical, source_url: _offered, carried_by: _carried, ...unknownCarrier } = article(3);
  const other = {
    ...unknownCarrier,
    item_id: deriveDigestItemId(unknownCarrier.url_key),
    version: ARTICLE_VERSION,
    source_id: "former-feed",
    section_id: null,
    tags: ["chips"],
    source_word_count: 8,
    truncated: true,
    context_cropped: true,
  };
  await writeFile(join(downloads, "ai-01.article.json"), "{bad");
  for (const input of [
    good, other, article(4, good.canonical_url),
    { ...article(5), status: "fetch_failed", text: null, failure_detail: "Recorded fetch failure" },
    { ...article(6), status: "extract_failed", text: null, failure_detail: "Recorded extract failure" },
    { ...article(7), failure_code: "too_short" },
    { ...article(8), source_id: "another-feed", fetched_at: "2026-12-08T01:01:00Z" },
  ]) await writeFile(join(downloads, `${input.item_id}.article.json`), JSON.stringify(input));
  await writeFile(join(downloads, "inputs.json"), "{this plan must not be opened");
  await writeFile(join(downloads, "ai-02.summary.json"), "{must not be opened");
  await writeFile(join(downloads, "ai-02.eval.json"), "{must not be opened");
  const events: CorpusDiagnostic[] = [];
  const app = createCorpusApp({
    root, startup: { ...startup, harvest: { ...startup.harvest, input_root: "backend/var/downloads" } },
    settings, writeEvent: event => events.push(event),
  });
  try {
    const response = await post(app);
    expect(response.status).toBe(200);
    const seal = CorpusSealSchema.parse(await response.json());
    expect(seal.observation).toMatchObject({
      status: "prepared", rows_before: 0, rows_after: 3, new_rows: 3, evicted_rows: 0,
      observed_items: 8, eligible_articles: 3, invalid_items: 1, fetch_failed_items: 1,
      extract_failed_items: 1, quality_rejected_items: 1, truncated_candidates: 2, age_days_min: 0, age_days_max: 0,
    });
    const result = await readCorpusSnapshot(join(root, "backend", "var", "output", "corpus"), settings, new AbortController().signal);
    const rows = [...result.parts.values()].flat();
    expect(rows.map(row => row.text).sort()).toEqual([good.text, other.text, article(8).text].sort());
    expect(rows.find(row => row.url_key === good.url_key)?.truncated).toBe(true);
    expect(rows.find(row => row.url_key === other.url_key)?.truncated).toBe(true);
    expect(seal.update?.writes).toContain(namedCorpusPart(1));
    expect(events.at(-1)?.data).toEqual(seal.observation);
    expect(JSON.stringify(seal)).not.toContain("example.org");
    expect(JSON.stringify(events)).not.toContain("Saved article body");
    expect(JSON.parse(await readFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), "utf8"))).toEqual(empty);
  } finally { await app.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
});

test("unknown publishers stay eligible while the quality floor rejects an empty measurement", async () => {
  const { root, startup, app: original } = await setup();
  const downloads = join(root, "backend", "var", "downloads");
  await mkdir(downloads);
  for (const input of [{ ...article(1), source_id: "unknown-feed" }, { ...article(2), word_count: 0 }]) {
    await writeFile(join(downloads, `${input.item_id}.article.json`), JSON.stringify(input));
  }
  const app = createCorpusApp({
    root, startup: { ...startup, harvest: { ...startup.harvest, input_root: "backend/var/downloads" } },
    settings, writeEvent: () => undefined,
  });
  try {
    const response = await post(app);
    expect(response.status).toBe(200);
    const seal = CorpusSealSchema.parse(await response.json());
    expect(seal.observation).toMatchObject({
      status: "prepared", eligible_articles: 2, new_rows: 1, evicted_rows: 0, rotation_month: null,
      quality_rejected_items: 1,
    });
  } finally { await app.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
});

test("request limits inspection, and an over-budget update seals refusal without touching active data", async () => {
  for (const limited of [false, true]) {
    const { root, startup, app: original } = await setup();
    const downloads = join(root, "backend", "var", "downloads");
    await mkdir(downloads);
    const first = article(1);
    await writeFile(join(downloads, "ai-01.article.json"), JSON.stringify(first));
    await writeFile(join(downloads, "ai-02.article.json"), JSON.stringify(article(2)));
    const app = createCorpusApp({
      root, startup: { ...startup, harvest: { ...startup.harvest, input_root: "backend/var/downloads" } },
      settings: limited ? settings : { ...settings, max_snapshot_bytes: Buffer.byteLength(JSON.stringify(empty)) + 1 },
      writeEvent: () => undefined,
    });
    try {
      const response = await post(app, { max_items: 1 });
      const seal = CorpusSealSchema.parse(await response.json());
      if (limited) {
        expect(response.status).toBe(200);
        expect(seal.observation).toMatchObject({ status: "prepared", observed_items: 1, new_rows: 1, input_coverage: "partial" });
      } else {
        expect(response.status).toBe(422);
        expect(seal.observation).toMatchObject({ status: "failed", fault_reason: "snapshot_limit", rows_before: 0, rows_after: 0 });
        expect(seal.update).toBeNull();
        await expect(readFile(join(root, "backend", "var", "output", "corpus", namedCorpusPart(1)))).rejects.toThrow();
      }
      expect(JSON.parse(await readFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), "utf8"))).toEqual(empty);
    } finally { await app.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
  }
});

test("a group with unrecognized provenance refuses rather than reporting no eligible articles", async () => {
  const { root, startup, app: original } = await setup();
  await mkdir(join(root, "backend", "var", "downloads", "items-foreign"), { recursive: true });
  const app = createCorpusApp({
    root, startup: { ...startup, harvest: { ...startup.harvest, input_root: "backend/var/downloads" } },
    settings, writeEvent: () => undefined,
  });
  try {
    const response = await post(app);
    expect(response.status).toBe(422);
    const seal = CorpusSealSchema.parse(await response.json());
    expect(seal.observation).toMatchObject({ status: "failed", fault_reason: "invalid_input", observed_items: null });
  } finally { await app.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
});

test("individual byte excess skips a sibling, while aggregate byte excess refuses before any update", async () => {
    for (const aggregate of [false, true]) {
      const { root, startup, app: original } = await setup();
      const downloads = join(root, "backend", "var", "downloads");
      await mkdir(downloads);
      const good = JSON.stringify(article(2));
      const first = JSON.stringify({ ...article(1), ...(aggregate ? {} : { text: "x".repeat(2000) }) });
      await writeFile(join(downloads, "ai-01.article.json"), first);
      await writeFile(join(downloads, "ai-02.article.json"), good);
      const app = createCorpusApp({
        root, startup: { ...startup, harvest: { ...startup.harvest, input_root: "backend/var/downloads" } },
        settings: aggregate ? { ...settings, max_input_bytes: Buffer.byteLength(first) + Buffer.byteLength(good) - 1 }
          : { ...settings, max_article_bytes: Buffer.byteLength(good) + 1 },
        writeEvent: () => undefined,
      });
      try {
        const response = await post(app);
        const seal = CorpusSealSchema.parse(await response.json());
        if (aggregate) {
          expect(response.status).toBe(422);
          expect(seal.observation).toMatchObject({ status: "failed", fault_reason: "input_limit", rows_after: 0 });
          expect(seal.update).toBeNull();
        } else {
          expect(response.status).toBe(200);
          expect(seal.observation).toMatchObject({ status: "prepared", observed_items: 2, invalid_items: 1, eligible_articles: 1, new_rows: 1 });
        }
      } finally { await app.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
    }
});

test("both update paths share strict inputs and one work admission", async () => {
  const { root, app, events } = await setup();
  try {
    for (const path of [PREPARE_CORPUS_UPDATE_PATH, HARVEST_CORPUS_PATH]) {
      expect((await app.fetch(new Request(`http://localhost${path}`))).status).toBe(405);
      expect((await app.fetch(new Request(`http://localhost${path}/`))).status).toBe(404);
    }
    expect((await post(app, { input_root: "other" })).status).toBe(400);
    expect((await post(app, { selection: { max_per_publisher: 7 } }, HARVEST_CORPUS_PATH)).status).toBe(400);
    expect((await post(app, { max_items: 0 })).status).toBe(400);
    expect((await post(app, { max_items: 1.5 })).status).toBe(400);
    expect((await post(app, { force_add: true })).status).toBe(400);
    const response = await post(app);
    expect(response.status).toBe(200);
    expect(response.headers.get("traceparent")).toMatch(/^00-/);
    const seal = CorpusSealSchema.parse(await response.json());
    expect(seal.observation.status).toBe("no_input");
    expect(seal.observation.rows_before).toBe(0);
    expect(seal.update).toBeNull();
    expect(JSON.parse(await readFile(join(root, "backend", "var", "output", "seal.json"), "utf8"))).toEqual(seal);
    expect(events.at(-1)?.data).toEqual(seal.observation);
    expect((await post(app, {}, HARVEST_CORPUS_PATH)).status).toBe(409);
    expect(JSON.parse(await readFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), "utf8"))).toEqual(empty);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("health and generated schema perform no harvest and oversized bodies refuse before admission", async () => {
  const { root, app } = await setup();
  try {
    const health = await app.fetch(new Request(`http://localhost${CORPUS_HEALTH_PATH}`));
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ work_accepted: false });
    const schema = await app.fetch(new Request(`http://localhost${CORPUS_SCHEMA_PATH}`));
    expect(schema.status).toBe(200);
    expect(await schema.json()).toHaveProperty("result");
    const oversized = await app.fetch(new Request(`http://localhost${HARVEST_CORPUS_PATH}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ignored: "x".repeat(settings.max_request_bytes) }),
    }));
    expect(oversized.status).toBe(413);
    expect((await post(app)).status).toBe(200);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("an invalid baseline produces a typed sealed refusal with unknown counts, never an empty success", async () => {
  const { root, app } = await setup();
  try {
    await writeFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), "{bad");
    const response = await post(app);
    expect(response.status).toBe(422);
    const seal = CorpusSealSchema.parse(await response.json());
    expect(seal.observation).toMatchObject({ status: "failed", fault_reason: "invalid_snapshot", rows_before: null });
    expect(seal.update).toBeNull();
    expect(await readFile(join(root, "backend", "var", "baseline", "corpus.meta.json"), "utf8")).toBe("{bad");
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("scratch cannot overlap input or baseline, escape the checkout, or overwrite an earlier invocation", async () => {
  const { root, startup, app } = await setup();
  try {
    for (const scratch of ["corpus", "../outside", "backend/var/baseline", "backend/var"]) {
      await expect(runCorpusOperation({
        root, startup: { ...startup, harvest: { ...startup.harvest, scratch_root: scratch } },
        settings, signal: new AbortController().signal,
      })).rejects.toThrow();
    }
    expect((await post(app)).status).toBe(200);
    await expect(runCorpusOperation({ root, startup, settings, signal: new AbortController().signal })).rejects.toThrow();
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("the planner batch takes each length in turn and short stories fill their floor past higher scores", async () => {
  const body = (tag: string, words: number) => Array.from({ length: words }, (_, index) => `${tag}${index}`).join(" ");
  const story = (number: number, words: number, substance: number) => {
    const base = 0.1 + 0.2 + 0.2 + substance;
    return { ...selectedArticle(number), article_text: body(`story${number}`, words), ratings: {
      base_article_score: base, marginal_score: base, feed_authority_score: 0.1, recency_score: 0.2,
      adjustments: [
        { term: "article_pass_rate", value: 0.2 }, { term: "substance_quality_score", value: substance },
        { term: "domain_diversity_penalty", value: 0 }, { term: "feed_diversity_penalty", value: 0 },
        { term: "novelty_bonus", value: 0 },
      ],
    } };
  };
  // The planner's order puts three long stories with the higher scores ahead of two short ones.
  const stories = [story(1, 20, 1), story(2, 20, 1), story(3, 20, 1), story(4, 3, 0.1), story(5, 3, 0.1)];
  const text = (...numbers: number[]) => numbers.map(number => stories[number - 1]!.article_text);
  const cases: [[number, number] | undefined, string[]][] = [
    [[5, 10], text(1, 4, 5)],
    [undefined, text(1, 2, 3)],
  ];
  for (const [edges, expected] of cases) {
    const { root, startup, app } = await setup();
    try {
      const planner = CorpusStartupSchema.parse({
        ...startup, run: { ...startup.run, run_id: RUN_ID },
        harvest: { ...startup.harvest, run_id: RUN_ID, digest_date: DATE, git_sha: "a".repeat(40) },
        publication: { selection_path: "backend/var/selected-articles.json", dispatch_count: 1, lease: crypto.randomUUID() },
      });
      await writeFile(join(root, "backend", "var", "selected-articles.json"), JSON.stringify(selection(stories)));
      const baseline = join(root, startup.harvest.snapshot_root);
      await unlink(join(baseline, "corpus.meta.json"));
      await mkdir(join(baseline, "active"));
      const admitted = new Date().toISOString();
      await writeFile(join(baseline, namedCorpusPart(1)), ["a", "b", "c", "d"].map(tag => JSON.stringify({
        version: ROLLING_CORPUS_VERSION, url_key: null, captured_at: admitted, admitted_at: admitted,
        text: body(`held${tag}`, 20), truncated: false, publisher_id: null, substance_share: 0.9,
      })).join("\n") + "\n");
      const four = { ...settings, capacity_rows: 4, length_band_words: edges, length_band_floor_share: 1 / 3,
        rotation: { ...settings.rotation, residence_days: 1 } };
      const seal = await runCorpusOperation({
        root, startup: planner, settings: four, maxItems: 3, signal: new AbortController().signal,
      });
      expect(seal.observation).toMatchObject({ status: "prepared", observed_items: 3, new_rows: 3, evicted_rows: 3 });
      const stored = await readCorpusSnapshot(join(root, "backend", "var", "output", "corpus"), four,
        new AbortController().signal);
      const held = [...stored.parts.values()].flat().map(row => row.text);
      expect(held.filter(value => value.startsWith("story")).sort()).toEqual(expected.sort());
    } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
  }
});

test("every fault carries only its closed code, never a detail of the input", () => {
  for (const code of CorpusFaultReasonSchema.options) {
    const fault = new CorpusFault(code);
    expect([fault instanceof Error, fault.code, fault.message]).toEqual([true, code, "Corpus operation refused"]);
  }
});

test("interruption is terminal evidence rather than a prepared update", async () => {
  const { root, startup, app } = await setup();
  try {
    const cancellation = new AbortController();
    cancellation.abort();
    const seal = await runCorpusOperation({ root, startup, settings, signal: cancellation.signal });
    expect(seal.observation).toMatchObject({ status: "failed", fault_reason: "interrupted", rows_before: null });
    expect(seal.update).toBeNull();
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("reads a schema-valid edit to a legacy part without checking its original bytes", async () => {
  const { root, app } = await setup();
  try {
    const saved = article(1);
    const row = {
      version: CORPUS_VERSION, url_key: saved.url_key, captured_at: saved.fetched_at, text: saved.text, truncated: false,
    };
    const legacy = "a".repeat(64);
    const baseline = join(root, "backend", "var", "baseline");
    await mkdir(join(baseline, "active"));
    const snapshot = {
      version: CORPUS_VERSION, rows: 1,
      parts: [{ sha256: legacy, rows: 1, bytes: 1 }],
      rotation_month: "2026-12", month_capacity_rows: settings.capacity_rows,
      month_refresh_percent: 10, opening_rows_remaining: 1, evicted_keys_this_month: [],
    };
    await writeFile(join(baseline, "corpus.meta.json"), JSON.stringify(snapshot));
    await writeFile(join(baseline, "active", `${legacy}.jsonl`), `${JSON.stringify(row)}\r\n`);
    const response = await post(app);
    expect(response.status).toBe(200);
    expect(CorpusSealSchema.parse(await response.json()).observation).toMatchObject({
      status: "no_input", rows_before: 1, observed_items: null,
    });
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test("manual force admits URL-free JSONL once at capacity without retaining a supplied key", async () => {
  const { root, startup, app: original } = await setup();
  const data = { text: "A short manual article.", url_key: "b".repeat(64), substance_score: 42 };
  const import_file = "backend/var/import.jsonl";
  await writeFile(join(root, import_file), `${JSON.stringify(data)}\n{"text":false}\n`);
  const baseline = join(root, startup.harvest.snapshot_root);
  await unlink(join(baseline, "corpus.meta.json"));
  await mkdir(join(baseline, "active"));
  await writeFile(join(baseline, namedCorpusPart(1)), JSON.stringify({
    version: ROLLING_CORPUS_VERSION, url_key: null, text: "Earlier article already at capacity.", captured_at: null,
    admitted_at: "2026-12-04T00:00:00Z", truncated: null, publisher_id: null, substance_share: null,
  }));
  const run = (scratch: string, snapshot: string) => createCorpusApp({
    root, startup: CorpusStartupSchema.parse({
      ...startup, import_file, harvest: { ...startup.harvest, scratch_root: scratch, snapshot_root: snapshot },
    }),
    settings: { ...configured, capacity_rows: 1 },
  });
  const first = run("backend/var/first", startup.harvest.snapshot_root);
  const second = run("backend/var/second", "backend/var/first/corpus");
  try {
    const firstSeal = CorpusSealSchema.parse(await (await post(first, { force_add: true })).json());
    expect(firstSeal.observation).toMatchObject({
      status: "prepared", new_rows: 1, evicted_rows: 1, invalid_items: 1, rows_before: 1, rows_after: 1,
    });
    const stored = JSON.parse(await readFile(join(root, "backend/var/first/corpus", namedCorpusPart(1)), "utf8"));
    expect(stored).toMatchObject({ text: data.text, url_key: null, captured_at: null, substance_score: null });
    const replay = CorpusSealSchema.parse(await (await post(second, { force_add: true })).json());
    expect(replay.observation).toMatchObject({ status: "unchanged", new_rows: 0, rows_after: 1 });
    const named = join(root, "backend/var/first/corpus", namedCorpusPart(2));
    await writeFile(named, `${JSON.stringify({ ...stored, text: "Another valid article added by name." })}\n`);
    const reread = await readCorpusSnapshot(join(root, "backend/var/first/corpus"),
      { ...configured, capacity_rows: 2 }, new AbortController().signal);
    expect(reread.parts.get(namedCorpusPart(2))?.[0]?.text).toBe("Another valid article added by name.");
  } finally { await first.close(); await second.close(); await original.close(); await rm(root, { recursive: true, force: true }); }
});
