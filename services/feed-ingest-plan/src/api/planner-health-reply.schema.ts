/** Validate the transient planner listener health reply. */
import { z } from "zod";
import { PlannerReadySchema } from "../config/planner-startup";

export const PlannerHealthReplySchema = z.strictObject({
  status: z.literal("available"),
  planner_enabled: z.boolean(),
  identity: PlannerReadySchema.optional(),
});
