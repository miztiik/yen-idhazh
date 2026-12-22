/** Does the stored-row reader return what a file holds, in any layout it was written in, and refuse everything else? */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Float64, Int64, Table, vectorFromArray } from "apache-arrow";
import { z } from "zod";
import {
  appendIdentityColumns, describeObjectSchema, digestRows, inspectStoredLedgerFile, persistLedger, readStoredLedgerFile,
  StoredLedgerFileRefused,
} from "../src";
import type { LedgerAdmission, LedgerRegistration, StoredLedgerFileRefusal } from "../src";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

const DAY = "2026-10-21";
const VERSIONS = ["2026-10-11", "2026-10-20"] as const;
const shared = {
  version: z.enum(VERSIONS), date: z.string(), label: z.string(), score: z.number().nullable().default(null),
};
const CurrentSchema = z.strictObject({ ...shared, note: z.string().nullable().default(null) });
const OlderSchema = z.strictObject({ ...shared, legacy_note: z.string().nullable().default(null) });
type Current = z.infer<typeof CurrentSchema>;
const current = { schema: CurrentSchema, schemaVersion: "2026-10-20" };
const older = { schema: OlderSchema, schemaVersion: "2026-10-11" };
const admission: LedgerAdmission<Current> = { contracts: [current], keepRecordedVersion: true };
const settings = { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "zstd" as const };

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "stored-ledger-reader-"));
  roots.push(root);
  return root;
}
async function refusal(run: () => Promise<unknown>): Promise<StoredLedgerFileRefused> {
  try { await run(); } catch (error) {
    expect(error).toBeInstanceOf(StoredLedgerFileRefused);
    return error as StoredLedgerFileRefused;
  }
  throw new Error("expected the reader to refuse the file");
}
const row = (cells: Partial<Current> = {}): Current =>
  ({ version: "2026-10-20", date: DAY, label: "Caf\u00e9", score: 1.5, note: null, ...cells });
const olderColumns = () => appendIdentityColumns(describeObjectSchema(OlderSchema).fields);
const currentColumns = () => appendIdentityColumns(describeObjectSchema(CurrentSchema).fields);

describe("a file the real writer wrote", () => {
  test("returns its rows, identities and verified facts, and a rewrite from them keeps every cell", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const rows = [row(), row({ label: "second", score: null, note: "kept" })];
    const written = await persistLedger({
      ledger: "feed-health", rowContract: current, outputRoot: root, writerContext: WRITER,
      registryEntry: registration, ledgerSettings: settings, period: { tier: "raw", covers: DAY }, rows,
    });
    const path = written.files[0]!.path;
    const file = await readStoredLedgerFile({ root, path, registration, admission });

    expect(file.rows.map(held => held.row)).toEqual(rows);
    expect(file.rows[0]!.identity).toMatchObject({
      ledger: "feed-health", covers: DAY, run_id: WRITER.run_id, attempt: 1, shard: 0, unit_id: written.files[0]!.unit_id,
    });
    expect(file.contentSha256).toBe(written.files[0]!.content_sha256);
    expect(file.fileSha256).toBe(createHash("sha256").update(await readFile(join(root, path))).digest("hex"));
    expect(file).toMatchObject({ tier: "raw", period: null, covers: DAY, rowGroups: 1, migrated: false });
    expect(file.columns).toEqual(expect.arrayContaining(["label", "unit_id"]));

    const packed = await persistLedger({
      ledger: "feed-health", rowContract: current, outputRoot: root, writerContext: WRITER,
      registryEntry: registration, ledgerSettings: settings,
      period: { tier: "compact", period: "daily", covers: DAY, builtFrom: 1 }, rows: file.rows,
    });
    const repacked = await readStoredLedgerFile({ root, path: packed.files[0]!.path, registration, admission });
    expect(repacked).toMatchObject({ tier: "compact", period: "daily", covers: DAY, migrated: false });
    expect(repacked.rows).toEqual(file.rows);
  });
});

