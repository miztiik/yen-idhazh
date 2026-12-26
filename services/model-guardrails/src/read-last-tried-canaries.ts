/** When was each canary last tried within the lookback, and which already have a result today? */
import { z } from "zod";
import { CanaryRunRowSchema, hasCanaryResult } from "@idhazh/common-contracts";
import { openCouncilLedgerReader } from "@idhazh/ledger-file-writer";

const DAY_MS = 86_400_000;
const TriedRowSchema = z.object({
  date: CanaryRunRowSchema.shape.date,
  canary_id: CanaryRunRowSchema.shape.canary_id,
  run_id: CanaryRunRowSchema.shape.run_id,
  recorded_at: CanaryRunRowSchema.shape.recorded_at,
  stage_outcome: CanaryRunRowSchema.shape.stage_outcome,
  failure_code: CanaryRunRowSchema.shape.failure_code,
});

/** The run's UTC day and the days before it, newest first: a fixed-size read. */
export function lookbackDays(date: string, days: number): string[] {
  const end = Date.parse(`${date}T00:00:00Z`);
  return Array.from({ length: days }, (_, back) => new Date(end - back * DAY_MS).toISOString().slice(0, 10));
}

/**
 * The run's own rows are ignored so a retry of the same run sees the ledger the first attempt saw and
 * picks the same canaries. Each root is read through the day, month or year pack that holds the day.
 */
export async function readLastTriedCanaries(input: {
  configRoot: string;
  readRoots: readonly string[];
  days: readonly string[];
  runId: string;
  poolIds: ReadonlySet<string>;
}): Promise<{ lastTriedAt: Map<string, string>; covered: Set<string>; complete: boolean }> {
  const lastTriedAt = new Map<string, string>();
  const covered = new Set<string>();
  const today = input.runId.slice(0, 10);
  let complete = true;
  for (const root of input.readRoots) {
    const read = openCouncilLedgerReader(".", input.configRoot, root);
    const result = await read("canary-runs", input.days);
    if (!result.complete) complete = false;
    for (const { row } of result.rows) {
      const tried = TriedRowSchema.parse(row);
      if (tried.run_id === input.runId || !input.poolIds.has(tried.canary_id)) continue;
      const known = lastTriedAt.get(tried.canary_id);
      if (known === undefined || known < tried.recorded_at) lastTriedAt.set(tried.canary_id, tried.recorded_at);
      if (tried.date === today && hasCanaryResult(tried)) covered.add(tried.canary_id);
    }
  }
  return { lastTriedAt, covered, complete };
}
