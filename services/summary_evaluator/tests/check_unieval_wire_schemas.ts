/** Export TypeScript UniEval wire JSON Schemas and vocabularies for cross-language parity checks. */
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

process.stdout.write(`${JSON.stringify({
  dimensions: UNIEVAL_DIMENSIONS,
  errorCodes: UnievalErrorCodeSchema.options,
  healthErrorCodes: UnievalHealthErrorCodeSchema.options,
  errorMessages: Object.fromEntries(
    Object.entries(UNIEVAL_ERROR_POLICIES).map(([code, policy]) => [code, policy.message]),
  ),
  schemas: {
    UnievalRequest: z.toJSONSchema(UnievalRequestSchema, { io: "input" }),
    UnievalResult: z.toJSONSchema(UnievalResultSchema),
    UnievalHealth: z.toJSONSchema(UnievalHealthSchema),
    ApiHealth: z.toJSONSchema(SummaryEvaluatorApiHealthSchema),
    ServerEvent: z.toJSONSchema(SummaryEvaluatorServerEventSchema),
  },
})}\n`);
