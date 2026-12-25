/** Strict process command for retained Python operator ledger readers. */
import { DateStampSchema, LedgerNameSchema, PrivatePathSchema } from "@idhazh/common-contracts";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { readOperatorLedgerDays, readOperatorLedgerHistory } from "./read-operator-ledger";

const Version = "2026-12-25";
const NativeRefusalMaxChars = 512;
const CheckoutRoot = fileURLToPath(new URL("../../..", import.meta.url));
const CommandPath = PrivatePathSchema.parse(
  relative(CheckoutRoot, fileURLToPath(import.meta.url)).replaceAll("\\", "/"),
);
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

function formatNativeRefusal(error: unknown): string {
  let detail: string;
  if (error instanceof z.ZodError) {
    const paths = [...new Set(error.issues.map(issue =>
      issue.path.map(String).join(".") || "<root>"))];
    detail = paths.length === 0
      ? "invalid request or response contract"
      : `invalid request or response contract at ${paths.join(", ")}`;
  } else if (error instanceof Error) {
    detail = `${error.name}: ${error.message}`;
  } else {
    detail = "unknown native refusal";
  }
  const line = `${CommandPath}: operator ledger command refused: ${detail}`
    .replace(/[^\x20-\x7e]+/g, " ")
    .replace(/ +/g, " ");
  return line.length <= NativeRefusalMaxChars
    ? line
    : `${line.slice(0, NativeRefusalMaxChars - 3)}...`;
}

if (import.meta.main) {
  try {
    const raw = await Bun.stdin.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("operator ledger command input is not JSON");
    }
    process.stdout.write(`${JSON.stringify(await runOperatorLedgerCommand(parsed))}\n`);
  } catch (error) {
    process.stderr.write(`${formatNativeRefusal(error)}\n`);
    process.exitCode = 1;
  }
}
