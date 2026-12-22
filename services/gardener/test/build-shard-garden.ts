/** Which garden does a shard test run over: a checkout holding the committed registry and app config, files planted, a pinned run identity and clocks? */
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CollectionPruneRowSchema, createRootContext } from "@idhazh/common-contracts";
import type { CollectionPruneRow, GardenerCloudEvent } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS, readStoredLedgerFile } from "@idhazh/ledger-file-writer";
import type { StoredLedgerRow } from "@idhazh/ledger-file-writer";
import { declareGardenerRecord } from "../src/declare-gardener-record";
import type { ShardClock, ShardIdentity, ShardRun } from "../src/declare-shard-run";
import type { GardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { runShardTasks } from "../src/run-shard-tasks";
import type { RunShardTasksInput } from "../src/run-shard-tasks";
import { buildGarden } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { FIXTURE_TASKS } from "./build-fixture-tasks";
import { makeFolder, plantFiles } from "./make-checkout";

/** The committed config of this repository, which a shard's checkout holds a copy of. */
export const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));

export const WAKE_DAY = "2026-09-27";
/** 00:40 UTC on the wake's day, the instant every row of a pinned run says its work ended at. */
export const WAKE_MS = Date.parse(`${WAKE_DAY}T00:40:00Z`);
export const WAKE_ENDED_AT = "2026-09-27T00:40:00Z";
export const IDENTITY: ShardIdentity = { run_id: "2026-09-27-18012345678", attempt: 1, shard: 0, revision: "d".repeat(40), today: WAKE_DAY };

/** A clock whose wall time stands still and whose forward-moving reading ticks 7 ms at every look, so a task lasts 7 ms. */
export function pinClock(): ShardClock {
  let ticks = 0;
  return { now: () => WAKE_MS, elapsed: () => { ticks += 7; return ticks; } };
}

/** A day file of a folder, the way the fixture tasks name one: `<folder>/YYYY/MM/DD/YYYY-MM-DD.txt`. */
export const dayFile = (folder: string, day: string): string => `${folder}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}/${day}.txt`;

/** A fresh checkout holding the committed ledger registry and app config under `config/`, and these files. */
export async function plantGarden(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = await makeFolder("gardener-shard-");
  await mkdir(join(root, "config"), { recursive: true });
  for (const name of ["ledgers.json", "idhazh.json"]) await copyFile(join(COMMITTED_CONFIG, name), join(root, "config", name));
  await plantFiles(root, files);
  return root;
}

/** Pause the family the Gardener's own ledger belongs to, in the checkout's registry. */
export async function pauseGardenerFamily(root: string): Promise<void> {
  const file = join(root, "config", "ledgers.json");
  const registry = JSON.parse(await readFile(file, "utf8")) as { families: { lifecycle_status: string; ledgers: { name: string }[] }[] };
  for (const family of registry.families) {
    if (family.ledgers.some(ledger => ledger.name === "gardener")) family.lifecycle_status = "paused";
  }
  await writeFile(file, JSON.stringify(registry));
}

/** In-memory declarations of the named tasks, each as `buildDeclaration` built it with these keys changed. */
export function declare(tasks: Record<string, Declaration>): GardenerDeclarations {
  return buildGarden(5, tasks);
}

export type ShardOutcome = Readonly<{ run: ShardRun; lines: readonly string[]; events: readonly GardenerCloudEvent[] }>;

type Overrides = Partial<Omit<RunShardTasksInput, "names" | "repoRoot" | "declarations">>;

/**
 * Run `names` as a shard of this garden over `root`, with the pinned identity and clocks, the fixture tasks
 * unless others are handed in, and every line of every event kept and read back the way a reader of the stream
 * would read it.
 */
export async function runGarden(
  root: string, declarations: GardenerDeclarations, names: readonly string[], overrides: Overrides = {},
): Promise<ShardOutcome> {
  const lines: string[] = [];
  const run = await runShardTasks({
    names, repoRoot: root, declarations, identity: IDENTITY, events: { context: createRootContext(), write: line => lines.push(line) },
    committed: null, periodRange: null, clock: pinClock(), tables: FIXTURE_TASKS, ...overrides,
  });
  const events = lines.map(line => {
    const read = readGardenerEventLine(line);
    if (read.kind !== "event") throw new Error("a line the shard wrote is not an event the reader reads");
    return read.event;
  });
  return { run, lines, events };
}

/** The rows and file identity of the record at this repository path, read back through the ledger reader the Gardener's own record is read with. */
export async function readShardRecord(root: string, record: string): Promise<readonly StoredLedgerRow<CollectionPruneRow>[]> {
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(join(root, "config", "ledgers.json"), "utf8")));
  const file = await readStoredLedgerFile({
    root: join(root, "state"), path: record.slice("state/".length), registration: declareGardenerRecord(catalog).registration,
    admission: LEDGER_DECLARATIONS.gardener.admission,
  });
  return file.rows.map(held => ({ ...held, row: CollectionPruneRowSchema.parse(held.row) }));
}

/** The rows of a record by the task they name. */
export async function rowsByTask(root: string, record: string): Promise<Record<string, CollectionPruneRow>> {
  return Object.fromEntries((await readShardRecord(root, record)).map(held => [held.row.task, held.row]));
}
