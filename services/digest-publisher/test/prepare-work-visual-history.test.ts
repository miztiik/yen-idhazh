/** Does Work receive only complete prior-day health from its verified checkout? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { prepareWorkVisualHistory } from "../src/prepare-work-visual-history";

const source = resolve(import.meta.dir, "../../..");
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("freezes a named uncompacted day from HEAD and rejects corrupt or foreign evidence", async () => {
  const root = await mkdtemp(join(process.cwd(), "work-visual-history-"));
  const repo = join(root, "repo");
  const snapshots: PublisherBaseSnapshot[] = [];
  try {
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "user.email", "test@example.com");
    await mkdir(join(repo, "config"));
    await copyFile(join(source, "config", "ledgers.json"), join(repo, "config", "ledgers.json"));
    await mkdir(join(repo, ".scratch"));
    const date = "2026-08-21";
    const fixture = JSON.parse(await readFile(join(source, "tests", "fixtures", "contracts", "item-health-row", "published.json"), "utf8"));
    const row = ItemHealthRowSchema.parse({ ...fixture, date, run_id: `${date}-1` });
    const writer = WriterIdentitySchema.parse({
      run_id: row.run_id, attempt: 1, job: "work", shard: 0, producer: "test", git_sha: "a".repeat(40),
    });
    const recorded = await persistLedger({
      ledger: "item-health",
      rowContract: { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
      outputRoot: join(repo, "state"),
      writerContext: writer,
      registryEntry: {
        name: "item-health", family: "item-health", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["item-health"],
      },
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
      period: { tier: "raw", covers: date }, rows: [row],
    });
    if (recorded.status !== "written" || !recorded.files[0]) throw new Error("Fixture was not recorded");
    const rawPath = join(repo, "state", ...recorded.files[0].path.split("/"));
    git(repo, "add", "config", "state");
    git(repo, "commit", "-m", "history");
    const head = git(repo, "rev-parse", "HEAD");
    const create = async (expectedCommit: string, limits = {
      maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 4_000_000,
    }) => {
      const snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
        repository: repo, expectedCommit, scratchParent: join(repo, ".scratch"),
        control: { deadline: performance.now() + 60_000 }, limits,
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    await expect(create("b".repeat(head.length))).rejects.toThrow("differs from the trusted revision");
    await writeFile(rawPath, "uncommitted corruption");
    const snapshot = await create(head);
    const history = await prepareWorkVisualHistory({ snapshot, date: "2026-08-22", lookbackDays: 2 });
    expect(history.baseCommit).toBe(head);
    expect(history.visualHistoryPath).not.toContain("\\");
    expect(history.rows).toEqual([row]);
    expect(JSON.parse(await readFile(join(repo, ...history.visualHistoryPath.split("/")), "utf8"))).toEqual([row]);
    const empty = await create(head);
    const emptyHistory = await prepareWorkVisualHistory({ snapshot: empty, date: "2026-08-20", lookbackDays: 1 });
    expect(emptyHistory.rows).toEqual([]);
    expect(JSON.parse(await readFile(join(repo, ...emptyHistory.visualHistoryPath.split("/")), "utf8"))).toEqual([]);

    git(repo, "add", "state");
    git(repo, "commit", "-m", "corrupt raw");
    const corrupt = await create(git(repo, "rev-parse", "HEAD"));
    await expect(prepareWorkVisualHistory({
      snapshot: corrupt, date: "2026-08-22", lookbackDays: 1,
    })).rejects.toThrow("incomplete");
    const limited = await create(git(repo, "rev-parse", "HEAD"), {
      maxFiles: 3, maxFileBytes: 2_000_000, maxTotalBytes: 4_000_000,
    });
    await expect(prepareWorkVisualHistory({
      snapshot: limited, date: "2026-08-22", lookbackDays: 1,
    })).rejects.toThrow("exceed limits");

    const blob = git(repo, "hash-object", "-w", "config/ledgers.json");
    git(repo, "update-index", "--add", "--cacheinfo", `120000,${blob},state/raw/item-health/2026/08/21/link.json`);
    git(repo, "commit", "-m", "unsafe raw member");
    const unsafe = await create(git(repo, "rev-parse", "HEAD"));
    await expect(prepareWorkVisualHistory({
      snapshot: unsafe, date: "2026-08-22", lookbackDays: 1,
    })).rejects.toThrow("nonregular");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
