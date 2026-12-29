/** How does a planner compaction test plant one ledger's raw rows and indexes, wake its compaction and read an index back? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CompactIndexSchema } from "@idhazh/common-contracts";
import type { CompactIndex, PlannerLedgerName } from "@idhazh/common-contracts";
import { persistLedger, serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { writeOlderFeedHealth } from "../../../packages/ledger-file-writer/test/write-older-feed-health";
import { buildCompactIndex } from "../src/build-compact-index";
import type { PeriodEntry } from "../src/declare-period-entries";
import type { TaskContext } from "../src/declare-task-context";
import { LEDGER_PERIODS, compactIndexPathOf, compactPathOf, type LedgerPeriod } from "../src/name-ledger-folders";
import { readDoorLedger } from "../src/read-door-ledger";
import { at, wakeCompaction } from "./wake-compaction";

export const plannerOwns = (ledger: PlannerLedgerName): string[] =>
  [`state/raw/feed-ingest-plan/${ledger}`, `state/compact/feed-ingest-plan/${ledger}`];

export const plannerPathOf = async (root: string, ledger: PlannerLedgerName, period: LedgerPeriod, covers: string): Promise<string> =>
  compactPathOf((await readDoorLedger(root, ledger)).folders, period, covers);

/** File one recorded planner row of `day` as its own writer does, `run` telling the day's files apart. Returns its repository path. */
export async function plantPlannerRow(root: string, ledger: PlannerLedgerName, day: string, run = 1): Promise<string> {
  const { door } = await readDoorLedger(root, ledger);
  const recording = plannerRecordings(day, 1, run).find(each => each.name === ledger)!;
  const result = await persistLedger({
    ledger, registryEntry: door.registryEntry, outputRoot: join(root, "state"), rowContract: recording.contract,
    rows: [recording.row], ledgerSettings: door.ledgerSettings, period: { tier: "raw", covers: day },
  });
  const [file] = result.files;
  if (result.status !== "written" || file === undefined) throw new Error("the planner row was not written");
  return `state/${file.path}`;
}

/** File a feed health row of `day` in the older row version. Returns its repository path. */
export async function plantOlderFeedHealth(root: string, day: string): Promise<string> {
  const { door } = await readDoorLedger(root, "feed-health-state");
  return writeOlderFeedHealth(root, day, "older-feed", door.registryEntry.prefix, door.ledgerSettings.compression_raw);
}

/** All three indexes of the ledger, each empty unless its entries are given. */
export async function writePlannerIndexes(
  root: string, ledger: PlannerLedgerName, entries: Partial<Record<LedgerPeriod, readonly PeriodEntry[]>> = {},
): Promise<void> {
  const { folders } = await readDoorLedger(root, ledger);
  for (const period of LEDGER_PERIODS) {
    const path = at(root, compactIndexPathOf(folders, period));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, serializeCompactIndex(
      buildCompactIndex({ ledger, period, entries: entries[period] ?? [], expiredThrough: null }),
    ));
  }
}

export async function readPlannerIndex(root: string, ledger: PlannerLedgerName, period: LedgerPeriod): Promise<CompactIndex> {
  const { folders } = await readDoorLedger(root, ledger);
  return CompactIndexSchema.parse(JSON.parse(await readFile(at(root, compactIndexPathOf(folders, period)), "utf8")));
}

/** One wake of the ledger's compaction, with enough periods a run that only a test's own cap stops it. */
export const wakePlanner = (
  root: string, ledger: PlannerLedgerName, context: Partial<TaskContext>, knobs: Record<string, unknown> = {},
) => wakeCompaction(root, { ledger, owns: plannerOwns(ledger), max_periods_per_run: 100, ...knobs }, context);
