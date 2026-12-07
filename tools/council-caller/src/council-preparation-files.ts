/** Identify and transport only the preparation receipt and bytes owned by a selected unit. */
import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  ArtifactFileSchema, COUNCIL_FILE_VERSION, CouncilPreparationReceiptSchema, CouncilRunRecordSchema,
} from "@idhazh/common-contracts";
import type { CouncilCell, CouncilPreparationReceipt, CouncilSelection } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import {
  COUNCIL_DIRECTORY, councilDestination, councilShardSlots, measureBytes, PreparedWorkRefused,
  readCouncilBytesWithProof, readCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";
import { councilText } from "./council-invocation";

export const PLANNER_BUNDLE = `${COUNCIL_DIRECTORY}/outgoing/planner`;
export const PLANNER_EVENTS = `${PLANNER_BUNDLE}/events/planner.jsonl`;
const INCOMING = `${COUNCIL_DIRECTORY}/incoming`;
// Same control-file bound as the collector's integrity corroboration.
const CONTROL_BYTES = 1_048_576;
export type PreparedFile = { path: string; bytes: Buffer };
export type PreparedUnit = { ready: boolean; files: PreparedFile[] };
export type PreparationState = CouncilPreparationReceipt["state"];
export const preparationOutcome = { ready: "completed", no_work: "nothing_to_do", failed: "failed" } as const;

export function preparationSlots(cell: CouncilCell, trial: boolean) {
  const { invocation, receipt, scratch } = councilShardSlots(cell, trial);
  return { invocation, receipt, outcome: `${scratch}/outcomes/${cell.judge_id}/select-judge-work.csv` };
}

function ownedPreparationPath(cell: CouncilCell, trial: boolean, path: string) {
  const { scratch } = councilShardSlots(cell, trial);
  const owner = `${scratch}/selection/${cell.judge_id}/`;
  if (!path.startsWith(owner) || path.slice(owner.length).includes("/")) {
    throw new PreparedWorkRefused("Preparation file is outside its selected judge and date");
  }
  return path;
}

export async function writeNamedFiles(root: string, files: readonly PreparedFile[], signal: AbortSignal) {
  const destinations = await Promise.all(files.map(({ path }) => councilDestination(root, path)));
  if (new Set(destinations).size !== destinations.length) throw new PreparedWorkRefused("Duplicate Council destination");
  const installed: string[] = [];
  try {
    for (const [index, destination] of destinations.entries()) {
      signal.throwIfAborted();
      await writeAtomically(destination, files[index]!.bytes);
      installed.push(destination);
    }
    signal.throwIfAborted();
  } catch (error) {
    const cleanup = await Promise.allSettled(installed.map(path => rm(path)));
    const failures = cleanup.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    throw failures.length === 0 ? error : new AggregateError([error, ...failures], "Council file installation and cleanup failed");
  }
}

export function encodeCouncilRecord(record: unknown): Buffer {
  const checked = CouncilRunRecordSchema.parse(record);
  // Only validated ASCII scalars cross this CSV boundary.
  return Buffer.from(`${Object.keys(checked).join(",")}\n${Object.values(checked).join(",")}\n`, "ascii");
}

export function decodeCouncilRecord(bytes: Buffer) {
  const csv = z.array(z.record(z.string(), z.string())).length(1).parse(parse(councilText(bytes), {
    columns(names: string[]) {
      const expected = Object.keys(CouncilRunRecordSchema.shape);
      if (names.length !== expected.length || names.some((name, index) => name !== expected[index])) {
        throw new PreparedWorkRefused("Council preparation record columns differ");
      }
      return names;
    },
  }));
  const row = csv[0]!;
  const numberOrNull = (value: string | undefined) => value === "" ? null
    : typeof value === "string" && /^[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(value) ? Number(value) : value;
  return CouncilRunRecordSchema.parse({
    ...row, work_part_count: numberOrNull(row.work_part_count), work_part_index: numberOrNull(row.work_part_index),
    fault: row.fault === "" ? null : row.fault, seconds_spent: numberOrNull(row.seconds_spent),
    model_calls: numberOrNull(row.model_calls), model_seconds: numberOrNull(row.model_seconds),
    tokens_in: numberOrNull(row.tokens_in), tokens_out: numberOrNull(row.tokens_out),
  });
}

export function validatePreparationRecord(bytes: Buffer, receipt: CouncilPreparationReceipt) {
  const typed = decodeCouncilRecord(bytes);
  if (typed.date !== receipt.date || typed.run_id !== receipt.run_id || typed.judge_id !== receipt.judge_id
    || typed.evaluation_step !== "select_judge_work" || typed.work_part_count !== receipt.shards
    || typed.outcome !== preparationOutcome[receipt.state]) {
    throw new PreparedWorkRefused("Council preparation record belongs to another unit");
  }
  return typed;
}

export async function optionalCouncilControlFile(root: string, path: string) {
  try { return await readCouncilFile(root, path, undefined, CONTROL_BYTES); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function readPreparation(root: string, base: string, cell: CouncilCell, trial: boolean) {
  const slots = preparationSlots(cell, trial);
  const receiptBytes = await optionalCouncilControlFile(root, `${base}/${slots.invocation}/${slots.receipt}`);
  if (receiptBytes === undefined) return undefined;
  const receipt = CouncilPreparationReceiptSchema.parse(JSON.parse(councilText(receiptBytes)));
  if (receipt.run_id !== cell.run_id || receipt.attempt !== cell.attempt || receipt.git_sha !== cell.git_sha
    || receipt.date !== cell.date || receipt.judge_id !== cell.judge_id
    || receipt.state === "ready" && receipt.shards !== cell.shards) {
    throw new PreparedWorkRefused("Preparation receipt differs from its selected owner");
  }
  const files: PreparedFile[] = [];
  for (const declared of receipt.files) {
    const path = ownedPreparationPath(cell, trial, declared.path);
    files.push({ path, bytes: await readCouncilBytesWithProof(root, `${base}/${slots.invocation}/${path}`, declared) });
  }
  return { receipt, receiptBytes, files };
}

export async function exportPreparation(input: {
  root: string; cell: CouncilCell; trial: boolean; unit: PreparedUnit; error?: string;
  record: Buffer; signal: AbortSignal;
}) {
  const { root, cell, trial, unit, error, record, signal } = input;
  const { invocation, receipt: address, outcome } = preparationSlots(cell, trial);
  const state = error !== undefined ? "failed" : unit.ready ? "ready" : "no_work";
  const { run_id, attempt, git_sha, date, judge_id, shards } = cell;
  const receipt = CouncilPreparationReceiptSchema.parse({
    run_id, attempt, git_sha, version: COUNCIL_FILE_VERSION, judge_id, date, state,
    shards: state === "ready" ? shards : 0,
    files: unit.files.map(({ path, bytes }) =>
      ArtifactFileSchema.parse({ path: ownedPreparationPath(cell, trial, path), ...measureBytes(bytes) })),
    error: error ?? null, where: null,
  });
  validatePreparationRecord(record, receipt);
  const receiptBytes = Buffer.from(JSON.stringify(receipt), "ascii");
  const bases = [COUNCIL_DIRECTORY, PLANNER_BUNDLE];
  const toInstall = [...unit.files, { path: outcome, bytes: record }];
  await writeNamedFiles(root, [
    ...bases.flatMap(base => toInstall.map(file => ({ ...file, path: `${base}/${invocation}/${file.path}` }))),
    ...bases.map(base => ({ path: `${base}/${invocation}/${address}`, bytes: receiptBytes })),
  ], signal);
  for (const base of bases) {
    await readPreparation(root, base, cell, trial);
  }
  return receipt;
}

async function plannerDownload(root: string, selection: CouncilSelection) {
  const named = `${INCOMING}/council-selection-${selection.anchor_date}`;
  for (const path of [COUNCIL_DIRECTORY, INCOMING, named]) {
    const info = await lstat(join(root, path), { throwIfNoEntry: false });
    if (info !== undefined && !info.isDirectory()) throw new PreparedWorkRefused("Invalid Council download root");
    if (info === undefined && path !== named) return undefined;
  }
  const hasNamed = (await lstat(join(root, named), { throwIfNoEntry: false })) !== undefined;
  const markers = ["events/planner.jsonl", ...selection.judges.flatMap(judge => judge.dates.map(date => {
    const { invocation, receipt } = preparationSlots({ ...selection, judge_id: judge.tenant, date, shard: 0, shards: judge.shards }, judge.status === "paused");
    return `${invocation}/${receipt}`;
  }))];
  let hasFlat = false;
  for (const path of markers) {
    if (await optionalCouncilControlFile(root, `${INCOMING}/${path}`) !== undefined) hasFlat = true;
  }
  if (hasNamed && hasFlat) throw new PreparedWorkRefused("Mixed Council download layouts");
  return hasNamed ? named : hasFlat ? INCOMING : undefined;
}

export async function importReadyPreparation(input: {
  root: string; selection: CouncilSelection; cell: CouncilCell; trial: boolean; signal: AbortSignal;
}) {
  const { root, selection, cell, trial, signal } = input;
  const download = await plannerDownload(root, selection);
  const canonical = await readPreparation(root, COUNCIL_DIRECTORY, cell, trial);
  const admitted = download === undefined ? canonical : await readPreparation(root, download, cell, trial);
  if (admitted?.receipt.state !== "ready") throw new PreparedWorkRefused("Cell has no matching ready preparation");
  if (canonical !== undefined && !canonical.receiptBytes.equals(admitted.receiptBytes)) {
    throw new PreparedWorkRefused("Canonical preparation differs from its original download");
  }
  if (canonical === undefined) {
    if (download === undefined) throw new PreparedWorkRefused("No Council preparation download to install");
    const { invocation, receipt, outcome } = preparationSlots(cell, trial);
    const record = await optionalCouncilControlFile(root, `${download}/${invocation}/${outcome}`);
    if (record !== undefined) validatePreparationRecord(record, admitted.receipt);
    const files = [...admitted.files, ...(record === undefined ? [] : [{ path: outcome, bytes: record }]),
      { path: receipt, bytes: admitted.receiptBytes }];
    await writeNamedFiles(root, files.map(file => ({ ...file, path: `${COUNCIL_DIRECTORY}/${invocation}/${file.path}` })), signal);
  }
  return measureBytes(admitted.receiptBytes);
}
