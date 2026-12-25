/** Applies Python ledger row precedence, writer-identity refusal, and read-side identity validation. */
import { CandidateIdSchema, RowIdentitySchema } from "@idhazh/common-contracts";
import type { RowIdentity, WriterIdentity } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { LedgerPeriod } from "./ledger-types";

const WRITER_CELLS = ["unit_id", "run_id", "attempt", "job", "pipeline_name", "task_name", "shard"] as const;
// These raw ledger contracts store the run described by the row, not the filing run.
const SOURCE_RUN_LEDGERS: ReadonlySet<unknown> = new Set<RowIdentity["ledger"]>([
  "summary-quality-evals", "item-health", "run-shards", "pair-verdicts", "threshold-history",
]);

// The writer and the readers share this comparison, so a raw row is refused before it is written.
function listWriterContradictions(
  row: Record<string, unknown>, writer: WriterIdentity, unitId: string,
): string[] {
  const expected = { ...writer, unit_id: unitId };
  return WRITER_CELLS.filter((cell) =>
    !(cell === "run_id" && SOURCE_RUN_LEDGERS.has(row.ledger)) && row[cell] !== expected[cell]);
}

export function rawRowMatchesWriter(
  row: RowIdentity, writer: WriterIdentity, unitId: string,
): boolean {
  // Readers verify the row's ledger and period against the envelope before this comparison.
  return listWriterContradictions(row, writer, unitId).length === 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateStoredIdentity(row: Record<string, unknown>): void {
  const identity = Object.fromEntries(
    Object.keys(RowIdentitySchema.shape).map((key) => [key, row[key]]),
  );
  RowIdentitySchema.parse(identity);
}

export function buildIdentityCells(
  ledger: string,
  covers: string,
  identity: WriterIdentity,
  generatedUnitId: string,
): Record<string, unknown> {
  return {
    ledger,
    covers,
    run_id: identity.run_id,
    attempt: identity.attempt,
    job: identity.job,
    pipeline_name: identity.pipeline_name,
    task_name: identity.task_name,
    shard: identity.shard,
    unit_id: generatedUnitId,
  };
}

export function buildStoredRawRow(
  row: Record<string, unknown>,
  ledger: string,
  covers: string,
  identity: WriterIdentity,
  generatedUnitId: string,
): Record<string, unknown> {
  const stored = { ...buildIdentityCells(ledger, covers, identity, generatedUnitId), ...row };
  const contradicted = [
    ...(stored.ledger === ledger ? [] : ["ledger"]),
    ...(stored.covers === covers ? [] : ["covers"]),
    ...listWriterContradictions({ ...stored, ledger }, identity, generatedUnitId),
  ];
  if (contradicted.length > 0) {
    throw new Error(`ledger row contradicts its writer identity at ${contradicted.join(", ")}`);
  }
  validateStoredIdentity(stored);
  return stored;
}

function isInsidePeriod(day: string, period: Extract<LedgerPeriod, { tier: "compact" }>): boolean {
  return period.period === "daily"
    ? day === period.covers
    : period.period === "monthly"
      ? day.startsWith(`${period.covers}-`)
      : day.startsWith(`${period.covers}-`);
}

export function buildStoredCompactRow<T extends object>(
  input: unknown,
  contract: z.ZodType<T>,
  ledger: string,
  period: Extract<LedgerPeriod, { tier: "compact" }>,
): Record<string, unknown> {
  if (!isObject(input) || !isObject(input.identity)) {
    throw new TypeError("compact rows require a row identity and contract row");
  }
  const identity = RowIdentitySchema.parse(input.identity);
  const row = contract.parse(input.row);
  if (!isObject(row)) throw new TypeError("ledger row contract did not produce an object");
  if (identity.ledger !== ledger || !isInsidePeriod(identity.covers, period)) {
    throw new Error(`compact ${ledger} rows must belong to the requested period`);
  }
  const identityRecord = identity as Record<string, unknown>;
  const rowRecord = row as Record<string, unknown>;
  const stored = { ...identityRecord, ...rowRecord };
  validateStoredIdentity(stored);
  return stored;
}

export const PLANNER_ROW_KEYS: Readonly<Record<string, readonly string[]>> = {
  "discovered-articles": ["url_key"],
  "selected-articles": ["run_id", "attempt", "url_key"],
  "rejected-articles": ["run_id", "attempt", "candidate_id"],
  "feed-health-state": ["run_id", "attempt", "feed_id", "endpoint_key", "date"],
  "plan-runs": ["run_id", "attempt"],
};

export function settlePlannerRows(
  rows: readonly Record<string, unknown>[], ledger: string,
): Record<string, unknown>[] {
  const fields = PLANNER_ROW_KEYS[ledger];
  if (fields === undefined) throw new Error("planner settlement requires a declared planner ledger");
  const kept = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (ledger === "rejected-articles") CandidateIdSchema.parse(row.candidate_id);
    const key = JSON.stringify(fields.map(field => row[field]));
    const incumbent = kept.get(key);
    if (incumbent === undefined) kept.set(key, row);
    else if (ledger === "discovered-articles") {
      if (Date.parse(String(row.first_seen_at)) < Date.parse(String(incumbent.first_seen_at))) kept.set(key, row);
    } else if (JSON.stringify(incumbent) !== JSON.stringify(row)) {
      throw new Error(`conflicting duplicate ${ledger} record`);
    }
  }
  return [...kept.values()];
}

export function buildPlannerCompactRow<T extends object>(
  input: unknown, contract: z.ZodType<T>, period: Extract<LedgerPeriod, { tier: "compact" }>,
): Record<string, unknown> {
  const row = contract.parse(input);
  if (!isObject(row) || typeof row.date !== "string" || !isInsidePeriod(row.date, period)) {
    throw new Error("planner compact row must belong to the requested UTC period");
  }
  return row;
}
