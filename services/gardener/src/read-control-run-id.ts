/** Is a control run id the workflow's own: a real UTC day, and this run's id after it? */
import { AccountingDaySchema, RunIdSchema } from "@idhazh/common-contracts";

/**
 * The control run id the workflow minted, `<UTC day>-<run id>`, or an error when it is anything else. The day is a real one,
 * because the evidence of the run is dated by it and never by the clock, and the id after it is this run's own, so a job
 * cannot be pointed at the evidence of another run.
 */
export function readControlRunId(text: string, runId: string): string {
  const id = RunIdSchema.parse(text);
  AccountingDaySchema.parse(id.slice(0, 10));
  if (!id.endsWith(`-${runId}`)) throw new Error("The control run id is not this run's");
  return id;
}
