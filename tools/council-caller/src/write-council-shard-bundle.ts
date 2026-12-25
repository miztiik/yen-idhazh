/** Export the exact named bytes and events the existing Council collector understands. */
import { appendFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { z } from "zod";
import {
  ArtifactFileSchema, COUNCIL_FILE_VERSION, COUNCIL_RUN_RECORD_VERSION, CouncilRunRecordSchema, CouncilShardFilesSchema,
} from "@idhazh/common-contracts";
import type { CouncilCell, PreparedCellStartup, PreparedCosts } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type { PreparedJudgeResult, PreparedJudgeStartup } from "@idhazh/model-guardrails/prepared-contracts";
import type { readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { readAdmittedCanaryGrades } from "@idhazh/model-guardrails/settlement";
import { COUNCIL_DIRECTORY, councilDestination, councilShardSlots, readCouncilBytesWithProof } from "@idhazh/serve-pipeline-apis/council-files";
import { encodeCouncilRecord } from "./council-preparation-files";
import { councilExit, utcStamp } from "./write-council-events";

const STEP = "evaluate_work_part";
type Outcome = z.infer<typeof CouncilRunRecordSchema>["outcome"];
export type ShardExit = 0 | 1 | 2;
export type ShardExport = {
  code: 0 | 1;
  completedCount: number;
  discard: () => Promise<void>;
};
export { utcStamp };

function eventLine(code: ShardExit, event: object): string {
  return JSON.stringify({ at: new Date().toISOString(), level: code === 0 ? "info" : "error", ...event }) + "\n";
}

export async function appendShardEvents(input: {
  root: string; cell?: CouncilCell; code: ShardExit; outcome?: Outcome; error?: string;
  signal?: AbortSignal;
}) {
  const { root, cell, code, outcome, error } = input;
  const lines = [];
  if (error !== undefined) {
    lines.push(eventLine(code, { event: "diagnostic", kind: code === 2 ? "refusal" : "exception", error }));
  }
  if (cell !== undefined && outcome !== undefined) {
    lines.push(eventLine(code, {
      event: "unit-finished", date: cell.date, run_id: cell.run_id, judge_id: cell.judge_id,
      evaluation_step: STEP, work_part_index: cell.shard, work_part_count: cell.shards,
      outcome, ...(error === undefined ? {} : { error }),
    }));
  }
  lines.push(eventLine(code, { event: "program-finished", program: "shard", code, ...councilExit[code] }));
  if (cell !== undefined) {
    const { bundle, event } = councilShardSlots(cell, false);
    const target = await councilDestination(root, `${bundle}/${event}`, true);
    input.signal?.throwIfAborted();
    appendFileSync(target, lines.join(""), "utf8");
  }
  for (const line of lines) writeEventLine(JSON.parse(line), line.slice(0, -1));
}

function encodeRecord(cell: CouncilCell, timing: ShardTiming, result?: PreparedCosts) {
  return encodeCouncilRecord({
    version: COUNCIL_RUN_RECORD_VERSION, date: cell.date, run_id: cell.run_id, judge_id: cell.judge_id,
    evaluation_step: STEP, work_part_index: cell.shard, work_part_count: cell.shards,
    outcome: result?.outcome ?? "failed", fault: result === undefined ? "raised" : null,
    started_at: timing.startedAt, seconds_spent: (performance.now() - timing.started) / 1_000,
    model_calls: result?.model_calls ?? null, tokens_in: result?.tokens_in ?? null,
    tokens_out: result?.tokens_out ?? null, model_seconds: result?.model_seconds ?? null,
  });
}
type ShardTiming = { started: number; startedAt: string };

export async function writeFailedShard(root: string, cell: CouncilCell, trial: boolean, timing: ShardTiming) {
  const slots = councilShardSlots(cell, trial);
  const bytes = encodeRecord(cell, timing);
  for (const base of [COUNCIL_DIRECTORY, slots.bundle]) {
    await writeAtomically(await councilDestination(root, `${base}/${slots.invocation}/${slots.outcome}`), bytes);
  }
}

export async function exportPreparedShard(input: {
  root: string; startup: PreparedJudgeStartup; result: PreparedJudgeResult; timing: ShardTiming; signal: AbortSignal;
  checked: Awaited<ReturnType<typeof readPreparedCanaryShard>>;
  assertModelOwnership?: (() => Promise<unknown>) | undefined;
}): Promise<ShardExport> {
  const { root, startup: { identity }, result } = input;
  const { slots, invocation, rows } = input.checked;
  const verdict = result.verdict_file === null ? null
    : await readCouncilBytesWithProof(root, `${invocation}/${slots.verdict}`, result.verdict_file);
  const grades = readAdmittedCanaryGrades(identity, rows, verdict, result.outcome);
  return exportVerifiedShard({
    ...input, verified: {
      completedCount: grades.length,
      files: verdict === null || result.verdict_file === null ? [] : [{
        file: { path: slots.verdict, ...result.verdict_file }, bytes: verdict,
      }],
    },
  });
}

export async function exportVerifiedShard(input: {
  root: string; startup: PreparedCellStartup; result: PreparedCosts; timing: ShardTiming; signal: AbortSignal;
  verified: { files: Array<{ file: z.infer<typeof ArtifactFileSchema>; bytes: Buffer }>; completedCount: number };
  assertModelOwnership?: (() => Promise<unknown>) | undefined;
}): Promise<ShardExport> {
  const { root, startup: { identity, trial }, result, timing, signal, verified } = input;
  signal.throwIfAborted();
  await input.assertModelOwnership?.();
  signal.throwIfAborted();
  const { preparation_sha256: _receiptHash, ...cell } = identity;
  const slots = councilShardSlots(cell, trial);
  const invocation = `${COUNCIL_DIRECTORY}/${slots.invocation}`;
  const code = result.outcome === "stopped_on_deadline" ? 1 : 0;
  const manifest = CouncilShardFilesSchema.parse({
    ...cell, version: COUNCIL_FILE_VERSION,
    files: verified.files.map(({ file }) => file),
  });
  const files: Array<{ path: string; bytes: Buffer }> = [];
  const record = encodeRecord(cell, timing, result);
  for (const base of [invocation, `${slots.bundle}/${slots.invocation}`]) {
    files.push({ path: `${base}/${slots.outcome}`, bytes: record });
  }
  for (const { file, bytes } of verified.files) files.push({ path: `${slots.bundle}/${slots.invocation}/${file.path}`, bytes });
  for (const base of [invocation, `${slots.bundle}/${slots.invocation}`]) {
    files.push({ path: `${base}/${slots.manifest}`, bytes: Buffer.from(JSON.stringify(manifest), "ascii") });
  }
  const written: string[] = [];
  async function discard() {
    const removed = await Promise.allSettled(written.map(path => rm(path)));
    const failures = removed.flatMap(item => item.status === "rejected" ? [item.reason] : []);
    if (failures.length) throw new AggregateError(failures, "Shard export cleanup failed");
  }
  try {
    for (const file of files) {
      const target = await councilDestination(root, file.path);
      signal.throwIfAborted();
      await writeAtomically(target, file.bytes);
      written.push(target);
    }
    signal.throwIfAborted();
  } catch (error) {
    try { await discard(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], "Shard export and cleanup failed"); }
    throw error;
  }
  return { code, completedCount: verified.completedCount, discard };
}
