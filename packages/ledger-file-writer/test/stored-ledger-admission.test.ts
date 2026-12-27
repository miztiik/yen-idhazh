/** Does each admitted ledger read the older layouts and hybrid rows its committed history holds, and nothing it should refuse? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  COUNCIL_RUN_RECORD_VERSION, CouncilRunRecordSchema, HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION,
  HostFingerprintRowSchema, HostHardwareRowSchema, LegacyHostFingerprintRowSchema, normalizeLegacyHostFingerprintRow,
  ReadTaskPerformanceRowSchema, STORY_CLUSTERS_ROLLUP_KEYS, StoryClustersRowSchema,
  TASK_PERFORMANCE_VERSION, TaskPerformanceRowSchema,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualAttemptRowSchema } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import {
  appendIdentityColumns, COUNCIL_RUN_RECORD_WRITTEN_VERSIONS, councilRunRecordsAdmission, describeObjectSchema,
  hostFingerprintAdmission, itemHealthAdmission, readAcceptedStoryClusters, readStoredLedgerFile, StoredLedgerFileRefused,
  storyClustersAdmission, summaryQualityEvalsAdmission, taskPerformanceAdmission, visualDesignAttemptsAdmission,
} from "../src";
import type { ArrowColumn } from "../src/parquet/arrow-builder";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

const DAY = "2026-11-01";
const SHA = "b".repeat(64);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "stored-ledger-admission-"));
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
const columnsOf = (schema: z.ZodType, drop: readonly string[] = [], add: readonly ArrowColumn[] = []) =>
  appendIdentityColumns([...describeObjectSchema(schema).fields.filter(({ name }) => !drop.includes(name)), ...add]);
const without = (cells: object, names: readonly string[]) =>
  Object.fromEntries(Object.entries(cells).filter(([name]) => !names.includes(name)));
const nullableColumn = (name: string, scalar: "string" | "int64" | "float64"): ArrowColumn =>
  ({ name, nullable: true, type: { kind: "scalar", scalar, nullable: true } });
const STORY_DAY = "2026-12-10";
const storyRow = (assemblyGitSha = "c".repeat(40)) => StoryClustersRowSchema.parse({
  version: "2026-12-07", date: STORY_DAY, observation_revision: 1, digest_revision: 1, digest_sha256: SHA,
  assembly_git_sha: assemblyGitSha, accepted_base: "d".repeat(40), source_delivery: "2026-12-10-7", recipe_sha256: SHA,
  items_published: 0, items_grouping_eligible: 0, items_folded: 0, groups_with_folds: 0, largest_group_size: 0,
  active: { cutoff: "2026-12-10T12:00:00Z", clusters: [] }, lifecycle: [],
});

describe("council-run-records", () => {
  const registration = registrationOf("council-run-records");
  const step = {
    date: DAY, run_id: "2026-11-01-5", judge_id: "tenant-a", evaluation_step: "select_judge_work",
    work_part_index: null, work_part_count: 0, outcome: "completed", fault: null, started_at: "2026-11-01T01:00:00Z",
    seconds_spent: 1.5, model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
  };
  const olderLayout = (version: string, cells: object = {}) => ({
    ...identityCellsOf(registration, DAY), ...step, version, ...cells,
  });

  test("reads every stamp its rows were written under, in a file that predates refused_ledger", async () => {
    const root = await scratch();
    expect(CouncilRunRecordSchema.safeParse({ ...step, version: COUNCIL_RUN_RECORD_VERSION }).success).toBe(true);
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, period: "daily", rowSchemaVersion: COUNCIL_RUN_RECORD_VERSION,
      columns: columnsOf(CouncilRunRecordSchema, ["refused_ledger"]),
      rows: COUNCIL_RUN_RECORD_WRITTEN_VERSIONS.map(version => olderLayout(version)),
    });
    const file = await readStoredLedgerFile({ root, path, registration, admission: councilRunRecordsAdmission });
    expect(file.rows.map(({ row }) => row.version)).toEqual([...COUNCIL_RUN_RECORD_WRITTEN_VERSIONS]);
    expect(file.rows.every(({ row }) => row.refused_ledger === null)).toBe(true);
    expect(file.migrated).toBe(true);
  });

  test("still applies every current rule and refuses a stamp it never wrote", async () => {
    const root = await scratch();
    for (const [cells, facts] of [
      [{ outcome: "failed" }, ["row 0", "row: custom"]],
      [{ version: "2020-01-01" }, ["row 0", "version: invalid_value"]],
    ] as const) {
      const { path } = await writeStoredFile({
        root, registration, covers: DAY, period: "daily", rowSchemaVersion: COUNCIL_RUN_RECORD_VERSION,
        columns: columnsOf(CouncilRunRecordSchema, ["refused_ledger"]), rows: [olderLayout("2026-10-11", cells)],
      });
      const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission: councilRunRecordsAdmission }));
      expect([refused.reason, ...refused.facts]).toEqual(["row-refused", ...facts]);
    }
  });
});

describe("task-performance", () => {
  const registration = registrationOf("task-performance");
  const writer: WriterIdentity = { ...WRITER, job: null, pipeline_name: "council", task_name: "serve-judge", shard: 2 };
  const NEWER_THAN_2026_12_10 = [
    "work_window", "completed_count", "process_measurements", "process_inventory_coverage", "task_cgroup",
    "machine_memory_total_kib",
  ];
  const EARLIER_NAMES: Readonly<Record<string, string>> = {
    "llamacpp:prompt_tokens_total": "server_prompt_tokens", "llamacpp:prompt_seconds_total": "server_prompt_seconds",
  };
  const earlier = ReadTaskPerformanceRowSchema.parse({
    version: "2026-11-30", date: DAY, run_id: "2026-11-01-5", pipeline_name: "council", task_name: "serve-judge",
    shard: 2, task_kind: "model-serving", outcome: "success", subject_id: "judge",
    "llamacpp:prompt_tokens_total": 3, "llamacpp:prompt_seconds_total": 0.5,
  });
  const write = (root: string, columns: readonly ArrowColumn[], cells: object) => writeStoredFile({
    root, registration, covers: DAY, period: "daily", rowSchemaVersion: "2026-12-10", columns, writer,
    rows: [{ ...identityCellsOf(registration, DAY, writer), ...cells }],
  });

  test("reads a hybrid row: an older version beside the layout of a newer file", async () => {
    const root = await scratch();
    const { path } = await write(root, columnsOf(TaskPerformanceRowSchema, NEWER_THAN_2026_12_10), without(earlier, NEWER_THAN_2026_12_10));
    const file = await readStoredLedgerFile({ root, path, registration, admission: taskPerformanceAdmission });
    expect(file.rows[0]!.row).toEqual(earlier);
    expect(file.rows[0]!.row).toMatchObject({ version: "2026-11-30", process_measurements: null, task_cgroup: null });
    expect(file).toMatchObject({ migrated: true, tier: "compact" });
  });

  test("reads a file that still names its serving readings the way they were first stored", async () => {
    const root = await scratch();
    const rename = ([name, cell]: [string, unknown]): [string, unknown] => [EARLIER_NAMES[name] ?? name, cell];
    const columns = columnsOf(TaskPerformanceRowSchema, NEWER_THAN_2026_12_10).map(column => ({
      ...column, name: EARLIER_NAMES[column.name] ?? column.name,
    }));
    const { path } = await write(root, columns, Object.fromEntries(Object.entries(without(earlier, NEWER_THAN_2026_12_10)).map(rename)));
    const file = await readStoredLedgerFile({ root, path, registration, admission: taskPerformanceAdmission });
    expect(file.rows[0]!.row).toEqual(earlier);
  });

  test("refuses a row that reports more than its recorded version could", async () => {
    const root = await scratch();
    const { path } = await write(root, columnsOf(TaskPerformanceRowSchema), { ...earlier, work_window: "ready-work" });
    const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission: taskPerformanceAdmission }));
    expect([refused.reason, refused.facts[0]]).toEqual(["row-refused", "row 0"]);
  });

  test("refuses a current raw layout whose nullable physical columns are absent", async () => {
    const root = await scratch();
    const current = TaskPerformanceRowSchema.parse({
      version: TASK_PERFORMANCE_VERSION, date: DAY, run_id: writer.run_id,
      pipeline_name: "council", task_name: "serve-judge", shard: 2,
      task_kind: "workflow-task", outcome: "success", elapsed_ms: 1,
    });
    for (const missing of ["completed_count", "process_inventory_coverage"] as const) {
      const columns = columnsOf(TaskPerformanceRowSchema, [missing]);
      const { path } = await writeStoredFile({
        root, registration, covers: DAY, period: null, rowSchemaVersion: TASK_PERFORMANCE_VERSION,
        columns, writer, rows: [{
          ...identityCellsOf(registration, DAY, writer), ...without(current, [missing]),
        }],
      });
      const refused = await refusal(() =>
        readStoredLedgerFile({ root, path, registration, admission: taskPerformanceAdmission }));
      expect([refused.reason, ...refused.facts]).toEqual(["row-refused", "columns: incomplete"]);
    }
  });
});

describe("host-fingerprint", () => {
  const registration = registrationOf("host-fingerprint");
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
  const unionColumns = (...retired: ArrowColumn[]) => appendIdentityColumns([
    ...describeObjectSchema(HostFingerprintRowSchema).fields,
    nullableColumn("cores", "int64"), nullableColumn("threads", "int64"),
    nullableColumn("mhz_max", "float64"), nullableColumn("mhz_at_probe", "float64"), ...retired,
  ]);
  // A compact file holds every generation in one union layout, so each row carries nulls for what its own never declared.
  const padded = (columns: readonly ArrowColumn[], cells: object, writer: WriterIdentity) => ({
    ...Object.fromEntries(columns.map(({ name }) => [name, null])), ...identityCellsOf(registration, DAY, writer), ...cells,
  });
  const write = (
    root: string, stamp: string, columns: readonly ArrowColumn[], rows: readonly object[],
    options: { period?: "daily" | null; writer?: WriterIdentity } = {},
  ) => writeStoredFile({
    root, registration, covers: DAY, period: options.period === undefined ? "daily" : options.period,
    rowSchemaVersion: stamp, columns,
    ...(options.writer === undefined ? {} : { writer: options.writer }),
    rows: rows.map(cells => padded(columns, cells, options.writer ?? WRITER)),
  });

  test("reads every generation from one union layout without changing or dropping an original cell", async () => {
    const root = await scratch();
    const columns = unionColumns();
    const { path } = await write(root, HOST_FINGERPRINT_VERSION, columns, [legacy, fingerprint, hardware]);
    const file = await readStoredLedgerFile({ root, path, registration, admission: hostFingerprintAdmission });
    expect(file.rows.map(({ row }) => row)).toEqual([legacy, fingerprint, hardware]);
    expect(file.rows[0]!.row).toMatchObject({ version: "2026-09-20", cores: 2, mhz_at_probe: 2750 });
    expect(file.rows[1]!.row).not.toHaveProperty("cores");
    expect(file.rows[2]!.row).not.toHaveProperty("model_load_ms");
    expect(normalizeLegacyHostFingerprintRow(file.rows[0]!.row as typeof legacy))
      .toMatchObject({ version: "2026-10-26", cpu_observed_mhz: 2750 });
    expect(file.migrated).toBe(true);
  });

  test("drops the retired runner clock from an older layout, and refuses it in a current one", async () => {
    const root = await scratch();
    const columns = unionColumns(nullableColumn("job_seconds", "int64"));
    const rows = [{ ...fingerprint, job_seconds: 120 }];
    const retired = await write(root, "2026-10-26", columns, rows);
    const file = await readStoredLedgerFile({ root, path: retired.path, registration, admission: hostFingerprintAdmission });
    expect(file.rows[0]!.row).toEqual(fingerprint);
    expect(file.columns).toContain("job_seconds");
    const current = await write(root, HOST_FINGERPRINT_VERSION, columns, rows);
    const refused = await refusal(() => readStoredLedgerFile({ root, path: current.path, registration, admission: hostFingerprintAdmission }));
    expect(refused.reason).toBe("row-refused");
  });

  test("refuses a cell its row's generation never declared, and gives a raw file no layout padding", async () => {
    const root = await scratch();
    const columns = unionColumns();
    const stray = await write(root, HOST_FINGERPRINT_VERSION, columns, [{ ...hardware, cores: 4 }]);
    expect((await refusal(() => readStoredLedgerFile({ root, path: stray.path, registration, admission: hostFingerprintAdmission }))).reason)
      .toBe("row-refused");
    const writer: WriterIdentity = {
      ...WRITER, run_id: hardware.run_id, job: null, pipeline_name: "digest", task_name: "work", shard: 0,
    };
    const raw = await write(root, HOST_HARDWARE_VERSION, columns, [hardware], { period: null, writer });
    expect((await refusal(() => readStoredLedgerFile({ root, path: raw.path, registration, admission: hostFingerprintAdmission }))).reason)
      .toBe("row-refused");
  });

  test("refuses a current raw hardware layout that omitted a nullable physical column", async () => {
    const root = await scratch();
    const writer: WriterIdentity = {
      ...WRITER, run_id: hardware.run_id, job: null, pipeline_name: "digest", task_name: "work", shard: 0,
    };
    for (const missing of ["cpu_model", "fingerprint"] as const) {
      const columns = appendIdentityColumns(
        describeObjectSchema(HostHardwareRowSchema).fields.filter(({ name }) => name !== missing),
      );
      const { path } = await write(root, HOST_HARDWARE_VERSION, columns, [
        without(hardware, [missing]),
      ], { period: null, writer });
      const refused = await refusal(() =>
        readStoredLedgerFile({ root, path, registration, admission: hostFingerprintAdmission }));
      expect([refused.reason, ...refused.facts]).toEqual(["row-refused", "columns: incomplete"]);
    }
  });

  test("refuses a current compact hardware layout that omitted a nullable physical column", async () => {
    const root = await scratch();
    for (const missing of ["cpu_model", "fingerprint"] as const) {
      const columns = appendIdentityColumns(
        describeObjectSchema(HostHardwareRowSchema).fields.filter(({ name }) => name !== missing),
      );
      const { path } = await write(root, HOST_HARDWARE_VERSION, columns, [
        without(hardware, [missing]),
      ]);
      const refused = await refusal(() =>
        readStoredLedgerFile({ root, path, registration, admission: hostFingerprintAdmission }));
      expect([refused.reason, ...refused.facts]).toEqual(["row-refused", "columns: incomplete"]);
    }
  });

  test("refuses a row that names another day than the cells its file stored beside it", async () => {
    const root = await scratch();
    const { path } = await write(root, HOST_FINGERPRINT_VERSION, unionColumns(), [{ ...hardware, date: "2026-10-31" }]);
    const refused = await refusal(() => readStoredLedgerFile({ root, path, registration, admission: hostFingerprintAdmission }));
    expect([refused.reason, ...refused.facts]).toEqual(["identity-mismatch", "row 0", "belongs"]);
  });

  test("reads the historical grouped year file and empty period fixture", async () => {
    const root = join(REPOSITORY_ROOT, "tests", "fixtures", "ledger-door", "year-state");
    const year = await readStoredLedgerFile({
      root, path: "compact/host-fingerprint/yearly/2026/2026.parquet", registration, admission: hostFingerprintAdmission,
    });
    expect(year).toMatchObject({ tier: "compact", period: "yearly", covers: "2026", rowGroups: 2, migrated: true });
    expect(year.rows).toHaveLength(10);
    expect(year.rows.every(({ row }) => row.version === "2026-09-20")).toBe(true);
    const empty = await readStoredLedgerFile({
      root, path: "compact/host-fingerprint/daily/2027/01/01.parquet", registration, admission: hostFingerprintAdmission,
    });
    expect(empty).toMatchObject({ period: "daily", covers: "2027-01-01", rowGroups: 1 });
    expect(empty.rows).toEqual([]);
  });
});

describe("ledgers that read through their own schema's migration", () => {
  test("item-health reads older files, discarding retired cells and leaving the labels unknown", async () => {
    const root = await scratch();
    const registration = registrationOf("item-health");
    const row = ItemHealthRowSchema.parse({
      version: "2026-09-29", date: DAY, run_id: "2026-11-01-1", item_id: "world-01", url_key: SHA,
      source_id: "feed-a", stage: "publish", outcome: "ok",
    });
    const newerThanTheFile = ["section_ids", "tags"];
    const retired = [
      nullableColumn("runner_name", "string"), nullableColumn("max_output_tokens", "int64"),
      nullableColumn("cpu_model", "string"), nullableColumn("visual_id", "string"),
    ];
    const write = (extra: ArrowColumn[]) => writeStoredFile({
      root, registration, covers: DAY, period: "daily", rowSchemaVersion: "2026-10-27T11:32",
      columns: columnsOf(ItemHealthRowSchema, newerThanTheFile, extra),
      rows: [{ ...identityCellsOf(registration, DAY), ...without(row, newerThanTheFile), ...Object.fromEntries(extra.map(({ name }) => [name, null])) }],
    });
    const file = await readStoredLedgerFile({ root, path: (await write(retired)).path, registration, admission: itemHealthAdmission });
    expect(file.rows[0]!.row).toEqual(row);
    expect([row.section_ids, row.tags]).toEqual([null, null]);
    expect(file.migrated).toBe(true);
    const stray = await write([nullableColumn("not_a_retired_cell", "string")]);
    expect((await refusal(() => readStoredLedgerFile({ root, path: stray.path, registration, admission: itemHealthAdmission }))).reason)
      .toBe("unknown-column");
  });

  test("summary-quality-evals accepts the heuristic cells it retired", async () => {
    const root = await scratch();
    const registration = registrationOf("summary-quality-evals");
    const row = EvalRowSchema.parse({
      version: "2026-11-15", date: DAY, run_id: "2026-11-01-1", item_id: "world-01", url_key: SHA, source_url: "https://example.org/a",
      title: "A title", vertical: null, model_id: "model-a", summary_attempt: 1, hhem: 0.9, hhem_full: 0.9, hhem_delta: 0,
      truncation_flagged: false, compression: 0.3, band: "high", summary_words: 50, output_digest: SHA,
      scorer_version: "v1", scored_at: "2026-11-01T00:00:00Z",
    });
    const retired = [nullableColumn("coherence", "float64"), nullableColumn("coverage", "float64")];
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, period: "daily", rowSchemaVersion: "2026-11-15",
      columns: columnsOf(EvalRowSchema, [], retired),
      rows: [{ ...identityCellsOf(registration, DAY), ...row, coherence: null, coverage: null }],
    });
    const file = await readStoredLedgerFile({ root, path, registration, admission: summaryQualityEvalsAdmission });
    expect(file.rows[0]!.row).toEqual(row);
  });

  test("visual-design-attempts reads a file written before model_reason existed", async () => {
    const root = await scratch();
    const registration = registrationOf("visual-design-attempts");
    const row = VisualAttemptRowSchema.parse({
      version: "2026-10-29", date: DAY, run_id: "2026-11-01-1", item_id: "world-01", decision: "none", state: "absent",
    });
    const { path } = await writeStoredFile({
      root, registration, covers: DAY, period: "daily", rowSchemaVersion: "2026-10-29",
      columns: columnsOf(VisualAttemptRowSchema, ["model_reason"]),
      rows: [{ ...identityCellsOf(registration, DAY), ...without(row, ["model_reason"]) }],
    });
    const file = await readStoredLedgerFile({ root, path, registration, admission: visualDesignAttemptsAdmission });
    expect(file.rows[0]!.row).toEqual(row);
    expect(file.rows[0]!.row.model_reason).toBeNull();
  });

  test("story-clusters reads the earlier layout that had no rollup columns", async () => {
    const root = await scratch();
    const registration = registrationOf("story-clusters");
    const row = storyRow();
    const rollups: readonly string[] = STORY_CLUSTERS_ROLLUP_KEYS;
    const { path } = await writeStoredFile({
      root, registration, covers: STORY_DAY, period: "daily", rowSchemaVersion: "2026-12-07",
      columns: columnsOf(StoryClustersRowSchema, rollups),
      rows: [{ ...identityCellsOf(registration, STORY_DAY), ...without(row, rollups) }],
    });
    const file = await readStoredLedgerFile({ root, path, registration, admission: storyClustersAdmission });
    expect(file.rows[0]!.row).toEqual(row);
    expect(file.migrated).toBe(true);
  });
});

describe("story-clusters files the stored reader refuses", () => {
  const registration = registrationOf("story-clusters");
  const rollups: readonly string[] = STORY_CLUSTERS_ROLLUP_KEYS;
  async function write(rows: readonly object[], {
    covers = STORY_DAY, period = "daily" as "daily" | null, stamp = "2026-12-07",
    columns = columnsOf(StoryClustersRowSchema, rollups),
  } = {}) {
    const root = await scratch();
    const { path } = await writeStoredFile({
      root, registration, covers, period, rowSchemaVersion: stamp, columns,
      rows: rows.map(row => ({ ...identityCellsOf(registration, covers), ...without(row, rollups) })),
    });
    return { root, path };
  }
  async function read(rows: readonly object[], options?: Parameters<typeof write>[1]) {
    const { root, path } = await write(rows, options);
    return readStoredLedgerFile({ root, path, registration, admission: storyClustersAdmission });
  }

  test("active evidence that declares no version, which the schema would otherwise supply", async () => {
    const unversioned = columnsOf(StoryClustersRowSchema, rollups).map(column => column.name !== "active" ? column : {
      ...column, type: { ...column.type, fields: column.type.fields!.filter(({ name }) => name !== "version") },
    });
    const { active, ...row } = storyRow(WRITER.git_sha);
    const stored = { ...row, active: without(active, ["version"]) };
    const { root, path } = await write([stored], { columns: unversioned, period: null });
    const refused = await refusal(() =>
      readStoredLedgerFile({ root, path, registration, admission: storyClustersAdmission }));
    expect([refused.reason, ...refused.facts]).toEqual(["row-refused", "row 0", "cells: incomplete"]);
    await expect(readAcceptedStoryClusters(root, STORY_DAY, join(REPOSITORY_ROOT, "config")))
      .rejects.toThrow("stored active evidence must declare its version");
  });

  test("a row of another day, or one a raw file's writer did not assemble", async () => {
    expect((await read([storyRow(WRITER.git_sha)], { period: null })).rows).toHaveLength(1);
    for (const run of [
      () => read([storyRow()], { covers: "2026-12-11" }),
      () => read([storyRow()], { period: null }),
    ]) {
      const refused = await refusal(run);
      expect([refused.reason, ...refused.facts]).toEqual(["identity-mismatch", "row 0", "belongs"]);
    }
  });

  test("a raw file of two rows, and a file stamped with a version it was never read under", async () => {
    const own = storyRow(WRITER.git_sha);
    expect((await refusal(() => read([own, own], { period: null }))).reason).toBe("envelope-mismatch");
    expect((await refusal(() => read([own], { stamp: "2026-12-08" }))).reason).toBe("envelope-mismatch");
  });
});
