/** What does the reply to the history job's due check carry? */
import { DateStampSchema, PositiveCountSchema, TaskLifecycleStatusSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { declareGardenerContract, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";

// The keys after `status` are the answer's own, in the order the step-output lines print them. The check takes no request.
export const GetMainHistorySquashDueResultSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("checked"),
  due: z.boolean(),
  keep_days: PositiveCountSchema,
  today: DateStampSchema.describe("The wake's UTC day, which every age is counted from."),
  boundary: DateStampSchema.describe("The UTC day the cut falls on, `keep_days` before `today`."),
  last_run: DateStampSchema.nullable().describe("The UTC day the squash last ran, or null when it never ran."),
  lifecycle_status: TaskLifecycleStatusSchema,
}).meta(declareGardenerContract("Declare the history check's reply."));
export type GetMainHistorySquashDueResult = z.infer<typeof GetMainHistorySquashDueResultSchema>;
