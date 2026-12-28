/** Which identity does one stored row carry, and which of a ledger's admitted contracts accepts its cells? */
import { RowIdentitySchema, SchemaVersionSchema } from "@idhazh/common-contracts";
import type { FileEnvelope, RowIdentity } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { LedgerAdmission, LedgerMigrationFile } from "./declare-ledger-admission";
import { listDeclaredColumns } from "./list-declared-columns";
import { rawRowMatchesWriter } from "./row-identity";

export const IDENTITY_COLUMNS: readonly string[] = Object.keys(RowIdentitySchema.shape);
const IDENTITY_SET: ReadonlySet<string> = new Set(IDENTITY_COLUMNS);
const MAX_FACTS = 5;

export type StoredRowAdmission<Row extends object> =
  | Readonly<{ ok: true; identity: RowIdentity; row: Row; contractIndex: number }>
  | Readonly<{ ok: false; reason: "identity-mismatch" | "row-refused"; facts: readonly string[] }>;

const refused = (reason: "identity-mismatch" | "row-refused", ...facts: string[]) => ({ ok: false, reason, facts }) as const;

/** Validator codes and names this contract declares; never a value, and never a key the file introduced. */
function factsOf(error: z.ZodError, declared: ReadonlySet<string>): string[] {
  return error.issues.slice(0, MAX_FACTS).map(issue => {
    const head = issue.path[0];
    return `${typeof head === "string" && declared.has(head) ? head : "row"}: ${issue.code}`;
  });
}

export function admitStoredLedgerRow<Row extends object>(
  cells: Readonly<Record<string, unknown>>,
  context: Readonly<{ ledger: string; envelope: FileEnvelope; admission: LedgerAdmission<Row> }>,
): StoredRowAdmission<Row> {
  const { ledger, envelope, admission } = context;
  const parsedIdentity = RowIdentitySchema.safeParse(Object.fromEntries(IDENTITY_COLUMNS.map(name => [name, cells[name]])));
  if (!parsedIdentity.success) return refused("identity-mismatch", ...factsOf(parsedIdentity.error, IDENTITY_SET));
  const identity = parsedIdentity.data;
  if (identity.ledger !== ledger) return refused("identity-mismatch", "ledger");
  if (!(identity.covers === envelope.covers
    || (envelope.tier === "compact" && identity.covers.startsWith(`${envelope.covers}-`)))) {
    return refused("identity-mismatch", "covers");
  }
  if (envelope.tier === "raw" && !rawRowMatchesWriter(identity, envelope.identity, envelope.unit_id)) {
    return refused("identity-mismatch", "writer");
  }
  const recorded = cells.version;
  if (typeof recorded === "string" && SchemaVersionSchema.safeParse(recorded).success
    && recorded > envelope.row_schema_version) {
    return refused("row-refused", "version: newer than its file");
  }
  const file: LedgerMigrationFile = {
    schemaVersion: envelope.row_schema_version, envelopeVersion: envelope.version, tier: envelope.tier,
  };
  let migrated: Record<string, unknown>;
  try {
    migrated = admission.migrate?.apply?.(cells, file) ?? { ...cells };
  } catch {
    return refused("row-refused", "migration: refused");
  }
  if (!admission.keepRecordedVersion && Object.hasOwn(migrated, "version")) {
    migrated = { ...migrated, version: envelope.row_schema_version };
  }
  if (admission.cellsComplete?.(migrated) === false) return refused("row-refused", "cells: incomplete");
  const admitted = (row: Row, contractIndex: number): StoredRowAdmission<Row> =>
    admission.rowBelongs?.(row, identity, envelope) === false
      ? refused("identity-mismatch", "belongs")
      : { ok: true, identity, row, contractIndex };
  if (admission.admitRow !== undefined) {
    const declared = listDeclaredColumns(admission.contracts[0].schema);
    const input = Object.fromEntries(
      Object.entries(migrated).filter(([name]) => !IDENTITY_SET.has(name) || declared.has(name)),
    );
    let row: Row;
    try {
      row = admission.admitRow(input, identity);
    } catch {
      return refused("row-refused", "admission: refused");
    }
    return admitted(row, 0);
  }
  let firstFacts: string[] = [];
  for (const [index, contract] of admission.contracts.entries()) {
    const declared = listDeclaredColumns(contract.schema);
    const input = Object.fromEntries(
      Object.entries(migrated).filter(([name]) => !IDENTITY_SET.has(name) || declared.has(name)),
    );
    try {
      const parsed = contract.schema.safeParse(input);
      if (parsed.success) return admitted(parsed.data, index);
      if (index === 0) firstFacts = factsOf(parsed.error, declared);
    } catch {
      if (index === 0) firstFacts = ["contract: threw"];
    }
  }
  return refused("row-refused", ...firstFacts);
}
