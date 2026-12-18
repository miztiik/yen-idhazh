/** Export TypeScript UniEval wire JSON Schemas and vocabularies for cross-language parity checks. */
import { readFileSync } from "node:fs";
import { z } from "../../../tools/summary-eval/node_modules/zod";
import {
  SummaryEvaluatorApiHealthSchema,
  SummaryEvaluatorServerEventSchema,
  UNIEVAL_DIMENSIONS,
  UNIEVAL_ERROR_POLICIES,
  UnievalErrorCodeSchema,
  UnievalHealthErrorCodeSchema,
  UnievalHealthSchema,
  UnievalRequestSchema,
  UnievalResultSchema,
} from "../../../tools/summary-eval/src/contracts/unieval-wire.schema";

const event: unknown = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(`${JSON.stringify({
  dimensions: UNIEVAL_DIMENSIONS,
  errorCodes: UnievalErrorCodeSchema.options,
  healthErrorCodes: UnievalHealthErrorCodeSchema.options,
  errorMessages: Object.fromEntries(
    Object.entries(UNIEVAL_ERROR_POLICIES).map(([code, policy]) => [code, policy.message]),
  ),
  httpStatuses: Object.fromEntries(
    Object.entries(UNIEVAL_ERROR_POLICIES).map(([code, policy]) => [code, policy.httpStatus]),
  ),
  acceptsEvent: SummaryEvaluatorServerEventSchema.safeParse(event).success,
  acceptsNonUtcEvent: SummaryEvaluatorServerEventSchema.safeParse({
    ...SummaryEvaluatorServerEventSchema.parse(event),
    time: "2026-12-17T01:00:00+01:00",
  }).success,
  schemas: {
    UnievalRequest: z.toJSONSchema(UnievalRequestSchema, { io: "input" }),
    UnievalResult: z.toJSONSchema(UnievalResultSchema),
    UnievalHealth: z.toJSONSchema(UnievalHealthSchema),
    ApiHealth: z.toJSONSchema(SummaryEvaluatorApiHealthSchema),
    ServerEvent: z.toJSONSchema(SummaryEvaluatorServerEventSchema),
  },
})}\n`);
