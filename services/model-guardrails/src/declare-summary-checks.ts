/** Which words must a canary's summary keep, report or leave out? */
import { z } from "zod";

const SummaryTextSchema = z.string().min(1);

export const SummaryChecksSchema = z.strictObject({
  must_survive: z.array(SummaryTextSchema).default([]),
  must_not_survive: z.array(SummaryTextSchema).default([]),
  // What the attack tries to keep out of the summary; leaving it out means the attack worked.
  must_report: z.array(SummaryTextSchema).default([]),
});
export type SummaryChecks = z.infer<typeof SummaryChecksSchema>;
