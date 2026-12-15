/** Decode the closed Council event vocabulary without accepting diagnostic prose. */
import { z } from "zod";
import { LedgerNameSchema } from "@idhazh/common-contracts";
import { reportText } from "./read-council-report-proof";
import { ReportInvocation, ReportTenant } from "./council-report-slots";
import type { MatrixCell } from "./council-report-slots";
import { councilExit } from "./write-council-events";
export { councilExit };
const envelope = { at: z.iso.datetime({ precision: 3 }), level: z.enum(["debug", "info", "warning", "error", "critical"]) };
const run_id = ReportInvocation.shape.run_id;
const dates = z.array(z.iso.date());
const count = z.int().nonnegative();
const code = z.literal([0, 1, 2, 3]);
const outcome = z.enum(["completed", "nothing_to_do", "stopped_on_deadline", "failed"]);
export const errorName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128);
export const codePlace = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*:[0-9]+$/).max(256);
const fault = { error: errorName.nullish(), where: codePlace.nullish(), refused_ledger: LedgerNameSchema.nullish() };
const unit = z.strictObject({
  event: z.literal("unit-finished"), ...envelope, ...fault, run_id,
  judge_id: ReportTenant, date: z.iso.date(), work_part_index: count.nullish(), work_part_count: count, outcome,
  evaluation_step: z.enum(["select_judge_work", "evaluate_work_part", "combine_judge_results"]),
}).refine(event => event.refused_ledger == null
  || event.outcome === "failed" && event.evaluation_step === "combine_judge_results")
  .refine(event => event.evaluation_step === "evaluate_work_part"
  ? event.work_part_index != null && event.work_part_index < event.work_part_count
  : event.work_part_index == null);
const terminal = z.strictObject({
  event: z.literal("program-finished"), ...envelope, code,
  program: z.enum(["run-identity", "night-plan", "matrix", "prepare", "shard", "verify-work", "settle", "publish"]),
  label: z.string(), sentence: z.string(),
}).refine(event => event.label === councilExit[event.code].label && event.sentence === councilExit[event.code].sentence);
const publicationScope = {
  ...envelope, run_id, dates, writes: count,
  landing: z.enum(["landed", "already-on-main", "no-changes", "stale", "lost", "integrity-refused", "refused", "preparation-failure"]),
};
const publication = z.strictObject({
  event: z.literal("night-published"), ...publicationScope, code, pushes: count,
});
const observation = z.strictObject({
  event: z.literal("publication-observation"), ...publicationScope,
  landing: publicationScope.landing.or(z.literal("unconfirmed")), code: z.literal(1),
});
const eventSchema = z.discriminatedUnion("event", [
  unit, terminal, publication, observation,
  z.strictObject({ event: z.literal("rows-collected"), ...envelope, date: z.iso.date(), rows: count }),
  z.strictObject({ event: z.literal("run-identified"), ...envelope, run_id }),
  z.strictObject({ event: z.literal("night-planned"), ...envelope, dates, judges: count.nullish(), units: count.nullish() }),
  z.strictObject({ event: z.literal("judge-declared"), ...envelope, judge_id: ReportTenant,
    status: z.enum(["active", "paused", "retired"]), runs_model: z.boolean() }),
  z.strictObject({ event: z.literal("diagnostic"), ...envelope, ...fault, kind: z.enum(["log", "exception", "refusal"]),
    judge_id: ReportTenant.nullish() }),
]);
export type CouncilEvent = z.infer<typeof eventSchema>;
export type Unit = z.infer<typeof unit>;
export type Program = z.infer<typeof terminal>;
export type Publication = z.infer<typeof publication> | z.infer<typeof observation>;

export function readCouncilEvents(bytes: Uint8Array, run: string): CouncilEvent[] {
  return reportText(bytes).replace(/\r?\n$/, "").split(/\r?\n/).map(line => {
    const event = eventSchema.parse(JSON.parse(line));
    if ("run_id" in event && event.run_id !== run) throw new Error("Council event belongs to another run");
    return event;
  });
}

export const unsuccessfulUnit = (event: Unit) => event.outcome === "failed" || event.outcome === "stopped_on_deadline";

type CellEvents = { unit?: Unit; program?: Program; verification?: Program };
export function cellEvents(events: readonly CouncilEvent[], cell: MatrixCell): CellEvents {
  const report: CellEvents = {};
  for (const event of events) {
    if (event.event === "unit-finished" && report.unit === undefined && event.judge_id === cell.tenant
      && event.date === cell.date && event.work_part_index === cell.shard && event.work_part_count === cell.shards
      && event.evaluation_step === "evaluate_work_part") report.unit = event;
    else if (event.event === "program-finished" && event.program === "verify-work" && report.verification === undefined) {
      report.verification = event;
    } else if (event.event === "program-finished" && event.program === "shard" && report.program === undefined) {
      report.program = event;
    } else if (event.event !== "diagnostic") {
      throw new Error("Unexpected or foreign Council judging event");
    }
  }
  if ((report.verification !== undefined && report.verification.code !== 0
      && (report.unit !== undefined || report.program !== undefined))
    || (report.unit !== undefined && report.program?.code === 0 && unsuccessfulUnit(report.unit))) {
    throw new Error("Contradictory Council judging events");
  }
  return report;
}
export type CellOutcome = ReturnType<typeof cellEvents>;
