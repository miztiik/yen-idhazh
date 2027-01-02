/** Does staging preserve native bytes and prepare only independently named changes? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, WriterIdentitySchema } from "@idhazh/common-contracts";
import { PUBLISHED_ROW_SCHEMA_VERSION, PublishedRowSchema } from "@idhazh/common-contracts";
import { readLedgerParquet } from "@idhazh/ledger-file-writer";
import { readDayLedgerRows } from "@idhazh/digest-publication/day-ledger-rows";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { serializeDigestDay } from "../../../backend/digest-publication/src/serialize-digest-artifacts";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { assembleDigestDay } from "../../../backend/digest-publication/src/assemble-digest-day";
import { publishDigestDay } from "../../../backend/digest-publication/src/publish-digest-day";
import { AT, DATE, digestManifestInput, selectedArticle, selection, shard, workerPayloads } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { prepareDigestDelivery } from "../src/prepare-digest-delivery";
import { readDigestStagingRegistrations, stageDigestCandidate } from "../src/stage-digest-candidate";
import { readDigestRunInventory } from "../src/read-digest-run-inventory";
import { stageDigestObservations } from "../src/stage-digest-observations";
import { stageDigestConsole } from "../src/stage-digest-console";
import { stageDigestRunShards } from "../src/stage-digest-run-shards";
import { stagePublishedEvidence } from "../src/stage-published-evidence";
import { stageTopStoriesObservations } from "../src/stage-top-stories-observations";
import { TopStoriesPolicySchema } from "../../cluster-stories/src/declare-top-stories-client-contracts";
import { selectTopStories } from "../../top-stories/src/select-top-stories";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("stages the real candidate, preserving base projections and leaving duplicates untouched", async () => {
  const root = await mkdtemp(join(process.cwd(), "stage-digest-test-"));
  const repo = join(root, "repo");
  let snapshot: PublisherBaseSnapshot | undefined;
  try {
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    await mkdir(join(repo, "config"), { recursive: true });
    await mkdir(join(repo, "frontend", "public", "console"), { recursive: true });
    const project = fileURLToPath(new URL("../../../", import.meta.url));
    await writeFile(join(repo, "config", "ledgers.json"), await readFile(join(project, "config", "ledgers.json")));
    await writeFile(join(repo, "frontend", "public", "publication.json"), JSON.stringify(PublicationInventoryDefaults));
    await writeFile(join(repo, "frontend", "public", "console", "band.json"), "previous band");
    git(repo, "add", "config/ledgers.json", "frontend/public/publication.json", "frontend/public/console/band.json");
    git(repo, "commit", "-m", "base");
    const revision = git(repo, "rev-parse", "HEAD");
    const limits = { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 8_000_000 };
    const control = { deadline: performance.now() + 600_000 };
    const registryFile = join(repo, "config", "ledgers.json");
    const modifiedRegistry = JSON.parse(await readFile(registryFile, "utf8"));
    const fragmentRegistration = modifiedRegistry.families.find((entry: { name: string }) => entry.name === "digest-fragments");
    fragmentRegistration.ledgers[0].prefix = ["digest-fragments", "untrusted"];
    await writeFile(registryFile, JSON.stringify(modifiedRegistry));
    const registrations = await readDigestStagingRegistrations({ repository: repo, revision, control, limits });
    expect(registrations.fragmentsPrefix).toBe("digest-fragments");
    await expect(readDigestStagingRegistrations({ repository: repo, revision: "a".repeat(40), control, limits }))
      .rejects.toThrow("differs from the trusted revision");
    snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
      repository: repo, expectedCommit: revision, scratchParent: root, control, limits,
    });
    const article = selectedArticle(1);
    const admission = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
      selection: selection([article]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(article, { chart: true, evaluation: 0.8 }))],
    });
    const publisherWriter = WriterIdentitySchema.parse({
      run_id: `${DATE}-9`, attempt: 1, job: "assemble", shard: 0,
      pipeline_name: "digest", task_name: "assemble", producer: "tests.publisher", git_sha: "a".repeat(40),
    });
    const observations = await stageDigestObservations({
      snapshot, configRoot: join(project, "config"), digestRoot: "frontend/public/digest", windowDays: 1,
      admission: admission.workers,
      writer: publisherWriter,
      settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      healthRegistration: {
        name: "item-health", family: "item-health", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["item-health"],
      },
      evaluationRegistration: {
        name: "summary-quality-evals", family: "summary-quality-evals", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["summary-quality-evals"],
      },
      signal: new AbortController().signal,
    });
    const read = { stateRoot: join(snapshot.inputRoot, "state"), configRoot: join(project, "config"), date: DATE };
    const health = await readDayLedgerRows({ ...read, ledger: "item-health" });
    expect(health.rows[0]?.run_id).toBe(admission.workers.selection.run_id);
    const scores = await readDayLedgerRows({ ...read, ledger: "summary-quality-evals" });
    expect(scores.rows[0]?.hhem).toBe(0.8);
    const config = JSON.parse(await readFile(join(project, "config", "idhazh.json"), "utf8"));
    const modelId: string = config.classification_encoding.model_id;
    const settings = {
      completedAt: AT, sourceNames: {}, verticalNames: {},
      legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
      deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      retentionWindowMonths: -1,
    };
    const vector = Buffer.alloc(384, 17).toString("base64");
    const fragment = assembleDigestDay({
      ...settings, workers: admission.workers, acceptedFragments: [], publishedUrlKeys: new Set(),
      embeddings: { model_id: modelId, dimensions: 384, dtype: "int8", vectors: { [article.item_id]: vector } },
    }).fragment;
    if (fragment === null) throw new Error("Expected retained fragment");
    const manifestSettings = digestManifestInput();
    const operation = createRootContext();
    const signal = new AbortController().signal;
    const input = {
      admission,
      base: { day: null, fragments: [], manifest: null, publishedUrlKeys: new Set<string>(),
        monthDays: [], chartPaths: new Set<string>() },
      assembly: { ...settings, retainedFragment: fragment, leads: [],
        projectedStoryFields: { [article.item_id]: { same_story_as: null, also_covered_by: null, also_ran_earlier: [], newsrooms_previous_day: null, story_newsrooms: null } } },
      search: { root: project, run: { run_id: admission.workers.selection.run_id, attempt: 1, started_at: AT, context: operation },
        operation, encoder: { model_id: modelId } },
      manifest: { ...manifestSettings, inventory: await readDigestRunInventory({ snapshot, date: DATE }) },
      signal,
    };
    const candidate = await publishDigestDay(input);
    if (candidate.manifest === null) throw new Error("Expected candidate manifest");
    expect(candidate.manifest?.runs[0]).toMatchObject({
      site_bytes: Buffer.byteLength(candidate.assembly.dayJson!) + candidate.assembly.chartWrites[0]!.bytes.length,
      site_files: 2,
    });
    await expect(stageDigestCandidate({
      snapshot, candidate, registrations: { ...registrations } as typeof registrations, signal,
    })).rejects.toThrow("not read from trusted startup");
    const stagedCandidate = await stageDigestCandidate({ snapshot, candidate, registrations, signal });
    expect(stagedCandidate.baseCommit).toBe(revision);
    if (stagedCandidate.inventory === null) throw new Error("Expected staged inventory");
    const consolePath = "frontend/public/console/band.json";
    const ledgerPath = "state/additional-ledger/2026/12/18.json";
    const consoleFile = join(snapshot.outputRoot, ...consolePath.split("/"));
    const ledgerFile = join(snapshot.outputRoot, ...ledgerPath.split("/"));
    const consoleInput = {
      snapshot, candidate: stagedCandidate, registrations, date: DATE, generatedAt: AT,
      configRoot: join(project, "config"),
      settings: { windowDays: 1, successFloorPct: 70, quarantineAfter: 2, reliabilityFloor: 0.5,
        minimumDecisions: 30, declineRateFloor: 0, declineRateCeiling: 1 },
      requiredFeedDays: 1, sources: [],
      compaction: { compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null },
      signal,
    };
    await expect(stageDigestConsole({ ...consoleInput, date: "2026-02-30" })).rejects.toThrow("real UTC day");
    const console = await stageDigestConsole(consoleInput);
    expect(console.band.verdict.date).toBe(DATE);
    await mkdir(dirname(ledgerFile), { recursive: true });
    await writeFile(ledgerFile, "ledger");
    await expect(snapshot.prepare({
      writes: [{ kind: "add", path: ledgerPath, sourcePath: ledgerPath }],
      deletions: stagedCandidate.deletions, permissions: stagedCandidate.permissions,
    })).rejects.toThrow("Unauthorized add");
    const published = await stagePublishedEvidence({
      snapshot, assembly: candidate.assembly, workers: admission.workers, writer: publisherWriter,
      registration: {
        name: "published", family: "published", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["published"],
      },
      settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      signal,
    });
    const policy = TopStoriesPolicySchema.parse({});
    const candidateDay = candidate.assembly.day;
    if (candidateDay === null || !candidateDay.items[0]) throw new Error("Expected candidate item");
    const candidateItem = candidateDay.items[0];
    const selected = selectTopStories({
      date: DATE, now: AT, policy, story_clusters: [], desk_names: {}, watchlist: [],
      items: [{ item_id: candidateItem.item_id, section_id: candidateItem.section_id ?? candidateItem.vertical ?? null,
        title: candidateItem.title, summary_has_readable_text: true,
        source_id: candidateItem.source_id, source_name: candidateItem.source_name,
        published_at: AT, time_source: "feed", band: "high", truncated: true,
        rank_score: null, carried_by: null, same_story_as: null }],
    });
    const topStories = await stageTopStoriesObservations({
      snapshot, digestJson: serializeDigestDay(candidateDay), selection: selected, policy,
      writer: publisherWriter, settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      selectedRegistration: { name: "selected-top-stories", family: "top-stories", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["top-stories", "selected-top-stories"] },
      runRegistration: { name: "selection-runs", family: "top-stories", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["top-stories", "selection-runs"] },
      control, maxFileBytes: limits.maxFileBytes,
    });
    const runShards = await stageDigestRunShards({
      snapshot, manifest: candidate.manifest, writer: publisherWriter, signal,
      registration: {
        name: "run-shards", family: "run-shards", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["run-shards"],
      },
      settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
    });
    expect(runShards.writes).toHaveLength(1);
    const landedEvidencePath = "raw/item-health/2026/12/18/0190b1c2-3d4e-8f5a-9b6c-7d8e9f0a1b2c.parquet";
    const { batch, receipt } = await prepareDigestDelivery({
      snapshot, candidate: stagedCandidate, observations, runShards, published,
      story: { baseCommit: snapshot.baseCommit, writes: [], permissions: { add: [], replace: [], delete: [] } },
      topStories,
      console, sourceHealth: { rows: [], writes: [], permissions: { add: [], replace: [], delete: [] } },
      writer: publisherWriter, signal, landedEvidence: { [landedEvidencePath]: 123 },
    });
    const operations = new Map(batch.operations.map(entry => [entry.path, entry]));
    const prefix = "frontend/public/digest/2026/12/18";
    const chart = `${prefix}/${article.item_id}.json`;
    expect(operations.get(chart)?.kind).toBe("add");
    expect(operations.get("state/digest-fragments/2026/12/18/2026-12-18-17.json")?.kind).toBe("add");
    expect(operations.get(`${prefix}/digest.json`)).toMatchObject({ kind: "replace", baseline: null });
    expect(operations.get("frontend/public/publication.json")).toMatchObject({ kind: "replace", baseline: { mode: "100644" } });
    expect(operations.get(consolePath)).toMatchObject({
      kind: "replace", baseline: { oid: git(repo, "rev-parse", `HEAD:${consolePath}`) },
    });
    for (const observation of [...observations.writes, ...runShards.writes, ...published.writes, ...topStories.writes]) {
      expect(operations.get(observation.path)?.kind).toBe("add");
      expect(receipt.receipt.writes.some(write => write.path === observation.path)).toBe(true);
    }
    const publishedPath = published.writes[0]?.path;
    if (!publishedPath) throw new Error("Expected fresh published evidence");
    const publishedRows = await readLedgerParquet(
      join(snapshot.outputRoot, ...publishedPath.split("/")), "published",
      { schema: PublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION },
    );
    expect(publishedRows.rows.map(row => row.row.url_key)).toEqual([article.url_key]);
    expect(JSON.parse(await readFile(consoleFile, "utf8")).verdict.date).toBe(DATE);
    expect(await readFile(join(snapshot.outputRoot, "frontend", "public", "assist", "index", "2026-12.bin"))).toEqual(Buffer.alloc(384, 17));
    const inventory = JSON.parse(await readFile(join(snapshot.outputRoot, "frontend", "public", "publication.json"), "utf8"));
    expect(inventory.entries.find((entry: { path: string }) => entry.path === `digest/2026/12/18/${article.item_id}.json`)).toBeDefined();
    expect(inventory.entries.find((entry: { root: string; path: string }) =>
      entry.root === "state" && entry.path === landedEvidencePath)).toMatchObject({ bytes: 123, items: 0 });
    for (const observation of [...observations.writes, ...runShards.writes, ...published.writes, ...topStories.writes]) {
      expect(inventory.entries.find((entry: { root: string; path: string }) =>
        entry.root === "state" && entry.path === observation.path.slice("state/".length))).toBeDefined();
    }
    const unchanged = await publishDigestDay({ ...input, search: null,
      base: { ...input.base, day: candidate.assembly.day, fragments: [candidate.assembly.fragment],
        manifest: candidate.manifest, publishedUrlKeys: new Set([article.url_key]) } });
    const noChanges = await stageDigestCandidate({ snapshot, candidate: unchanged, registrations, signal });
    expect(noChanges.writes).toEqual([]);

    const staged = snapshot.outputRoot;
    const legacy = DigestDaySchema.parse({
      ...candidate.assembly.day, runs: candidate.assembly.day!.runs.map(run => ({ ...run, run_id: null })),
    });
    const priorManifest = {
      ...candidate.manifest!, runs: candidate.manifest!.runs.map(run => ({ ...run, run_id: `${DATE}-9` })),
    };
    const committed = [
      chart, "frontend/public/assist/index/2026-12.json", "frontend/public/assist/index/2026-12.bin",
      "frontend/public/publication.json", consolePath, ledgerPath,
    ];
    for (const path of committed) {
      const target = join(repo, ...path.split("/"));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await readFile(join(staged, ...path.split("/"))));
    }
    await writeFile(join(repo, ...`${prefix}/digest.json`.split("/")), serializeDigestDay(legacy));
    await writeFile(join(repo, ...`${prefix}/run.json`.split("/")), JSON.stringify(priorManifest));
    const orphan = `${prefix}/world-99.json`;
    await writeFile(join(repo, ...orphan.split("/")), "orphan");
    git(repo, "add", ...committed, `${prefix}/digest.json`, `${prefix}/run.json`, orphan);
    git(repo, "commit", "-m", "legacy edition");
    await snapshot.dispose();
    snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
      repository: repo, expectedCommit: git(repo, "rev-parse", "HEAD"), scratchParent: root,
      control: { deadline: performance.now() + 60_000 },
      limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 8_000_000 },
    });
    const fresh = { ...selectedArticle(2), editorial_rank: 1 };
    const nextAdmission = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
      selection: selection([fresh]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(fresh))],
    });
    const nextFragment = assembleDigestDay({
      ...settings, workers: nextAdmission.workers, acceptedFragments: [], publishedUrlKeys: new Set(),
      embeddings: { model_id: modelId, dimensions: 384, dtype: "int8", vectors: { [fresh.item_id]: vector } },
    }).fragment;
    if (nextFragment === null) throw new Error("Expected retained fragment");
    const next = await publishDigestDay({
      ...input, admission: nextAdmission,
      base: { ...input.base, day: legacy, manifest: priorManifest, chartPaths: new Set([`digest/2026/12/18/${article.item_id}.json`]) },
      assembly: { ...settings, retainedFragment: nextFragment },
      manifest: { ...manifestSettings, inventory: await readDigestRunInventory({ snapshot, date: DATE }),
        previousJson: JSON.stringify(priorManifest) },
    });
    expect(next.manifest?.runs.at(-1)).toMatchObject({
      site_bytes: Buffer.byteLength(serializeDigestDay(legacy))
        + Buffer.byteLength(JSON.stringify(priorManifest)) + candidate.assembly.chartWrites[0]!.bytes.length,
      site_files: 3,
    });
    const legacyStage = await stageDigestCandidate({ snapshot, candidate: next, registrations, signal });
    const legacyBatch = await snapshot.prepare(legacyStage);
    expect(legacyBatch.operations.some(entry => entry.path === `${prefix}/digest.json`)).toBe(false);
    expect(legacyBatch.operations.some(entry => entry.path === chart)).toBe(false);
    expect(legacyBatch.operations.find(entry => entry.path === `${prefix}/run.json`)).toMatchObject({
      kind: "replace", baseline: { mode: "100644", oid: git(repo, "rev-parse", `HEAD:${prefix}/run.json`) },
    });
    expect(await readFile(join(snapshot.outputRoot, ...`${prefix}/digest.json`.split("/")), "utf8"))
      .toBe(serializeDigestDay(legacy));
    expect(await readFile(join(snapshot.outputRoot, ...chart.split("/"))))
      .toEqual(await readFile(join(repo, ...chart.split("/"))));
    expect(await readFile(join(snapshot.outputRoot, ...orphan.split("/")), "utf8")).toBe("orphan");
    expect(legacyBatch.operations.some(entry => entry.path === orphan)).toBe(false);

    await snapshot.dispose();
    const pausedRegistry = JSON.parse(await readFile(join(project, "config", "ledgers.json"), "utf8"));
    pausedRegistry.families.find((entry: { name: string }) =>
      entry.name === "digest-fragments").lifecycle_status = "paused";
    await writeFile(registryFile, JSON.stringify(pausedRegistry));
    git(repo, "add", "config/ledgers.json");
    git(repo, "commit", "-m", "Pause digest fragments");
    const pausedRevision = git(repo, "rev-parse", "HEAD");
    const paused = await readDigestStagingRegistrations({ repository: repo, revision: pausedRevision, control, limits });
    snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
      repository: repo, expectedCommit: pausedRevision, scratchParent: root, control, limits,
    });
    await expect(stageDigestCandidate({ snapshot, candidate: next, registrations: paused, signal }))
      .rejects.toThrow("fragment ledger is inactive");
  } finally {
    await snapshot?.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);
