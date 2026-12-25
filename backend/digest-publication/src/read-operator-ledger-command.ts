/** Strict process command for retained Python operator ledger readers. */
import { DateStampSchema, LedgerNameSchema } from "@idhazh/common-contracts";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { resolve } from "node:path";
import { z } from "zod";
import { readOperatorLedgerDays, readOperatorLedgerHistory } from "./read-operator-ledger";

const Version = "2026-12-25";
const RootSchema = PrivatePathSchema;
const ReadDaysSchema = z.strictObject({
  version: z.literal(Version),
  operation: z.literal("read-days"),
  state_root: RootSchema,
  config_root: RootSchema,
  ledger: LedgerNameSchema,
  days: z.array(DateStampSchema),
  packed_only: z.boolean(),
});
const ReadHistorySchema = z.strictObject({
  version: z.literal(Version),
  operation: z.literal("read-history"),
  state_root: RootSchema,
  config_root: RootSchema,
  ledger: LedgerNameSchema,
});
const RequestSchema = z.discriminatedUnion("operation", [ReadDaysSchema, ReadHistorySchema]);
const WarningSchema = z.strictObject({
  ledger: LedgerNameSchema,
  date: DateStampSchema.nullable(),
  path: z.string(),
  kind: z.enum(["index", "index-missing", "raw", "compact", "lost", "settled-cell"]),
  cell: z.string().optional(),
});
const ResultSchema = z.strictObject({
  version: z.literal(Version),
  operation: z.enum(["read-days", "read-history"]),
  ledger: LedgerNameSchema,
  complete: z.boolean(),
  rows: z.array(z.record(z.string(), z.unknown())),
  warnings: z.array(WarningSchema),
});

export async function runOperatorLedgerCommand(raw: unknown) {
  const request = RequestSchema.parse(raw);
  const stateRoot = resolve(process.cwd(), request.state_root);
  const configRoot = resolve(process.cwd(), request.config_root);
  const read = request.operation === "read-days"
    ? await readOperatorLedgerDays({
      stateRoot, configRoot,
      ledger: request.ledger, dates: request.days, packedOnly: request.packed_only,
    })
    : await readOperatorLedgerHistory({
      stateRoot, configRoot, ledger: request.ledger,
    });
  return ResultSchema.parse({
    version: Version,
    operation: request.operation,
    ledger: request.ledger,
    complete: read.complete,
    rows: read.rows,
    warnings: read.warnings,
  });
}

if (import.meta.main) {
  const raw = await Bun.stdin.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("operator ledger command input is not JSON");
  }
  process.stdout.write(`${JSON.stringify(await runOperatorLedgerCommand(parsed))}\n`);
}
