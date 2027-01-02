/** How does a compaction test plant the gardener ledger's indexes, wake the compaction over them and read an index back? */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CompactIndexSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { buildCompactIndex } from "../src/build-compact-index";
import { decideTaskFolders } from "../src/decide-task-folders";
import type { PeriodEntry } from "../src/declare-period-entries";
import type { TaskContext } from "../src/declare-task-context";
import { LEDGER_PERIODS, compactIndexPathsOf, compactPathOf, type LedgerPeriod } from "../src/name-ledger-folders";
import { readDoorLedger } from "../src/read-door-ledger";
import { COMPACTION_TASK } from "../src/run-compaction";
import { plantCommittedConfig } from "./build-committed-task-run";
import { buildDeclaration } from "./build-gardener-config";
import { buildTaskContext } from "./build-task-context";
import { makeCheckout } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

export const OWNS = ["state/raw/gardener", "state/compact/gardener"];
const FOLDERS = { name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] } as const;
export const INDEX_PATHS = compactIndexPathsOf(FOLDERS);

export const at = (root: string, path: string): string => join(root, ...path.split("/"));
export const indexPathOf = (period: LedgerPeriod): string => `state/compact/gardener/index/${period}.json`;

export const emptyPeriod = (covers: string): PeriodEntry => ({ covers, rows: 0, bytes: 0, state: "empty", lost_days: [], set_aside: 0 });
export const packedPeriod = (covers: string, bytes: number): PeriodEntry => ({ covers, rows: 1, bytes, state: "packed", lost_days: [], set_aside: 0 });

export async function makeCompactionCheckout(): Promise<string> {
  const root = await makeCheckout();
  await plantCommittedConfig(root);
  return root;
}

export async function writeCompactIndex(
  root: string, period: LedgerPeriod, entries: readonly PeriodEntry[], expiredThrough: string | null = null,
): Promise<void> {
  const path = at(root, indexPathOf(period));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, serializeCompactIndex(buildCompactIndex({ ledger: "gardener", period, entries, expiredThrough })));
}

export async function readIndex(root: string, period: LedgerPeriod): Promise<CompactIndex> {
  return CompactIndexSchema.parse(JSON.parse(await readFile(at(root, indexPathOf(period)), "utf8")));
}

/** The sizes on disk of the data files the gardener ledger's three indexes name, added up. */
export async function sizeNamedFiles(root: string): Promise<number> {
  let total = 0;
  for (const period of LEDGER_PERIODS) {
    for (const { covers } of (await readIndex(root, period)).entries) {
      total += (await stat(at(root, compactPathOf(FOLDERS, period, covers)))).size;
    }
  }
  return total;
}

/** One wake of one ledger's compaction, the gardener's unless a knob names another, with these knobs and context keys changed. */
export async function wakeCompaction(root: string, knobs: Record<string, unknown> = {}, changes: Partial<TaskContext> = {}) {
  const policy = TaskPolicySchema.parse(buildDeclaration("compaction", "active", { monthly_window: { unit: "forever" }, ...knobs }));
  if (policy.kind !== "compaction") throw new Error("the declaration is not a compaction");
  const indexes = compactIndexPathsOf((await readDoorLedger(root, policy.ledger)).folders);
  const owned_folders = decideTaskFolders(policy, root, null).walk;
  const context = await buildTaskContext(root, [...policy.owns], indexes, { policy, owned_folders, ...changes });
  const recorder = recordGardenerEvents();
  const pass = await COMPACTION_TASK.run(context, recorder.emit);
  return { pass, events: recorder.events(), listing: context.listing };
}
