/** Does the hand prune take exactly the named days out of a ledger the compaction packed, refuse what it may not touch, and say what it did? */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, cp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FeedHealthRowContract } from "@idhazh/common-contracts";
import {
  LEDGER_DECLARATIONS, parseCompactIndex, persistLedger, readStoredLedgerFile, serializeCompactIndex,
} from "@idhazh/ledger-file-writer";
import { packFixtureLedgers } from "../src/pack-fixture-ledgers";
import { readLedgerVocabulary, resolvePrunableLedger } from "../src/name-prunable-ledgers";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readLedgerCatalog } from "../src/read-ledger-catalog";
import { COMMITTED_CONFIG } from "./build-gardener-config";
import { makeFolder, removeCheckouts } from "./make-checkout";

setDefaultTimeout(120_000);

const ENTRY = fileURLToPath(new URL("../src/prune-ledger-days.ts", import.meta.url));
const GIT_SHA = "b".repeat(40);
const LIVE = ["--no-dry-run", "--run-id", "2026-05-02-9", "--commit", GIT_SHA];
const FEED_HEALTH = {
  name: "feed-health", family: "feed-health", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["feed-health"],
} as const;
const COMPACT = "state/compact/feed-health";
const YEAR = `${COMPACT}/yearly/2025/2025.parquet`;
const MONTH = `${COMPACT}/monthly/2026/01.parquet`;
const DAY = `${COMPACT}/daily/2026/03/01.parquet`;
const YEARLY_INDEX = `${COMPACT}/index/yearly.json`;
const REWRITTEN = [
  DAY, `${COMPACT}/daily/2026/03/02.parquet`, MONTH, YEAR,
  `${COMPACT}/index/daily.json`, `${COMPACT}/index/monthly.json`, YEARLY_INDEX,
];

const at = (root: string, path: string): string => join(root, ...path.split("/"));
const sha256 = (bytes: Uint8Array): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

async function fileRaw(root: string, day: string): Promise<string> {
  const result = await persistLedger({
    ledger: "feed-health", rowContract: FeedHealthRowContract, outputRoot: at(root, "state"), registryEntry: FEED_HEALTH,
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
    writerContext: {
      run_id: `${day}-1`, attempt: 1, job: "plan", pipeline_name: null, task_name: null, shard: 0, producer: "tests.prune",
      git_sha: GIT_SHA,
    },
    period: { tier: "raw", covers: day },
    rows: ["one", "two"].map(feed => FeedHealthRowContract.schema.parse({
      run_id: `${day}-1`, date: day, feed_id: feed, checked_at: `${day}T01:00:00Z`, outcome: "ok",
    })),
  });
  if (result.status !== "written") throw new Error(`no raw file for ${day}`);
  return `state/${result.files[0]!.path}`;
}

// December 2025 ends up in a year file, January in a month file, March in day files and 1 May still raw.
let packed = "";
let rawFile = "";

beforeAll(async () => {
  packed = await makeFolder();
  for (const day of ["2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-03-01", "2026-03-02"]) {
    await fileRaw(packed, day);
  }
  // Each pass packs one step further, as successive wakes do.
  for (const [today, run] of [["2026-01-04", 1], ["2026-05-02", 1], ["2026-05-02", 2], ["2026-05-02", 3]] as const) {
    await packFixtureLedgers({
      root: packed, ledgers: ["feed-health"], today, runId: `${today}-${run}`, gitSha: GIT_SHA, maxPeriods: 1000,
    });
  }
  rawFile = await fileRaw(packed, "2026-05-01");
});

afterAll(removeCheckouts);

async function copyOfPacked(): Promise<string> {
  const root = await makeFolder();
  await cp(packed, root, { recursive: true });
  return root;
}

async function prune(root: string, since: string, until: string, ...words: string[]) {
  const child = Bun.spawn([
    process.execPath, ENTRY, "--target", "feed-health", "--since", since, "--until", until,
    "--state-root", at(root, "state"), ...words,
  ], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, exitCode };
}

const stored = (root: string, path: string) => readStoredLedgerFile({
  root: at(root, "state"), path: path.slice("state/".length), registration: FEED_HEALTH,
  admission: LEDGER_DECLARATIONS["feed-health"].admission,
});

const rowsOf = async (root: string, path: string) => (await stored(root, path)).rows;