describe("an older layout", () => {
  const olderRow = { version: "2026-10-11", date: DAY, label: "Caf\u00e9", score: 1.5, legacy_note: "retired" };
  const writeOlder = (root: string, registration: LedgerRegistration) => writeStoredFile({
    root, registration, covers: DAY, period: "daily", rowSchemaVersion: "2026-10-11", columns: olderColumns(),
    rows: [{ ...identityCellsOf(registration, DAY), ...olderRow }],
  });

  test("is read by column name once its migration names the retired cell", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeOlder(root, registration);
    const migrating: LedgerAdmission<Current> = {
      ...admission,
      migrate: {
        retired: ["legacy_note"],
        apply: cells => Object.fromEntries(Object.entries(cells).filter(([name]) => name !== "legacy_note")),
      },
    };
    const file = await readStoredLedgerFile({ root, path, registration, admission: migrating });
    expect(file.rows[0]!.row).toEqual(row({ version: "2026-10-11" }));
    expect(file).toMatchObject({ migrated: true, rowGroups: 1, period: "daily" });
    expect(file.columns).toContain("legacy_note");
  });

  test("is read through an accepted older contract when the current one cannot parse it", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeOlder(root, registration);
    const twoContracts: LedgerAdmission<object> = { contracts: [current, older], keepRecordedVersion: true };
    const file = await readStoredLedgerFile({ root, path, registration, admission: twoContracts });
    expect(file.rows[0]!.row).toEqual(olderRow);
    expect(file.migrated).toBe(true);
  });

  test("is refused when a column is neither declared nor named, without repeating the column", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeOlder(root, registration);
    const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission }));
    expect(refused.reason).toBe("unknown-column");
    expect(`${refused.message} ${refused.facts.join(" ")}`).not.toContain("legacy_note");
  });

  test("is still inspected from its footer alone, which names its envelope and digest without decoding a row", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeOlder(root, registration);

    const inspected = await inspectStoredLedgerFile({ root, path, registration, maxSchemaVersion: current.schemaVersion });

    expect(inspected.envelope).toMatchObject({ ledger: "feed-health", tier: "compact", period: "daily", covers: DAY });
    expect(inspected.location).toMatchObject({ tier: "compact", period: "daily", covers: DAY });
    expect(inspected.fileSha256).toBe(createHash("sha256").update(await readFile(join(root, path))).digest("hex"));
  });
});

describe("hybrid rows", () => {
  async function writeHybrid(root: string, registration: LedgerRegistration, fileStamp: string, rowVersion: string) {
    const rows = [{ ...identityCellsOf(registration, DAY), ...row({ version: rowVersion as Current["version"] }) }];
    return writeStoredFile({
      root, registration, covers: DAY, period: "daily", rowSchemaVersion: fileStamp, columns: currentColumns(), rows,
    });
  }

  test("keep the version they were recorded under, or read as their file's when the ledger says so", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeHybrid(root, registration, "2026-10-20", "2026-10-11");
    const kept = await readStoredLedgerFile({ root, path, registration, admission });
    expect(kept.rows[0]!.row.version).toBe("2026-10-11");
    const restamped = await readStoredLedgerFile({
      root, path, registration, admission: { ...admission, keepRecordedVersion: false },
    });
    expect(restamped.rows[0]!.row.version).toBe("2026-10-20");
  });

  test("are refused when a row claims a version newer than its file", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeHybrid(root, registration, "2026-10-11", "2026-10-20");
    const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission }));
    expect(refused.reason).toBe("row-refused");
    expect(refused.facts).toContain("row 0");
  });
});

