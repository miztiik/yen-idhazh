/** Bind the native corpus observation to the existing Python-owned ledger fields. */
import { z } from "zod";
import { AccountingDaySchema, PositiveCountSchema, RunIdSchema } from "@idhazh/common-contracts";
import { CORPUS_VERSION, CorpusObservationSchema } from "@idhazh/harvest-corpus/contracts";
import type { CorpusObservation } from "@idhazh/harvest-corpus/contracts";

export const CORPUS_LEDGER = "harvest-corpus-runs";
const { git_sha: _sourceRevision, ...fields } = CorpusObservationSchema.shape;
const outcomes = fields.status.options.filter(status => status !== "prepared");
const receiptSchema = z.strictObject({
  ...fields, run_id: RunIdSchema, date: AccountingDaySchema,
  status: z.enum([...outcomes, "applied"]),
});
type Receipt = z.infer<typeof receiptSchema>;

export const corpusReceiptContract = { schema: receiptSchema, schemaVersion: CORPUS_VERSION };
export const corpusAttemptProjection = {
  schema: z.strictObject({ run_id: RunIdSchema, attempt: PositiveCountSchema, date: AccountingDaySchema }),
  schemaVersion: CORPUS_VERSION,
  projectedFields: ["run_id", "attempt", "date"],
};

export function corpusReceiptRow(observation: CorpusObservation, status: Receipt["status"]): Receipt {
  const { git_sha: _revision, ...values } = observation;
  return receiptSchema.parse({ ...values, status, date: observation.observed_at_utc.slice(0, 10) });
}
