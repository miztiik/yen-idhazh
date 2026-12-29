/** Which one live daily file do a ledger's raw files of one UTC day settle to? */
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PLANNER_ENVELOPE_VERSION, PlannerLedgerNameSchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import {
  maintainLedgerPeriod, PlannerUnsupportedFormatError, readPlannerParquet,
} from "@idhazh/ledger-file-writer";
import type { LedgerSettings, PeriodMaintenanceResult } from "@idhazh/ledger-file-writer";
import type { LiveLedger } from "./read-live-settings";

// Part of each live file's unit id, so a protocol constant rather than a location in this code.
export const LIVE_PRODUCER = "live-telemetry.snapshot";

export type SettledFile = Readonly<{
  /** Where the file was written, inside the workspace. */
  path: string;
  rows: number;
  bytes: number;
  file_sha256: string;
  content_sha256: string;
}>;

export type SettledDay = Readonly<{
  file: SettledFile | null;
  /** Unexpected raw files the current packer omitted as faults. */
  unreadable: readonly string[];
  /** Stored planner files whose row version predates the current full-row contract. */
  historical: readonly string[];
  failed: boolean;
}>;

export type SettleDayInput = Readonly<{
  /** The checkout the named raw files are copied from. */
  root: string;
  /** A folder only this day writes in. */
  workspace: string;
  ledger: LiveLedger;
  writer: LedgerSettings;
  day: string;
  /** Raw files as paths from the checkout. */
  files: readonly string[];
  /** Named by the live file's footer as the code that packed the rows. */
  checkoutSha: string;
}>;

const segments = (path: string): string[] => path.split("/");

async function isHistoricalPlannerRow(
  input: SettleDayInput, file: string, result: PeriodMaintenanceResult,
): Promise<boolean> {
  const declaration = input.ledger.declaration;
  if (result.status !== "refused" || result.reason !== "unsupported-member" || result.path !== file
    || declaration.storage !== "planner") return false;
  const ledger = PlannerLedgerNameSchema.parse(declaration.ledger);
  try {
    await readPlannerParquet(
      join(input.workspace, ...segments(file)), ledger, declaration.contract,
    );
  } catch (error) {
    return error instanceof PlannerUnsupportedFormatError
      && error.envelopeVersion === PLANNER_ENVELOPE_VERSION
      && error.rowSchemaVersion < declaration.contract.schemaVersion;
  }
  return false;
}

export async function settleLiveDay(input: SettleDayInput): Promise<SettledDay> {
  const { workspace, ledger, day, files } = input;
  for (const file of files) {
    const target = join(workspace, ...segments(file));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(input.root, ...segments(file)), target);
  }
  const identity: WriterIdentity = {
    run_id: `${day}-0`, attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0,
    producer: LIVE_PRODUCER, git_sha: input.checkoutSha,
  };
  const pack = async (sources: readonly string[], staging: string): Promise<PeriodMaintenanceResult> => {
    await mkdir(join(workspace, staging), { recursive: true });
    return maintainLedgerPeriod({
      root: workspace, declaration: ledger.declaration, registry: ledger.registration, settings: input.writer,
      period: "daily", covers: day, sources: { raw: sources, compact: [] }, maxRawFiles: sources.length,
      writer: identity, stagingRoot: staging,
    });
  };

  const historical: string[] = [];
  const unreadable: string[] = [];
  let result = await pack(files, "staging");
  if (result.status === "refused") {
    // One unreadable file refuses the whole day, so each is packed alone to find which ones to leave out.
    const kept: string[] = [];
    for (const [at, file] of files.entries()) {
      const probe = await pack([file], `probe-${at}`);
      if (probe.status !== "refused") kept.push(file);
      else if (await isHistoricalPlannerRow(input, file, probe)) historical.push(file);
      else unreadable.push(file);
    }
    if (kept.length === 0) return { file: null, unreadable, historical, failed: false };
    if (kept.length === files.length) return { file: null, unreadable: [], historical: [], failed: true };
    result = await pack(kept, "staging-readable");
  }
  if (result.status === "empty") return { file: null, unreadable, historical, failed: false };
  if (result.status === "refused") return { file: null, unreadable, historical, failed: true };
  if (result.status !== "written") throw new Error(`a day of raw files was answered ${result.status}`);
  return {
    unreadable, historical, failed: false,
    file: {
      path: join(workspace, ...segments(result.output_path)), rows: result.row_count, bytes: result.target_bytes,
      file_sha256: result.target_file_sha256, content_sha256: result.content_sha256,
    },
  };
}
