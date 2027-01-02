/** Does console materialization preserve bounded evidence from the fetched base? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION } from "@idhazh/common-contracts";
import { readDayMetricsLedger } from "@idhazh/digest-publication/day-metrics-ledger";
import { readConsoleBandFeedHistory } from "../../../backend/digest-publication/src/console-band-read-feed-history";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { materializeConsoleInputs } from "../src/materialize-console-inputs";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("keeps corrupt and lost evidence and refuses an undiscovered legacy feed tree", async () => {
  const root = resolve(`console-base-test-${randomUUID()}`);
  const repo = join(root, "repo");
  const configRoot = join(root, "config");
  const snapshots: PublisherBaseSnapshot[] = [];
  const date = "2026-03-29";
  const manifest = { date, runs: [{
    run_id: `${date}-1`, n: 1, started_at: `${date}T12:00:00Z`, completed_at: `${date}T12:00:00Z`,
    status: "completed", commit_sha: "a".repeat(40), runner: "runner", items_planned: 0,
    items_succeeded: 0, items_failed: 0, site_bytes: 100, site_files: 1,
  }] };
  async function put(path: string, value: string) {
    const target = join(repo, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value);
  }
  try {
    await mkdir(root);
    const registry = JSON.parse(await readFile(resolve(import.meta.dir, "../../../config/ledgers.json"), "utf8"));
    registry.families.find((family: { name: string }) => family.name === "day-metrics").ledgers[0].prefix = ["day-metrics", "records"];
    await mkdir(configRoot);
    await writeFile(join(configRoot, "ledgers.json"), JSON.stringify(registry));
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    const raw = "state/raw/summary-quality-evals/2026/03/29/broken.txt";
    await put(raw, "not a ledger file");
    const healthIndex = "state/compact/item-health/index/daily.json";
    await put(healthIndex, JSON.stringify({
      version: COMPACT_INDEX_VERSION, ledger: "item-health", period: "daily", entries: [],
      coverage: [{ covers: date, state: "lost" }],
    }));
    await put("state/compact/feed-health/index/monthly.json", "invalid index");
    await put("state/compact/feed-health/index/daily.json", JSON.stringify({
      version: COMPACT_INDEX_VERSION, ledger: "feed-health", period: "daily",
      entries: [{ covers: "2026-03-31", rows: 1, bytes: 42 }], coverage: [],
    }));
    await put("state/compact/task-performance/index/daily.json", JSON.stringify({
      version: COMPACT_INDEX_VERSION, ledger: "task-performance", period: "daily",
      entries: [
        { covers: "2026-03-30", rows: 1, bytes: 42 },
        { covers: "2026-03-31", rows: 1, bytes: 42 },
      ], coverage: [],
    }));
    const compact = "state/compact/task-performance/daily/2026/03/30.parquet";
    const legacy = "state/compact/task-performance/daily/2026/03/31.json";
    await put(compact, "broken parquet");
    await put("state/compact/task-performance/daily/2026/03/30.json", "not selected");
    await put(legacy, "legacy compact file");
    await put("digest/2026/03/30/run.json", JSON.stringify({
      date: "2026-03-30", runs: [{ ...manifest.runs[0], run_id: "2026-03-30-1",
        started_at: "2026-03-30T12:00:00Z", completed_at: "2026-03-30T12:00:00Z" }],
    }));
    await put("digest/2026/03/31/run.json", JSON.stringify({
      date: "2026-03-31", runs: [{ ...manifest.runs[0], run_id: "2026-03-31-1",
        started_at: "2026-03-31T12:00:00Z", completed_at: "2026-03-31T12:00:00Z" }],
    }));
    await put("digest/2026/03/29/run.json", JSON.stringify(manifest));
    const anchorDay = "digest/2026/03/31/digest.json";
    await put(anchorDay, "{}");
    const census = "state/raw/item-health/2026/03/20/census.parquet";
    const history = "state/raw/feed-ingest-plan/feed-health-state/2026/03/25/history.parquet";
    const refused = "state/raw/feed-ingest-plan/rejected-articles/2026/03/20/refused.parquet";
    await put(census, "census rows");
    await put(history, "planner history");
    await put(refused, "refused addresses");
    git(repo, "add", "state", "digest");
    const oid = git(repo, "hash-object", "-w", "--stdin");
    git(repo, "update-index", "--add", "--cacheinfo", `120000,${oid},state/raw/host-fingerprint/2026/03/31/link.json`);
    git(repo, "commit", "-m", "base");
    git(repo, "push", "origin", "main");
    const baseCommit = git(repo, "rev-parse", "HEAD");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: root, control: { deadline: performance.now() + 180_000 },
        limits: { maxFiles: 500, maxFileBytes: 100_000, maxTotalBytes: 1_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const base = await create();
    const result = await materializeConsoleInputs({
      snapshot: base, digestRoot: "digest", configRoot, today: date, windowDays: 1, candidateManifest: manifest,
    });
    expect(result.baseCommit).toBe(baseCommit);
    expect(result.anchor).toBe("2026-03-31");
    expect(result.selectedPaths).toContain(raw);
    expect(result.selectedPaths).toContain(healthIndex);
    expect(result.selectedPaths).toContain("digest/2026/03/29/run.json");
    expect(result.selectedPaths).toContain(anchorDay);
    expect(result.selectedPaths).toContain(compact);
    expect(result.selectedPaths).toContain(legacy);
    expect(result.selectedPaths).not.toContain("state/compact/task-performance/daily/2026/03/30.json");
    expect(await readFile(join(base.inputRoot, ...legacy.split("/")), "utf8")).toBe("legacy compact file");
    expect(await readFile(join(base.inputRoot, ...raw.split("/")), "utf8")).toBe("not a ledger file");
    expect(result.warnings).toContainEqual({
      ledger: "host-fingerprint", kind: "raw", date: "2026-03-31", path: "raw/host-fingerprint/2026/03/31",
    });
    const stateRoot = join(base.inputRoot, "state");
    const scores = await readDayMetricsLedger({ stateRoot, configRoot, date, ledger: "summary-quality-evals" });
    expect(scores.warnings.some(warning => warning.kind === "raw")).toBe(true);
    const health = await readDayMetricsLedger({ stateRoot, configRoot, date, ledger: "item-health" });
    expect(health.warnings).toContainEqual({
      ledger: "item-health", date, kind: "index-missing", path: "compact/item-health/index/yearly.json",
    });
    expect(health.warnings.some(warning => warning.kind === "lost")).toBe(true);
    const feed = await readConsoleBandFeedHistory({ stateRoot, configRoot, windowDays: 1, requiredDays: 1 });
    expect(feed.warnings).toContainEqual({ kind: "index", path: "compact/feed-health/index/monthly.json" });
    expect(feed.warnings).toContainEqual({ kind: "index-missing", path: "compact/feed-health/index/yearly.json" });
    expect(feed.warnings.some(warning => warning.kind === "compact")).toBe(true);

    const overlaid = await create();
    const sealed = "state/raw/summary-quality-evals/2026/03/29/work-shard.parquet";
    const unread = "state/raw/task-performance/2026/03/29/work-shard.parquet";
    const withOverlay = await materializeConsoleInputs({
      snapshot: overlaid, digestRoot: "digest", configRoot, today: date, windowDays: 1, candidateManifest: manifest,
      workFiles: [
        { path: sealed, bytes: Buffer.from("sealed evidence") },
        { path: raw, bytes: Buffer.from("other bytes for a path the base holds") },
        { path: unread, bytes: Buffer.from("a directory the band does not read") },
      ],
    });
    expect(withOverlay.overlayPaths).toEqual([sealed]);
    expect(withOverlay.selectedPaths).toEqual(result.selectedPaths);
    expect(await readFile(join(overlaid.inputRoot, ...sealed.split("/")), "utf8")).toBe("sealed evidence");
    expect(await readFile(join(overlaid.inputRoot, ...raw.split("/")), "utf8")).toBe("not a ledger file");
    await expect(readFile(join(overlaid.inputRoot, ...unread.split("/")))).rejects.toThrow();

    const newDay = await create();
    const pending = await materializeConsoleInputs({
      snapshot: newDay, digestRoot: "digest", configRoot, today: "2026-04-02",
      windowDays: 1, candidateDayPending: true,
      sourceHealthDays: { census: ["2026-03-20"], planner: ["2026-03-25"] },
    });
    expect(pending.anchor).toBe("2026-04-02");
    expect(pending.selectedPaths).toEqual(expect.arrayContaining([census, history, refused]));
    expect(result.selectedPaths).not.toContain(history);

    const widened = await create();
    const window = await materializeConsoleInputs({
      snapshot: widened, digestRoot: "digest", configRoot, today: date, windowDays: 3, candidateManifest: manifest,
    });
    expect(window.selectedPaths).toContain("digest/2026/03/30/run.json");

    await put("state/raw/feed-health/2026/03/31/observation.json", "{}");
    git(repo, "add", "state/raw/feed-health");
    git(repo, "commit", "-m", "legacy feed");
    git(repo, "push", "origin", "main");
    const later = await create();
    await expect(materializeConsoleInputs({
      snapshot: later, digestRoot: "digest", configRoot, today: date, windowDays: 1, candidateManifest: manifest,
    })).rejects.toThrow("Legacy raw feed-health exists");
    expect(base.baseCommit).toBe(baseCommit);
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
