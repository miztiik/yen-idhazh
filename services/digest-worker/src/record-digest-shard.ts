/** File only settled item rows from one selected digest shard. */
import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import {
  readDigestSelection,
  WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { EvalRowSchema, EVAL_ROW_VERSION } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema, ITEM_HEALTH_ROW_VERSION } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import {
  HEALTH_MEMBER_SUFFIX,
  PIPELINE_INPUTS_FILENAME,
} from "./digest-item-members";
import {
  isMissingDigestMember as isMissing, parseDigestMember as parseMember,
  readOptionalDigestMember as readOptionalMember, readRequiredDigestMember as readRequiredMember,
  readSealedDigestItem,
} from "./read-digest-sealed-item";

const RECORD_PRODUCER = "stages.record";
const LEDGER_NAMES = ["item-health", "summary-quality-evals"] as const;

const LedgerSettingsSchema = z.object({
  ledger: z.object({
    format: z.literal("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]),
    compression_compact: z.enum(["snappy", "zstd", "none"]),
  }),
});

export type RecordDigestShardInput = {
  selectedArticlesPath: string;
  itemsDirectory: string;
  stateRoot: string;
  configDirectory: string;
  dispatchCount: number;
  shard: number;
  writer: WriterIdentity;
};

export type RecordDigestShardResult = {
  status: "written" | "empty" | "skipped";
  items_planned: number;
  items_recorded: number;
  eval_rows_recorded: number;
  item_health_files: PersistedLedgerFile[];
  eval_files: PersistedLedgerFile[];
};

function registrationOf(
  catalog: ReturnType<typeof parseLedgerCatalog>,
  name: typeof LEDGER_NAMES[number],
): LedgerRegistration {
  const family = catalog.families.find(entry => entry.ledgers.some(ledger => ledger.name === name));
  const entry = family?.ledgers.find(ledger => ledger.name === name);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error(`The ledger catalog does not register ${name} as raw-and-compact`);
  }
  return {
    name,
    family: family.name,
    grain: "raw-and-compact",
    lifecycle_status: family.lifecycle_status,
    prefix: entry.prefix.split("/"),
  };
}

async function loadSettings(configDirectory: string): Promise<{
  catalog: ReturnType<typeof parseLedgerCatalog>;
  ledgerSettings: LedgerSettings;
}> {
  let ledgerConfig: unknown;
  let appConfig: unknown;
  try {
    [ledgerConfig, appConfig] = await Promise.all([
      Bun.file(join(configDirectory, "ledgers.json")).json(),
      Bun.file(join(configDirectory, "idhazh.json")).json(),
    ]);
  } catch {
    throw new Error("Digest Record cannot read its named ledger configuration");
  }
  return {
    catalog: parseLedgerCatalog(ledgerConfig),
    ledgerSettings: LedgerSettingsSchema.parse(appConfig).ledger,
  };
}

function parseSelection(raw: unknown, dispatchCount: number) {
  try {
    return readDigestSelection(raw, dispatchCount);
  } catch {
    throw new Error("Selected digest articles do not match their declared contract or dispatch matrix");
  }
}

export async function recordDigestShard(input: RecordDigestShardInput): Promise<RecordDigestShardResult> {
  const writer = WriterIdentitySchema.parse(input.writer);
  if (writer.pipeline_name !== "digest" || writer.task_name !== "work" || writer.job !== "work") {
    throw new Error("Digest Record requires the selected Work execution identity");
  }
  if (writer.shard !== input.shard || input.shard < 0 || input.shard >= input.dispatchCount) {
    throw new Error("Writer shard differs from the selected dispatch matrix");
  }

  const selectionValue = await readRequiredMember(resolve(input.selectedArticlesPath));
  const selection = parseSelection(selectionValue, input.dispatchCount);
  if (writer.run_id !== selection.run_id || writer.attempt !== selection.attempt) {
    throw new Error("Writer execution differs from the selected digest attempt");
  }
  const selected = selection.articles.filter(article => article.worker_assignment === input.shard);
  const itemsDirectory = resolve(input.itemsDirectory);
  if (selected.length === 0) {
    return {
      status: "empty", items_planned: 0, items_recorded: 0, eval_rows_recorded: 0,
      item_health_files: [], eval_files: [],
    };
  }
  let itemsDirectoryInfo;
  try {
    itemsDirectoryInfo = await lstat(itemsDirectory);
  } catch (error) {
    if (isMissing(error)) {
      return {
        status: "empty", items_planned: selected.length, items_recorded: 0, eval_rows_recorded: 0,
        item_health_files: [], eval_files: [],
      };
    }
    throw error;
  }
  if (!itemsDirectoryInfo.isDirectory() || itemsDirectoryInfo.isSymbolicLink()) {
    throw new Error("Digest item directory must be a regular directory");
  }

  const settled: { health: ItemHealthRow; evalRow?: EvalRow }[] = [];
  let inputs: ReturnType<typeof PipelineInputsSchema.parse> | undefined;
  for (const article of selected) {
    const rawHealth = await readOptionalMember(
      join(itemsDirectory, `${article.item_id}${HEALTH_MEMBER_SUFFIX}`),
    );
    if (rawHealth === undefined) continue;
    if (inputs === undefined) {
      inputs = parseMember(
        PipelineInputsSchema,
        await readRequiredMember(join(itemsDirectory, PIPELINE_INPUTS_FILENAME)),
        PIPELINE_INPUTS_FILENAME,
      );
    }
    const item = await readSealedDigestItem({
      itemsDirectory,
      selected: article,
      runId: selection.run_id,
      date: selection.date,
      shard: writer.shard,
      inputs,
      rawHealth,
    });
    settled.push(item.evalRow === undefined ? { health: item.health } : { health: item.health, evalRow: item.evalRow });
  }

  if (settled.length === 0) {
    return {
      status: "empty", items_planned: selected.length, items_recorded: 0, eval_rows_recorded: 0,
      item_health_files: [], eval_files: [],
    };
  }
  const { catalog, ledgerSettings } = await loadSettings(input.configDirectory);
  const healthRegistration = registrationOf(catalog, "item-health");
  const evalRegistration = registrationOf(catalog, "summary-quality-evals");
  const stateRoot = resolve(input.stateRoot);
  const healthRows = settled.map(item => item.health);
  const evalRows = settled.flatMap(item => item.evalRow === undefined ? [] : [item.evalRow]);
  const writerContext = {
    ...writer,
    producer: RECORD_PRODUCER,
  };
  const healthResult = await persistLedger({
    ledger: "item-health",
    rowContract: { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
    outputRoot: stateRoot,
    registryEntry: healthRegistration,
    ledgerSettings,
    writerContext,
    period: { tier: "raw", covers: selection.date },
    rows: healthRows,
  });
  const evalResult = await persistLedger({
    ledger: "summary-quality-evals",
    rowContract: { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION },
    outputRoot: stateRoot,
    registryEntry: evalRegistration,
    ledgerSettings,
    writerContext,
    period: { tier: "raw", covers: selection.date },
    rows: evalRows,
  });
  const results = [healthResult, evalResult];
  const healthFiles = healthResult.status === "written" ? healthResult.files : [];
  const evalFiles = evalResult.status === "written" ? evalResult.files : [];
  return {
    status: results.some(result => result.status === "written")
      ? "written"
      : results.every(result => result.status === "skipped") ? "skipped" : "empty",
    items_planned: selected.length,
    items_recorded: healthResult.status === "written" ? healthRows.length : 0,
    eval_rows_recorded: evalResult.status === "written" ? evalRows.length : 0,
    item_health_files: healthFiles,
    eval_files: evalFiles,
  };
}
