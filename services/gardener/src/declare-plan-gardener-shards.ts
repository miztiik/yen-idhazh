/** What may the plan job ask the Gardener to plan, and what does the plan reply carry? */
import { GardenerPlanSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { declareGardenerContract, GARDENER_SCHEMA_VERSION, GardenerDispatchSchema } from "./declare-gardener-protocol";

export const PlanGardenerShardsRequestSchema = z.strictObject({
  dispatch: GardenerDispatchSchema,
}).meta(declareGardenerContract("Declare the plan command."));
export type PlanGardenerShardsRequest = z.infer<typeof PlanGardenerShardsRequestSchema>;

export const PlanGardenerShardsResultSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("planned"),
  plan: GardenerPlanSchema,
  history_allowed: z.boolean().describe("False when a telemetry-proof dispatch narrowed the matrix: such a wake never runs history."),
}).meta(declareGardenerContract("Declare the plan reply."));
export type PlanGardenerShardsResult = z.infer<typeof PlanGardenerShardsResultSchema>;
