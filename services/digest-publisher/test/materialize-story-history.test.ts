/** Does story history preserve bounded, exact-base evidence for the real readers? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION, deriveUrlKey } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { materializeStoryHistory } from "../src/materialize-story-history";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { preparePublisherExecutionConfig } from "../src/prepare-publisher-execution-config";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads only configured history from the fetched commit, including raw evidence under compact coverage", async () => {
  const root = resolve(`story-history-test-${randomUUID()}`);
  const repo = join(root, "repo");
  const config = join(repo, "config");
  const snapshots: PublisherBaseSnapshot[] = [];
  const date = "2026-12-10";
  async function put(path: string, content: string) {
    const target = join(repo, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  async function sourceConfig(path: string) {
    return readFile(resolve(import.meta.dir, "../../../config", ...path.split("/")), "utf8");
  }
  try {
    await mkdir(repo, { recursive: true });
    await mkdir(join(repo, "backend", "var"), { recursive: true });
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    for (const path of [
      "cluster-stories/settings.json", "cluster-stories/presets/initial.json",
      "gardener/compact-story-clusters.json",
    ]) await put(`config/${path}`, await sourceConfig(path));
    const registry = JSON.parse(await sourceConfig("ledgers.json"));
    registry.families.find((family: { name: string }) => family.name === "story-clusters").onboarded = "2026-12-09";
    await put("config/ledgers.json", JSON.stringify(registry));
    await put("config/idhazh.json", await sourceConfig("idhazh.json"));
    const article = {
      item_id: "world-01", vertical: "world", source_url: "https://example.test/earlier",
      source_id: "example", source_name: "Example", title: "Earlier", summary: "Earlier story",
      published_at: "2026-12-09T10:00:00Z", time_source: "feed", band: "high",
      introduced_by_run: 1,
    };
    const earlierPath = "frontend/public/digest/2026/12/09/digest.json";
    await put(earlierPath, JSON.stringify({ date: "2026-12-09", items: [article] }));
    await put("frontend/public/digest/2026/12/07/digest.json", "outside window");
    await put("state/raw/published/2026/12/11/not-a-ledger-file", "outside the edition");
    const key = deriveUrlKey("https://example.test/already-published");
    const written = await persistLedger({
      ledger: "published",
      registryEntry: { name: "published", family: "published", lifecycle_status: "active",
        grain: "raw-and-compact", prefix: ["published"] },
      outputRoot: join(repo, "state"),
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
      rowContract: { schemaVersion: "2026-09-12T18:40", schema: z.strictObject({
        version: z.literal("2026-09-12T18:40"), url_key: z.string(),
        published_on: z.string(), item_id: z.string(),
      }) },
      period: { tier: "raw", covers: date },
      writerContext: { run_id: `${date}-1`, attempt: 1, job: "assemble", pipeline_name: null,
        task_name: null, shard: 0, producer: "stages.assemble", git_sha: "a".repeat(40) },
      rows: [{ version: "2026-09-12T18:40", url_key: key, published_on: date, item_id: "world-01" }],
    });
    expect(written.status).toBe("written");
    for (const period of ["yearly", "monthly", "daily"]) {
      await put(`state/compact/published/index/${period}.json`, JSON.stringify({
        version: COMPACT_INDEX_VERSION, ledger: "published", period, entries: [],
        coverage: period === "daily" ? [{ covers: date, state: "empty" }] : [],
      }));
    }
    git(repo, "add", "config", "frontend", "state");
    git(repo, "commit", "-m", "history base");
    git(repo, "push", "origin", "main");
    const commit = git(repo, "rev-parse", "HEAD");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: join(repo, "backend", "var"),
        control: { deadline: performance.now() + 180_000 },
        limits: { maxFiles: 50, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const executionConfig = (snapshot: PublisherBaseSnapshot) => preparePublisherExecutionConfig({
      snapshot, revision: commit, control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 50, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000 },
    });
    const base = await create();
    await base.materializeNamed([earlierPath]);
    await put(earlierPath, "uncommitted corruption");
    const held = await materializeStoryHistory({
      snapshot: base, config: await executionConfig(base),
      date, now: `${date}T12:00:00Z`, preparedCutoff: null, publish: true,
    });
    expect(held.baseCommit).toBe(commit);
    expect(held.selectedPaths).toContain(earlierPath);
    expect(held.selectedPaths).not.toContain("frontend/public/digest/2026/12/07/digest.json");
    expect(held.selectedPaths.some(path => path.startsWith("state/raw/published/2026/12/10/"))).toBe(true);
    const baseRoot = join(repo, ...held.baseDir.split("/"));
    const assemblyPath = resolve(import.meta.dir, "../../cluster-stories/src/assemble-story-day.ts");
    const settlementPath = resolve(import.meta.dir, "../../cluster-stories/src/settle-story-clusters-candidate.ts");
    const { readEarlierDigestDays } = await import(assemblyPath);
    const { readPublishedUrlKeys, readAcceptedStoryClustersRow } = await import(settlementPath);
    const days = await readEarlierDigestDays(join(baseRoot, "frontend", "public", "digest"),
      date, `${date}T12:00:00Z`, held.windowHours);
    expect(days[0].items[0].title).toBe("Earlier");
    expect(await readPublishedUrlKeys(join(baseRoot, "state"), date, held.publishedWindowDays, config)).toEqual(new Set([key]));
    expect(await readAcceptedStoryClustersRow(join(baseRoot, "state"), date, config)).toBeNull();

    const unindexed = "state/compact/story-clusters/daily/2026/12/09.json";
    await put(unindexed, "{}");
    git(repo, "add", unindexed);
    git(repo, "commit", "-m", "unindexed compact evidence");
    git(repo, "push", "origin", "main");
    const later = await create();
    const laterConfig = await preparePublisherExecutionConfig({
      snapshot: later, revision: git(repo, "rev-parse", "HEAD"), control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 50, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000 },
    });
    const laterHeld = await materializeStoryHistory({
      snapshot: later, config: laterConfig, date, now: `${date}T12:00:00Z`, preparedCutoff: null, publish: true,
    });
    expect(laterHeld.baseCommit).not.toBe(commit);
    expect(laterHeld.selectedPaths).toContain(unindexed);
    await expect(readAcceptedStoryClustersRow(
      join(repo, ...laterHeld.baseDir.split("/"), "state"), date, config,
    )).rejects.toThrow("compact file has no index entry");

    const historical = await create();
    const historicalConfig = await preparePublisherExecutionConfig({
      snapshot: historical, revision: git(repo, "rev-parse", "HEAD"), control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 50, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000 },
    });
    const old = await materializeStoryHistory({
      snapshot: historical, config: historicalConfig, date, now: "2026-12-11T12:00:00Z", preparedCutoff: null, publish: true,
    });
    expect(old.selectedPaths).toContain(earlierPath);
    expect(old.selectedPaths.some(path => path.startsWith("state/compact/story-clusters/"))).toBe(false);
    expect(old.selectedPaths.some(path => path.startsWith("state/raw/published/"))).toBe(true);
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