describe("a file that disagrees with itself", () => {
  const rowsOf = (registration: LedgerRegistration) => [{ ...identityCellsOf(registration, DAY), ...row() }];

  test("is refused when a row's cells no longer match the footer digest", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const columns = currentColumns();
    const original = rowsOf(registration);
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, rowSchemaVersion: "2026-10-20", columns,
      rows: original.map(cells => ({ ...cells, label: "tampered" })),
      alterFooter: footer => footer.set("content_sha256", digestRows(original, columns)),
    });
    expect((await refusal(() => readStoredLedgerFile({ root, path, registration, admission }))).reason)
      .toBe("digest-mismatch");
  });

  const footerLies: [string, string, StoredLedgerFileRefusal][] = [
    ["covers", "2026-10-22", "location-mismatch"],
    ["ledger", "published", "envelope-mismatch"],
    ["unit_id", "00000000-0000-5000-8000-000000000000", "envelope-mismatch"],
    ["schema_version", "2099-01-01", "schema-too-new"],
  ];
  test.each(footerLies)("is refused when its footer names another %s", async (key, value, reason) => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, rowSchemaVersion: "2026-10-20", columns: currentColumns(), rows: rowsOf(registration),
      alterFooter: footer => footer.set(key, value),
    });
    expect((await refusal(() => readStoredLedgerFile({ root, path, registration, admission }))).reason).toBe(reason);
  });

  test("is refused when a raw row's run differs from its writer, except for ledgers that store the run a row describes", async () => {
    const root = await scratch();
    for (const [ledger, outcome] of [["feed-health", "identity-mismatch"], ["item-health", "read"]] as const) {
      const registration = registrationOf(ledger);
      const rows = [{ ...identityCellsOf(registration, DAY), run_id: "2026-10-20-9", ...row() }];
      const { path } = await writeStoredFile({
        root, registration, covers: DAY, rowSchemaVersion: "2026-10-20", columns: currentColumns(), rows,
      });
      const read = () => readStoredLedgerFile({ root, path, registration, admission });
      if (outcome === "read") expect((await read()).rows[0]!.identity.run_id).toBe("2026-10-20-9");
      else expect((await refusal(read)).reason).toBe(outcome);
    }
  });

  test("is refused when a number cannot be read back exactly, whatever its footer digest says", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const NumbersSchema = z.strictObject({ date: z.string(), big: z.int(), ratio: z.number() });
    const contract = { schema: NumbersSchema, schemaVersion: "2026-10-20" };
    const columns = appendIdentityColumns(describeObjectSchema(NumbersSchema).fields);
    const rows = [{ ...identityCellsOf(registration, DAY), date: DAY, big: 1, ratio: 0.5 }];
    const unreadable: Table[] = [
      new Table({ big: vectorFromArray([2n ** 53n + 1n], new Int64()) }),
      new Table({ ratio: vectorFromArray([Number.NaN], new Float64()) }),
    ];
    for (const patched of unreadable) {
      const { path } = await writeStoredFile({
        root, registration, covers: DAY, rowSchemaVersion: "2026-10-20", columns, rows,
        alterTable: table => table.assign(patched),
      });
      const refused = await refusal(() => readStoredLedgerFile({
        root, path, registration, admission: { contracts: [contract], keepRecordedVersion: true },
      }));
      expect(refused.reason).toBe("unsafe-number");
    }
  });

  test("never repeats a cell it refuses", async () => {
    const root = await scratch();
    const registration = registrationOf("feed-health");
    const TextScoreSchema = z.strictObject({ ...shared, score: z.string() });
    const columns = appendIdentityColumns(describeObjectSchema(TextScoreSchema).fields);
    const rows = [{
      ...identityCellsOf(registration, DAY), version: "2026-10-20", date: DAY, label: "kept", score: "SECRET-CELL",
    }];
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, rowSchemaVersion: "2026-10-20", columns, rows,
    });
    const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission }));
    expect(refused.reason).toBe("row-refused");
    expect(refused.facts).toEqual(["row 0", "score: invalid_type"]);
    expect(`${refused.message} ${refused.facts.join(" ")}`).not.toContain("SECRET-CELL");
  });
});

describe("a path or container the reader will not take", () => {
  const registration = registrationOf("feed-health");

  test("refuses JSON lines whatever the name says", async () => {
    const root = await scratch();
    for (const name of ["21.json", "22.parquet"]) {
      const path = `compact/feed-health/daily/2026/10/${name}`;
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), `{"envelope_version":"2026-10-24"}\n{"label":"a"}\n`);
      expect((await refusal(() => readStoredLedgerFile({ root, path, registration, admission }))).reason)
        .toBe("unsupported-container");
    }
  });

  test("names a missing file, and refuses paths outside the registered layout", async () => {
    const root = await scratch();
    const missing = "compact/feed-health/daily/2026/10/23.parquet";
    expect((await refusal(() => readStoredLedgerFile({ root, path: missing, registration, admission }))).reason)
      .toBe("file-missing");
    for (const path of [
      "compact/published/daily/2026/10/23.parquet", "compact/feed-health/daily/2026/02/30.parquet",
      "compact/feed-health/daily/2026/10/../23.parquet", "raw/feed-health/2026/10/23/not-a-file-id.parquet",
    ]) {
      expect((await refusal(() => readStoredLedgerFile({ root, path, registration, admission }))).reason)
        .toBe("path-refused");
    }
  });

  test("is a caller's error, not a file refusal, to ask for a planner ledger", async () => {
    const root = await scratch();
    const planner = registrationOf("plan-runs", ["feed-ingest-plan", "plan-runs"]);
    await expect(readStoredLedgerFile({
      root, path: "raw/feed-ingest-plan/plan-runs/2026/10/21/x.parquet", registration: planner, admission,
    })).rejects.toThrow(TypeError);
  });
});
