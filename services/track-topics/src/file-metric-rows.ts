/** How do one run's topic-metrics rows file through the ledger door, and which past rows does it hold? */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CompressionSchema, TopicMetricsRowContract, type TopicMetricsRow } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  LEDGER_DECLARATIONS, persistLedger, readLedgerDay, type LedgerRegistration, type PersistedLedgerFile,
} from "@idhazh/ledger-file-writer";
import { z } from "zod";

export const METRICS_LEDGER = "topic-metrics";
const PRODUCER = "track-topics.record";
const DAY_MS = 86_400_000;

const SettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

const readConfig = async (root: string, name: string): Promise<unknown> =>
  JSON.parse(await readFile(join(root, "config", name), "utf8"));

export async function loadMetricsRegistration(root: string): Promise<LedgerRegistration> {
  const family = parseLedgerCatalog(await readConfig(root, "ledgers.json")).families
    .find(held => held.name === METRICS_LEDGER);
  const entry = family?.ledgers.find(held => held.name === METRICS_LEDGER);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error(`${METRICS_LEDGER} is not a registered raw-and-compact ledger`);
  }
  return {
    name: entry.name, family: family.name, grain: "raw-and-compact",
    lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
  };
}

/** The rows of one run, filed under that run's day. */
export async function persistMetricRows(input: {
  root: string;
  outputRoot: string;
  rows: readonly TopicMetricsRow[];
  attempt: number;
  revision: string;
}): Promise<readonly PersistedLedgerFile[]> {
  const [first] = input.rows;
  if (first === undefined) return [];
  if (input.rows.some(row => row.run_id !== first.run_id || row.date !== first.date)) {
    throw new Error(`${METRICS_LEDGER} files one run at a time`);
  }
  const written = await persistLedger({
    ledger: METRICS_LEDGER,
    rowContract: TopicMetricsRowContract,
    outputRoot: input.outputRoot,
    registryEntry: await loadMetricsRegistration(input.root),
    ledgerSettings: SettingsSchema.parse(await readConfig(input.root, "idhazh.json")).ledger,
    writerContext: {
      job: null, pipeline_name: "track-topics", task_name: "record", shard: 0, run_id: first.run_id,
      attempt: input.attempt, producer: PRODUCER, git_sha: input.revision,
    },
    period: { tier: "raw", covers: first.date },
    rows: [...input.rows],
  });
  return written.files;
}

/** The settled rows of the named UTC days before `today`, oldest first; a day without rows adds none. */
export async function readMetricHistory(root: string, today: string, days: number): Promise<TopicMetricsRow[]> {
  const registration = await loadMetricsRegistration(root);
  const folder = registration.prefix.join("/");
  const index = (period: "daily" | "monthly" | "yearly") =>
    resolve(root, `state/compact/${folder}/index/${period}.json`);
  const indexes = { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") };
  const indexCache = new Map<string, Promise<unknown | undefined>>();
  const rows: TopicMetricsRow[] = [];
  for (let back = days; back >= 1; back--) {
    const day = new Date(Date.parse(`${today}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10);
    const held = await readLedgerDay<TopicMetricsRow>({
      ledger: METRICS_LEDGER, day, contract: TopicMetricsRowContract, indexes, indexCache,
      rawDirectory: { root, path: `state/raw/${folder}/${day.replaceAll("-", "/")}` },
    });
    const settled = held.tier === "raw"
      ? LEDGER_DECLARATIONS[METRICS_LEDGER].settle(held.files.map(file => file.rows)).rows
      : held.rows;
    rows.push(...settled.map(each => each.row as TopicMetricsRow));
  }
  return rows;
}