describe("the hand prune of a ledger's days", () => {
  test("lists on a dry run what a live run changes, and a live run takes only the named days", async () => {
    const root = await copyOfPacked();
    const yearRows = await rowsOf(root, YEAR);
    const index = await readFile(at(root, YEARLY_INDEX), "utf8");

    const dry = await prune(root, "2025-12-31", "2026-05-01");

    expect(dry).toMatchObject({ exitCode: 0, stderr: "" });
    expect(await readFile(at(root, YEARLY_INDEX), "utf8")).toBe(index);
    expect(existsSync(at(root, rawFile))).toBe(true);

    const live = await prune(root, "2025-12-31", "2026-05-01", ...LIVE);

    expect(live).toMatchObject({ exitCode: 0, stderr: "" });
    const lines = live.stdout.trimEnd().split("\n");
    expect(lines[0]).toStartWith("2025-12-31 to 2026-05-01: feed-health removed 1 files and rewrote 7, freeing ");
    expect(lines.slice(1)).toEqual([`  remove ${rawFile}`, ...REWRITTEN.map(path => `  rewrite ${path}`)]);
    expect(dry.stdout.trimEnd().split("\n").slice(1, -1)).toEqual(lines.slice(1));
    expect(existsSync(at(root, "state/raw/feed-health/2026/05"))).toBe(false);
    expect(await rowsOf(root, YEAR)).toEqual(yearRows.filter(({ identity }) => identity.covers === "2025-12-30"));
    expect(await rowsOf(root, MONTH)).toEqual([]);
    expect(await rowsOf(root, DAY)).toEqual([]);

    const rebuilt = await readFile(at(root, YEAR));
    expect((await stored(root, YEAR)).envelope.identity).toMatchObject({
      run_id: "2026-05-02-9", attempt: 1, job: "migrate", shard: 0, producer: "telemetry.prune", git_sha: GIT_SHA,
    });
    const before = parseCompactIndex(new TextEncoder().encode(index));
    expect(await readFile(at(root, YEARLY_INDEX), "utf8")).toBe(new TextDecoder().decode(serializeCompactIndex({
      ...before, entries: before.entries.map(entry => ({ ...entry, rows: 2, bytes: rebuilt.byteLength, file_sha256: sha256(rebuilt) })),
    })));
  });

  test("stops at its ceiling, names the day to resume from, and finishes from there", async () => {
    const root = await copyOfPacked();

    const first = await prune(root, "2025-12-31", "2026-05-01", "--max-deletes", "1", ...LIVE);

    expect(first.stdout).toContain("the ceiling stopped this pass at 2026-01-01 - there is more in the range, so run it again with --since 2026-01-01");
    expect(existsSync(at(root, rawFile))).toBe(true);

    const second = await prune(root, "2026-01-01", "2026-05-01", ...LIVE);

    expect(second.exitCode).toBe(0);
    expect(second.stdout).not.toContain("the ceiling");
    expect((await rowsOf(root, YEAR)).map(({ identity }) => identity.covers)).toEqual(["2025-12-30", "2025-12-30"]);
    expect(await rowsOf(root, MONTH)).toEqual([]);
    expect(existsSync(at(root, rawFile))).toBe(false);
  });

  test("reports what it did when a write fails part way, exits 1, and the same command finishes it", async () => {
    const root = await copyOfPacked();
    const folder = at(root, `${COMPACT}/daily/2026/03`);
    // Windows refuses to replace a read-only file, Linux refuses a new file in a read-only folder.
    await chmod(at(root, DAY), 0o444);
    await chmod(folder, 0o555);
    let stopped: Awaited<ReturnType<typeof prune>>;
    try {
      stopped = await prune(root, "2025-12-31", "2026-05-01", ...LIVE);
    } finally {
      await chmod(folder, 0o755);
      await chmod(at(root, DAY), 0o644);
    }

    expect(stopped.exitCode).toBe(1);
    const lines = stopped.stdout.trimEnd().split("\n");
    expect(lines[0]).toContain("removed 1 files and rewrote 0,");
    expect(lines[1]).toBe(`  remove ${rawFile}`);
    expect(lines[2]).toMatch(new RegExp(`^  the pass stopped at ${DAY}: (EPERM|EACCES) - run the same command again to finish it$`));

    const finished = await prune(root, "2025-12-31", "2026-05-01", ...LIVE);

    expect(finished.exitCode).toBe(0);
    expect(finished.stdout).toContain("removed 0 files and rewrote 7,");
    expect(await rowsOf(root, DAY)).toEqual([]);
  });

  test("changes nothing when the range holds no row, and refuses a line it cannot act on with exit 2", async () => {
    const root = await makeFolder();

    expect(await prune(root, "2026-01-01", "2026-01-31")).toEqual({
      exitCode: 0, stderr: "",
      stdout: "2026-01-01 to 2026-01-31: feed-health holds no row in that range, so nothing was removed or rewritten - "
        + "its compact indexes cover 0 days outside it\n",
    });
    const backwards = await prune(root, "2026-02-02", "2026-02-01");
    expect(backwards.exitCode).toBe(2);
    expect(backwards.stderr).toContain("--since 2026-02-02 is after --until 2026-02-01");
    const unnamed = await prune(root, "2026-02-01", "2026-02-01", "--no-dry-run");
    expect(unnamed.exitCode).toBe(2);
    expect(unnamed.stderr).toContain("pass --run-id YYYY-MM-DD-N and --commit");
    expect(existsSync(at(root, "state"))).toBe(false);
  });
});

describe("the words a prune takes", () => {
  test("are the registry folders, refused by name with the reason their compaction, planner or absence gives", async () => {
    const catalog = await readLedgerCatalog(COMMITTED_CONFIG);
    const { tasks } = await readGardenerDeclarations(COMMITTED_CONFIG);
    const words = readLedgerVocabulary(catalog, tasks);
    const uncompacted = readLedgerVocabulary(catalog, new Map([...tasks].filter(([name]) => name !== "compact-feed-health")));

    expect(resolvePrunableLedger("content-similarity-judge-threshold-history", words).ledger).toBe("threshold-history");
    const published = tasks.get("compact-published");
    expect(published?.kind).toBe("compaction");
    if (published?.kind !== "compaction") return;
    expect(() => resolvePrunableLedger("published", words)).toThrow(`published is refused: ${published.prune_refusal}. This prunes `);
    expect(() => resolvePrunableLedger("feed-ingest-plan-plan-runs", words)).toThrow("the planner owns its files");
    expect(() => resolvePrunableLedger("feed-health", uncompacted)).toThrow("no compaction under config/gardener/ declares it");
    expect(() => resolvePrunableLedger("state/compact/feed-health", words)).toThrow("A path is never a name here");
  });
});
