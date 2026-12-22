/** Builds the files a period maintenance reads, with the real writers, in a scratch repository, and installs its answer. */
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger } from "../src";
import type { LedgerRegistration, LedgerRowContract, LedgerSettings } from "../src";
import type { PeriodMaintenanceResult } from "../src";

export const SETTINGS: LedgerSettings = { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" };

/** The compaction's own identity: the footer of every compact file it writes names this writer. */
export const COMPACTION: WriterIdentity = {
  run_id: "2026-12-21-9", attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0,
  producer: "gardener.tasks.compaction", git_sha: "c".repeat(40),
};

export const PINNED_MS = 1_766_275_200_000;

export function registryOf(ledger: string, prefix: readonly string[] = [ledger]): LedgerRegistration {
  return { name: ledger, family: prefix[0]!, grain: "raw-and-compact", lifecycle_status: "active", prefix };
}

export function writerOf(run: string, attempt = 1, shard = 0): WriterIdentity {
  return {
    run_id: run, attempt, job: "plan", pipeline_name: null, task_name: null, shard, producer: "tests.maintainer",
    git_sha: "a".repeat(40),
  };
}

export type Scratch = Readonly<{ root: string; staging: string; dispose: () => Promise<void> }>;

/** A repository root with `state/` and one empty staging directory, as the orchestrator hands them over. */
export async function scratchRepository(): Promise<Scratch> {
  const root = await mkdtemp(join(tmpdir(), "maintain-period-"));
  await mkdir(join(root, "state"), { recursive: true });
  await mkdir(join(root, ".maintenance-staging"), { recursive: true });
  return { root, staging: ".maintenance-staging", dispose: () => rm(root, { recursive: true, force: true }) };
}

/** Files rows as the door files them: one raw file per day the rows name, at the paths `state/raw/...`. */
export async function writeRaw<Row extends object>(input: Readonly<{
  root: string;
  ledger: string;
  registry: LedgerRegistration;
  contract: LedgerRowContract<Row>;
  rows: readonly Row[];
  covers: string;
  writer: WriterIdentity;
  writtenAtMs?: number;
}>): Promise<string[]> {
  const result = await persistLedger({
    ledger: input.ledger, rowContract: input.contract, outputRoot: join(input.root, "state"),
    registryEntry: input.registry, ledgerSettings: SETTINGS, writerContext: input.writer,
    period: { tier: "raw", covers: input.covers }, rows: input.rows,
    ...(input.writtenAtMs === undefined ? {} : { writtenAtMs: input.writtenAtMs }),
  });
  if (result.status !== "written") throw new Error("the fixture needs a written raw file");
  return result.files.map(file => `state/${file.path}`);
}

/** What the orchestrator does with a `written` answer: the staged file takes the target's place, then the sources go. */
export async function installMaintained(root: string, result: PeriodMaintenanceResult): Promise<void> {
  if (result.status !== "written") throw new Error(`cannot install a ${result.status} answer`);
  const target = join(root, ...result.target_path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, ...result.output_path.split("/")), target);
  for (const path of result.delete_paths) await rm(join(root, ...path.split("/")));
}

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}
