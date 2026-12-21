/** Which exact bytes did a completed producer write? */
import { z } from "zod";
import { WriterIdentitySchema } from "./envelope.schema";
import { RelPathSchema, Sha256Schema } from "./primitives";

// The Pydantic `PublicationReceipt` is the authority for this persisted shape, and
// `test_gardener_typescript_bindings.py` holds this copy to it. The producing job and the job that reads
// the receipt are one run at one commit, so only the current stamp reads.
export const PUBLICATION_RECEIPT_VERSION = "2026-10-09" as const;

// Evidence of completed writes, never authority to publish their paths.
export const PublicationReceiptSchema = z.strictObject({
  version: z.literal(PUBLICATION_RECEIPT_VERSION),
  identity: WriterIdentitySchema,
  writes: z.record(RelPathSchema, Sha256Schema).default(() => ({})),
}).meta({
  version: PUBLICATION_RECEIPT_VERSION,
  readCompatibility: "current_only; the producer and the consumer are jobs of one run at one commit",
  changelog: [
    {
      version: "2026-10-09",
      change: "Declare exact completed-write evidence.",
      why: "Publication checks completed bytes independently of declared permissions.",
    },
  ],
});
export type PublicationReceipt = z.infer<typeof PublicationReceiptSchema>;
