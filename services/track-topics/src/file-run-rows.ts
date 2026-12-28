/** How do one run's rows file into a raw-and-compact ledger, and which rows do named UTC days of it hold? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CompressionSchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  LEDGER_DECLARATIONS, persistLedger, readLedgerDay,
  type LedgerRegistration, type LedgerRowContract, type PersistedLedgerFile, type RawAndCompactLedgerName,
  type StoredLedgerRow,
} from "@idhazh/ledger-file-writer";
import { z } from "zod";

const SettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

const readConfig = async (root: string, name: string): Promise<unknown> =>
  JSON.parse(await readFile(join(root, "config", name), "utf8"));

export async function loadRunLedger(root: string, ledger: RawAndCompactLedgerName): Promise<LedgerRegistration> {
  const family = parseLedgerCatalog(await readConfig(root, "ledgers.json")).families.find(held => held.name === ledger);
  const entry = family?.ledgers.find(held => held.name === ledger);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error(`${ledger} is not a registered raw-and-compact ledger`);
  }
  return {
    name: entry.name, family: family.name, grain: "raw-and-compact",
    lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
  };
}

/** The rows of one topic run, filed under that run's day. */
export async function persistRunRows<Row extends { date: string; run_id: string }>(input: {
  root: string;
  outputRoot: string;
  ledger: RawAndCompactLedgerName;
  contract: LedgerRowContract<Row>;
  rows: readonly Row[];
  attempt: number;
  revision: string;
}): Promise<readonly PersistedLedgerFile[]> {
  const [first] = input.rows;
  if (first === undefined) return [];
  if (input.rows.some(row => row.run_id !== first.run_id || row.date !== first.date)) {
    throw new Error(`${input.ledger} files one run at a time`);
  }
  const written = await persistLedger({
    ledger: input.ledger,
    rowContract: input.contract,
    outputRoot: input.outputRoot,
    registryEntry: await loadRunLedger(input.root, input.ledger),
    ledgerSettings: SettingsSchema.parse(await readConfig(input.root, "idhazh.json")).ledger,
    writerContext: {
      job: null, pipeline_name: "track-topics", task_name: "record", shard: 0, run_id: first.run_id,
      attempt: input.attempt, producer: "track-topics.record", git_sha: input.revision,
    },
    period: { tier: "raw", covers: first.date },
    rows: [...input.rows],
  });
  return written.files;
}

/** The settled rows of the named UTC days, in that order; a day without rows adds none. */
export async function readDayRows<Row extends object>(
  root: string, ledger: RawAndCompactLedgerName, contract: LedgerRowContract<Row> | LedgerRowContract<Row>[],
  days: readonly string[],
): Promise<Row[]> {
  const folder = (await loadRunLedger(root, ledger)).prefix.join("/");
  const index = (period: "daily" | "monthly" | "yearly") => resolve(root, `state/compact/${folder}/index/${period}.json`);
  const indexes = { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") };
  const indexCache = new Map<string, Promise<unknown | undefined>>();
  // Each ledger's settle rule takes its own row type, which a generic reader cannot name.
  const settle = LEDGER_DECLARATIONS[ledger].settle as unknown as (
    files: readonly (readonly StoredLedgerRow<Row>[])[],
  ) => { rows: readonly StoredLedgerRow<Row>[] };
  const rows: Row[] = [];
  for (const day of days) {
    const held = await readLedgerDay<Row>({
      ledger, day, contract, indexes, indexCache,
      rawDirectory: { root, path: `state/raw/${folder}/${day.replaceAll("-", "/")}` },
    });
    const settled = held.tier === "raw" ? settle(held.files.map(file => file.rows)).rows : held.rows;
    rows.push(...settled.map(each => each.row));
  }
  return rows;
}
