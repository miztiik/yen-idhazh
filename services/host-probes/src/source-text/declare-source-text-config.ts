/** Which bounds does the source-text API keep, and how long does a caller wait for one answer? */
import { constants } from "node:buffer";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";

export const SourceTextConfigSchema = z.strictObject({
  max_request_bytes: PositiveCountSchema.max(constants.MAX_LENGTH - 1)
    .describe("Largest JSON request body any source-text operation reads; it must exceed the largest text the pipeline cleans once JSON escaping has grown it."),
  request_timeout_seconds: PositiveCountSchema.max(3600)
    .describe("How long a caller waits for one source-text answer before it counts the call as failed."),
});

export type SourceTextConfig = z.infer<typeof SourceTextConfigSchema>;
