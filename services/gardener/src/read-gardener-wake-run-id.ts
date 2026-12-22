/** Is this text the id of this workflow run's wake: a real UTC day, then this run's own id? */
import { AccountingDaySchema, RunIdSchema } from "@idhazh/common-contracts";

/**
 * The wake's id is the workflow's `<UTC day>-<run id>`: a real day, and this run's own id after it. Throws, with no
 * text of what it read, for anything else.
 */
export function readGardenerWakeRunId(text: string, runId: string): string {
  const id = RunIdSchema.parse(text);
  AccountingDaySchema.parse(id.slice(0, 10));
  if (!id.endsWith(`-${runId}`)) throw new Error("The wake's run id is not this run's");
  return id;
}
