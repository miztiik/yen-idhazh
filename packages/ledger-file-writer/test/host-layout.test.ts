/** Does a host file take the layout its rows or its month files need, and the columns Python's own file holds? */
import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION, HostFingerprintRowSchema, HostHardwareRowSchema,
  LegacyHostFingerprintRowSchema,
} from "@idhazh/common-contracts";
import { hostFingerprintAdmission, readStoredLedgerFile } from "../src";
import type { StoredHostRow } from "../src";
import {
  columnsOfLayout, contractOfLayout, hostUnionLayout, layoutOfFile, layoutOfRows, stampOfLayout,
} from "../src/host-layout";
import { MaintenanceRefusal } from "../src/maintenance-refusal";
import { held } from "./held-ledger-row";
import { registrationOf } from "./write-stored-ledger-file";

const DAY = "2026-11-01";
const legacy = LegacyHostFingerprintRowSchema.parse({
  version: "2026-09-20", date: DAY, run_id: "2026-09-20-3", job: "work", shard: 0, cores: 2, threads: 4,
  mhz_at_probe: 2750, mhz_max: 3100, measured_at: "2026-09-20T01:00:00Z",
});
const fingerprint = HostFingerprintRowSchema.parse({
  version: "2026-10-26", date: DAY, run_id: "2026-10-26-3", job: "work", shard: 0, model_load_ms: 123.5,
  server_prompt_tokens: 321, server_prompt_seconds: 1.25,
});
const hardware = HostHardwareRowSchema.parse({
  version: HOST_HARDWARE_VERSION, date: DAY, run_id: "2026-11-26-3", job: null, pipeline_name: "digest",
  task_name: "work", shard: 0, cpu_logical_processors: 4,
});
const rowOf = (row: StoredHostRow) => held("host-fingerprint", row, { unit: 1 });
const FIXTURE_STATE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../tests/fixtures/ledger-door/year-state");
const YEAR_FILE = "compact/host-fingerprint/yearly/2026/2026.parquet";

describe("the layout a file takes", () => {
  test("is the native one for hardware alone and widens for each older generation its rows hold", () => {
    expect(layoutOfRows([rowOf(hardware)])).toEqual({ historical: false, legacyCpu: false });
    expect(layoutOfRows([rowOf(hardware), rowOf(fingerprint)])).toEqual({ historical: true, legacyCpu: false });
    expect(layoutOfRows([rowOf(fingerprint), rowOf(legacy)])).toEqual({ historical: true, legacyCpu: true });
    expect(layoutOfRows([])).toEqual({ historical: false, legacyCpu: false });
    expect(stampOfLayout({ historical: false, legacyCpu: false })).toBe(HOST_HARDWARE_VERSION);
    expect(stampOfLayout({ historical: true, legacyCpu: true })).toBe(HOST_FINGERPRINT_VERSION);
  });

  test("refuses a row whose stamp no host generation declared", () => {
    const stranger = { ...hardware, version: "2026-01-01" } as unknown as StoredHostRow;
    expect(() => layoutOfRows([rowOf(stranger)])).toThrow(MaintenanceRefusal);
  });

  test("pads a nullable cell its generation never declared, and refuses a cell the layout lacks", () => {
    const wide = contractOfLayout({ historical: true, legacyCpu: true });
    expect(wide.schemaVersion).toBe(HOST_FINGERPRINT_VERSION);
    expect(wide.schema.parse(hardware)).toMatchObject({ cores: null, model_load_ms: null, version: HOST_HARDWARE_VERSION });
    expect(wide.schema.parse(legacy)).toMatchObject({ cores: 2, pipeline_name: null, task_name: null });
    const native = contractOfLayout({ historical: false, legacyCpu: false });
    expect(native.schema.safeParse(fingerprint).success).toBe(false);
    expect(columnsOfLayout({ historical: false, legacyCpu: false }).map(({ name }) => name)).not.toContain("model_load_ms");
  });

  test("a day or a month is chosen from its rows, and a year from its month files' footers", async () => {
    const file = await readStoredLedgerFile({
      root: FIXTURE_STATE, path: YEAR_FILE, registration: registrationOf("host-fingerprint"),
      admission: hostFingerprintAdmission,
    });
    const facts = { envelope: file.envelope, columns: file.columns, rows: file.rows.length };
    expect(layoutOfFile(facts)).toEqual({ historical: true, legacyCpu: true });
    expect(layoutOfFile({ ...facts, rows: 0 })).toEqual({ historical: false, legacyCpu: false });
    expect(layoutOfFile({ ...facts, envelope: { ...file.envelope, tier: "raw", row_schema_version: HOST_HARDWARE_VERSION } }))
      .toEqual({ historical: false, legacyCpu: false });

    const rows = [rowOf(legacy)];
    expect(hostUnionLayout.choose({ period: "daily", rows, files: [] }).schemaVersion).toBe(HOST_FINGERPRINT_VERSION);
    expect(hostUnionLayout.choose({ period: "yearly", rows, files: [facts] }).schemaVersion).toBe(HOST_FINGERPRINT_VERSION);
    // A year trusts its footers: rows that need more than they promise would lose cells, so the year is refused.
    expect(() => hostUnionLayout.choose({ period: "yearly", rows, files: [] })).toThrow(MaintenanceRefusal);
  });
});
