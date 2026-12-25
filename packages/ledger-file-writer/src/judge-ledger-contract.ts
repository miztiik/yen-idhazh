/** Describe or admit rows for exactly the two native judge ledgers, without rendering files. */
import { z } from "zod";
import { DateStampSchema, RunIdSchema } from "@idhazh/common-contracts";
import { SimilarityPairRowSchema, PAIR_ROW_VERSION, PAIR_ROW_SCHEMA_STEM } from "@idhazh/common-contracts/similarity-judge/pair-row";
import {
  SimilarityThresholdStoredRowSchema, THRESHOLD_ROW_VERSION, THRESHOLD_ROW_SCHEMA_STEM,
} from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { admitSimilarityJudgeRow } from "@idhazh/common-contracts/similarity-judge/admit-row";
import { appendIdentityColumns, describeObjectSchema } from "./row-schema";

// Transient command protocol revision, independent of stored row versions.
export const JUDGE_LEDGER_BRIDGE_VERSION = "2026-12-21";
const Ledger = z.enum(["pair-verdicts", "threshold-history"]);
const Context = z.strictObject({
  mode: z.enum(["stored", "write"]), date: DateStampSchema, run_id: RunIdSchema,
  attempt: z.int().positive(),
});
const Request = z.discriminatedUnion("operation", [
  z.strictObject({
    version: z.literal(JUDGE_LEDGER_BRIDGE_VERSION), operation: z.literal("describe"),
    ledger: Ledger, envelope_version: DateStampSchema.optional(),
  }),
  z.strictObject({
    version: z.literal(JUDGE_LEDGER_BRIDGE_VERSION), operation: z.literal("admit"),
    ledger: Ledger,
    rows: z.array(z.strictObject({ row: z.record(z.string(), z.unknown()), context: Context })),
  }),
]);

export function similarityJudgeLedgerContract(ledger: string) {
  if (ledger === "pair-verdicts") {
    return { ledger, schema: SimilarityPairRowSchema, schemaVersion: PAIR_ROW_VERSION,
      schemaStem: PAIR_ROW_SCHEMA_STEM, settleKey: ["date", "run_id", "work_part_index", "pair_key"] } as const;
  }
  if (ledger === "threshold-history") {
    return { ledger, schema: SimilarityThresholdStoredRowSchema, schemaVersion: THRESHOLD_ROW_VERSION,
      schemaStem: THRESHOLD_ROW_SCHEMA_STEM, settleKey: ["date", "run_id"] } as const;
  }
  return undefined;
}

export function judgeLedgerContract(value: unknown) {
  const request = Request.parse(value);
  const base = { version: JUDGE_LEDGER_BRIDGE_VERSION, ledger: request.ledger };
  if (request.operation === "admit") {
    return {
      ...base, operation: request.operation,
      rows: request.rows.map(({ row, context }) => admitSimilarityJudgeRow(request.ledger, row, context)),
    };
  }
  const contract = similarityJudgeLedgerContract(request.ledger)!;
  const { root, fields } = describeObjectSchema(contract.schema);
  return {
    ...base, operation: request.operation,
    schema_stem: contract.schemaStem,
    schema_version: contract.schemaVersion,
    schema: root, columns: fields, file_columns: appendIdentityColumns(fields, request.envelope_version),
    settle_key: contract.settleKey,
  };
}
