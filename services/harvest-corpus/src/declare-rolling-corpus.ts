/** Which fields describe a stored article and the current rolling replacement allowance? */
import { RecordedInstantSchema } from "@idhazh/common-contracts";
import { ROLLING_CORPUS_FORMAT, ROLLING_CORPUS_VERSION } from "@idhazh/common-contracts/schemas/rolling-corpus-row";
import { z } from "zod";

// The article row lives in common-contracts for readers outside the harvester; harvest code imports it from here.
export {
  ROLLING_CORPUS_VERSION, RollingCorpusRowSchema, SCORED_CORPUS_ROW_VERSION,
} from "@idhazh/common-contracts/schemas/rolling-corpus-row";
export type { RollingCorpusRow, ScoredCorpusRow } from "@idhazh/common-contracts/schemas/rolling-corpus-row";

export const RotationCreditSchema = z.strictObject({
  version: z.literal(ROLLING_CORPUS_VERSION),
  accounted_at: RecordedInstantSchema,
  available: z.number().nonnegative(),
}).meta(ROLLING_CORPUS_FORMAT);
export type RotationCredit = z.infer<typeof RotationCreditSchema>;
