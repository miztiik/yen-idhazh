/** Bind the native corpus observation to the existing Python-owned ledger fields. */
import { z } from "zod";
import {
  AccountingDaySchema, PositiveCountSchema, RunIdSchema, corpusReceiptContract,
} from "@idhazh/common-contracts";
import type { CorpusReceiptRow } from "@idhazh/common-contracts";
import type { CorpusObservation } from "./declare-corpus-contracts";

export const CORPUS_LEDGER = "harvest-corpus-runs";
export const corpusAttemptProjection = {
  schema: z.strictObject({ run_id: RunIdSchema, attempt: PositiveCountSchema, date: AccountingDaySchema }),
  schemaVersion: corpusReceiptContract.schemaVersion,
  projectedFields: ["run_id", "attempt", "date"],
};

export function corpusReceiptRow(observation: CorpusObservation, status: CorpusReceiptRow["status"]): CorpusReceiptRow {
  const { git_sha: _revision, ...values } = observation;
  return corpusReceiptContract.schema.parse({
    ...values, version: corpusReceiptContract.schemaVersion, status, date: observation.observed_at_utc.slice(0, 10),
  });
}
