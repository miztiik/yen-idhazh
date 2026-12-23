/** Does opening a year file and reading it one month at a time give what reading it whole gives, and refuse what that refuses? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RowIdentitySchema } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  appendIdentityColumns, describeObjectSchema, digestRows, openStoredLedgerFile, readStoredLedgerFile,
  StoredLedgerFileRefused, writeCompactLedgerFile,
} from "../src";
import type { LedgerAdmission } from "../src";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

const RowSchema = z.strictObject({ label: z.string() });
type Row = z.infer<typeof RowSchema>;
const contract = { schema: RowSchema, schemaVersion: "2026-10-20" };
const registration = registrationOf("feed-health");
const admission: LedgerAdmission<Row> = { contracts: [contract], keepRecordedVersion: true };
/** Accepts only the labels of January and February, so an April row is refused. */
const januaryAndFebruaryOnly: LedgerAdmission<Row> = {
  contracts: [{ ...contract, schema: z.strictObject({ label: z.string().regex(/^2026-0[12]-/) }) }],
  keepRecordedVersion: true,
};
/** February lies in two row groups, the second of which also holds April; March has no row. */
const GROUPS = [["2026-01-05", "2026-01-20"], ["2026-02-01"], ["2026-02-02", "2026-04-01"]];

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

/** A yearly file from the real writer, one row group per list of days, each row labelled with its day. */
async function writeYear(groups: readonly (readonly string[])[]) {
  const root = await mkdtemp(join(tmpdir(), "stored-ledger-open-"));
  roots.push(root);
  const written = await writeCompactLedgerFile({
    ledger: registration.name, registryEntry: registration, outputRoot: root, writerContext: WRITER, rowContract: contract,
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    period: { tier: "compact", period: "yearly", covers: "2026", builtFrom: groups.length },
    chunks: groups.map((days, group) => ({
      label: `group ${group}`,
      rows: days.map(day => ({ identity: RowIdentitySchema.parse(identityCellsOf(registration, day)), row: { label: day } })),
    })),
  });
  return { root, path: written.file.path, registration };
}

async function refusal(run: () => Promise<unknown>): Promise<StoredLedgerFileRefused> {
  try { await run(); } catch (error) {
    expect(error).toBeInstanceOf(StoredLedgerFileRefused);
    return error as StoredLedgerFileRefused;
  }
  throw new Error("expected the reader to refuse the file");
}

describe("an opened year file", () => {
  test("gives each month the rows a whole read gives for it, from the bytes it holds", async () => {
    const file = await writeYear(GROUPS);
    const { rows, ...facts } = await readStoredLedgerFile({ ...file, admission });
    const { readMonth, ...opened } = await openStoredLedgerFile({ ...file, admission });
    await rm(join(file.root, file.path));

    expect(opened).toEqual(facts);
    expect(opened.rowGroups).toBe(3);
    for (const month of ["2026-01", "2026-02", "2026-03", "2026-04"]) {
      expect(readMonth(month)).toEqual(rows.filter(({ identity }) => identity.covers.startsWith(month)));
    }
    expect(readMonth("2026-02").map(({ row }) => row.label)).toEqual(["2026-02-01", "2026-02-02"]);
    expect(readMonth("2026-03")).toEqual([]);
    expect(() => readMonth("2026-02-01")).toThrow();
  });

  test("holds no row and reads a file of none as empty months", async () => {
    const file = await writeYear([]);
    expect((await readStoredLedgerFile({ ...file, admission })).rows).toEqual([]);
    const opened = await openStoredLedgerFile({ ...file, admission });
    expect(opened.rowGroups).toBe(0);
    expect(opened.readMonth("2026-01")).toEqual([]);
  });

  test("is refused for a row in any month, named by its place in the file", async () => {
    const file = await writeYear(GROUPS);
    for (const read of [readStoredLedgerFile, openStoredLedgerFile]) {
      const refused = await refusal(() => read({ ...file, admission: januaryAndFebruaryOnly }));
      expect(refused.reason).toBe("row-refused");
      expect(refused.facts[0]).toBe("row 4");
    }
  });

  test("names a digest that does not match before a row it would also refuse", async () => {
    const root = await mkdtemp(join(tmpdir(), "stored-ledger-open-"));
    roots.push(root);
    const columns = appendIdentityColumns(describeObjectSchema(RowSchema).fields);
    const original = GROUPS.flat().map(day => ({ ...identityCellsOf(registration, day), label: day }));
    const { path } = await writeStoredFile({
      root, registration, covers: "2026", period: "yearly", rowSchemaVersion: "2026-10-20", columns,
      rows: original.map(cells => (cells.label === "2026-04-01" ? { ...cells, label: "2026-05-01" } : cells)),
      alterFooter: footer => footer.set("content_sha256", digestRows(original, columns)),
      groupRows: GROUPS.map(days => days.length),
    });
    for (const read of [readStoredLedgerFile, openStoredLedgerFile]) {
      expect((await refusal(() => read({ root, path, registration, admission: januaryAndFebruaryOnly }))).reason)
        .toBe("digest-mismatch");
    }
  });
});
