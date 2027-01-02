import { expect, test } from "bun:test";
import {
  COMPACT_INDEX_VERSION, CurrentTaskPerformanceRowContract, HostFingerprintRowSchema,
  LegacyHostFingerprintRowSchema,
  RowIdentitySchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { consoleBandFeedTrouble, type ConsoleBandFeed } from "../src/console-band-feed";
import { consoleBandMachineFacts } from "../src/console-band-machine";
import { consoleBandFixed } from "../src/console-band-format";
import { composeConsoleBand, type ConsoleBandInputs } from "../src/console-band-compose";
import { judgementCandidates, number, voicesCandidates } from "../src/console-band-candidates";
import { readConsoleBandHostEvidence } from "../src/read-console-band-host-evidence";

function feed(run: number, outcome: ConsoleBandFeed["outcome"], checked: string, items = 0): ConsoleBandFeed {
  return { date: "2026-01-02", run_id: `2026-01-02-${run}`, feed_id: "feed", checked_at: checked, outcome, items };
}
test("settlement preserves an answer, and incomplete or overlapping history cannot prove a rest", () => {
  const rows = [
    feed(1, "blocked", "2026-01-02T00:00:00Z"),
    feed(2, "blocked", "2026-01-02T00:00:02Z"),
  ];
  expect(consoleBandFeedTrouble(rows, 2, true)).toEqual({ rested: 1, failed: 0, unread: 0, runs: 2 });
  expect(consoleBandFeedTrouble(rows, 2, false)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
  const retry = [...rows, feed(1, "ok", "2026-01-02T00:00:00.500Z", 1)];
  expect(consoleBandFeedTrouble(retry, 2, true)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
  const tied = [feed(1, "ok", "2026-01-02T00:00:00Z", 1), feed(2, "blocked", "2026-01-02T00:00:00.500Z")];
  expect(consoleBandFeedTrouble(tied, 1, true)).toEqual({ rested: 0, failed: 1, unread: 0, runs: 2 });
});
test("host rows reject conflicting shards without hiding a previous usable run", () => {
  const host = (run: number, shard: number, cpu: string) => HostFingerprintRowSchema.parse({
    date: "2026-01-02", run_id: `2026-01-02-${run}`, shard, cpu_model: cpu,
  });
  const rows = [
    { host: host(1, 0, "a"), totals: { tokens: 100, seconds: 1 } },
    { host: host(1, 1, "b"), totals: { tokens: 50, seconds: 1 } },
    { host: host(2, 0, "a"), totals: null },
    { host: host(2, 0, "b"), totals: null },
  ];
  expect(consoleBandMachineFacts(rows, { "2026-01-02-1": 3, "2026-01-02-2": 1 })).toEqual({
    refused: 1, shards: 3, reported: 2, read_spread: 2, read_shards: 2,
  });
});
test("fixed-point prose uses Python's binary tie-to-even formatting", () => {
  expect(consoleBandFixed(2.5, 0)).toBe("2");
  expect(consoleBandFixed(3.5, 0)).toBe("4");
  expect(consoleBandFixed(2.675, 2)).toBe("2.67");
  expect(number("١_٢.٥e-1")).toBe(1.25);
  expect(number("1__2")).toBeNull();
  expect(number("Infinity")).toBeNull();
});
test("source decisions use publications plus source failures and exclude retired feeds", () => {
  const found = voicesCandidates([
    { retired: false, reliability_articles: 3, reliability: 0.5, publications: 28, source_failures: 2 },
    { retired: false, reliability_articles: 0, reliability: 1, publications: 2, source_failures: 1 },
    { retired: true, reliability_articles: 3, reliability: 0.5, publications: 0, source_failures: 0 },
  ], 0.5, 30);
  expect(found.map(candidate => candidate.text)).toEqual([
    "1 feed discounted to the floor", "1 of 2 sources too thin to judge",
  ]);
  expect(found[0]?.sentence).toBe("1 feed scored at the 50% floor, so the ranker discounts everything it carries as far as it can.");
  expect(judgementCandidates({ gate: 0 }, 0, 1)[0]?.severity).toBe(3);
});
test("configured window rejects dates outside its explicit named cover", () => {
  const inputs: ConsoleBandInputs = {
    generatedAt: "2026-01-02T12:00:00Z", anchor: "2026-01-02", first: "2025-12-31", windowDays: 2,
    manifests: [], published: {}, readInPart: null, predecessorInputs: {}, checkerVersions: {},
    feeds: [], feedHistoryComplete: true, healthRows: [], hostReadings: [],
    sources: [], declineRates: {}, successFloorPct: 70, quarantineAfter: 5,
    reliabilityFloor: 0.5, minimumDecisions: 30, declineRateFloor: 0,
    declineRateCeiling: 1, compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null,
  };
  expect(() => composeConsoleBand(inputs)).toThrow("first day");
});

const evidenceDay = "2026-10-21";
const evidenceRun = `${evidenceDay}-555`;
const repositoryRoot = resolve(import.meta.dir, "../../..");
const ledgerSettings = { format: "parquet" as const, compression_raw: "zstd" as const, compression_compact: "zstd" as const };
const hostRegistration = {
  name: "host-fingerprint", family: "host-fingerprint", grain: "raw-and-compact" as const,
  lifecycle_status: "active" as const, prefix: ["host-fingerprint"],
};
const taskRegistration = {
  name: "task-performance", family: "task-performance", grain: "raw-and-compact" as const,
  lifecycle_status: "active" as const, prefix: ["task-performance"],
};

async function withEvidenceRoot<T>(run: (stateRoot: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(process.cwd(), ".console-band-host-evidence-"));
  try { return await run(join(root, "state")); }
  finally { await rm(root, { recursive: true, force: true }); }
}

function writerIdentity(input: {
  ledger: "host-fingerprint" | "task-performance";
  shard: number;
  attempt: number;
}) {
  return WriterIdentitySchema.parse(input.ledger === "host-fingerprint" ? {
    run_id: evidenceRun, attempt: input.attempt, job: "work", pipeline_name: null, task_name: null,
    shard: input.shard, producer: "telemetry.silicon", git_sha: "a".repeat(40),
  } : {
    run_id: evidenceRun, attempt: input.attempt, job: null, pipeline_name: "digest",
    task_name: "serve-summarizer", shard: input.shard, producer: "tests.console-band",
    git_sha: "a".repeat(40),
  });
}

async function hostInput(stateRoot: string, attempt: number, embedded: { tokens: number; seconds: number }) {
  const fixture = JSON.parse(await readFile(join(repositoryRoot, "tests", "fixtures", "ledger-file-writer", "host-fingerprint-row.json"), "utf8"));
  const row = HostFingerprintRowSchema.parse({
    ...fixture, date: evidenceDay, run_id: evidenceRun, job: "work", pipeline_name: null, task_name: null,
    shard: 0, server_prompt_tokens: embedded.tokens, server_prompt_seconds: embedded.seconds,
  });
  const written = await persistLedger({
    ledger: "host-fingerprint", rowContract: { schema: HostFingerprintRowSchema, schemaVersion: row.version },
    rows: [row], outputRoot: stateRoot, registryEntry: hostRegistration, ledgerSettings,
    period: { tier: "raw", covers: evidenceDay }, writerContext: writerIdentity({
      ledger: "host-fingerprint", shard: 0, attempt,
    }),
  });
  if (written.status !== "written") throw new Error("host fixture was not written");
  return { row, unitId: written.files[0]!.unit_id! };
}

async function servingInput(stateRoot: string, hostUnitId: string, attempt: number, shard: number, tokens: number) {
  const row = CurrentTaskPerformanceRowContract.schema.parse({
    version: CurrentTaskPerformanceRowContract.schemaVersion,
    date: evidenceDay, run_id: evidenceRun, pipeline_name: "digest", task_name: "serve-summarizer", shard,
    task_kind: "model-serving", outcome: "success", subject_id: "serve-summarizer", host_unit_id: hostUnitId,
    process_measurements: null, process_inventory_coverage: null, task_cgroup: null, work_window: null,
    "llamacpp:prompt_tokens_total": tokens, "llamacpp:prompt_seconds_total": 5,
  });
  const written = await persistLedger({
    ledger: "task-performance", rowContract: CurrentTaskPerformanceRowContract,
    rows: [row], outputRoot: stateRoot, registryEntry: taskRegistration, ledgerSettings,
    period: { tier: "raw", covers: evidenceDay }, writerContext: writerIdentity({
      ledger: "task-performance", shard, attempt,
    }),
  });
  if (written.status !== "written") throw new Error("serving fixture was not written");
  const identity = RowIdentitySchema.parse({
    ledger: "task-performance", covers: evidenceDay, run_id: evidenceRun, attempt, job: null,
    pipeline_name: "digest", task_name: "serve-summarizer", shard, unit_id: written.files[0]!.unit_id,
  });
  return { row, identity };
}

async function packServingRows(
  stateRoot: string,
  rows: Awaited<ReturnType<typeof servingInput>>[],
): Promise<void> {
  const packed = await persistLedger({
    ledger: "task-performance", rowContract: CurrentTaskPerformanceRowContract,
    rows: rows.map(({ row, identity }) => ({ row, identity })),
    outputRoot: stateRoot, registryEntry: taskRegistration, ledgerSettings,
    period: { tier: "compact", period: "daily", covers: evidenceDay, builtFrom: 1 },
    writerContext: writerIdentity({ ledger: "task-performance", shard: 0, attempt: 1 }),
  });
  if (packed.status !== "written") throw new Error("serving rows were not packed");
  const file = packed.files[0]!;
  const size = (await stat(join(stateRoot, ...file.path.split("/")))).size;
  for (const [period, covers] of [
    ["yearly", evidenceDay.slice(0, 4)], ["monthly", evidenceDay.slice(0, 7)], ["daily", evidenceDay],
  ] as const) {
    const index = {
      version: COMPACT_INDEX_VERSION, ledger: "task-performance", period,
      entries: period === "daily" ? [{
        covers, rows: file.row_count, bytes: size, state: "packed", lost_days: [], set_aside: 0,
      }] : [],
      coverage: [], expired_through: null,
    };
    const path = join(stateRoot, "compact", "task-performance", "index", `${period}.json`);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, JSON.stringify(index));
  }
}

test("host readings prefer a settled packed serving pair for the same host unit and attempt", async () => {
  await withEvidenceRoot(async stateRoot => {
    const { unitId } = await hostInput(stateRoot, 2, { tokens: 31, seconds: 3 });
    const packed = await servingInput(stateRoot, unitId, 2, 0, 100);
    await packServingRows(stateRoot, [packed]);
    const evidence = await readConsoleBandHostEvidence({
      stateRoot, configRoot: join(repositoryRoot, "config"), days: [evidenceDay],
    });
    expect(evidence.hostReadings).toHaveLength(1);
    expect(evidence.hostReadings[0]).toMatchObject({
      host: { date: evidenceDay, run_id: evidenceRun, shard: 0 },
      totals: { tokens: 100, seconds: 5 },
    });
    expect(evidence.warnings).toEqual([]);
  });
}, 30000);

test("multiple packed serving rows for one host attempt suppress totals and warn", async () => {
  await withEvidenceRoot(async stateRoot => {
    const { unitId } = await hostInput(stateRoot, 1, { tokens: 31, seconds: 3 });
    const first = await servingInput(stateRoot, unitId, 1, 0, 100);
    const second = await servingInput(stateRoot, unitId, 1, 1, 200);
    await packServingRows(stateRoot, [first, second]);
    const evidence = await readConsoleBandHostEvidence({
      stateRoot, configRoot: join(repositoryRoot, "config"), days: [evidenceDay],
    });
    expect(evidence.hostReadings[0]?.totals).toBeNull();
    expect(evidence.warnings.map(warning => warning.kind)).toEqual(["duplicate-serving"]);
  });
});

test("unpacked task rows are ignored and historical host totals remain a fallback", async () => {
  await withEvidenceRoot(async stateRoot => {
    const { unitId } = await hostInput(stateRoot, 2, { tokens: 31, seconds: 3 });
    await servingInput(stateRoot, unitId, 1, 0, 100);
    const evidence = await readConsoleBandHostEvidence({
      stateRoot, configRoot: join(repositoryRoot, "config"), days: [evidenceDay],
    });
    expect(evidence.hostReadings[0]?.totals).toEqual({ tokens: 31, seconds: 3 });
    expect(evidence.warnings).toEqual([]);
  });
});

test("projects a committed retained host row before native validation", async () => {
  const evidence = await readConsoleBandHostEvidence({
    stateRoot: join(repositoryRoot, "state"),
    configRoot: join(repositoryRoot, "config"),
    days: ["2026-09-20"],
    runId: "2026-09-20-35497768799",
  });
  const reading = evidence.hostReadings.find(host => host.host.shard === 0);
  expect(reading).toMatchObject({
    host: {
      version: "2026-10-26",
      date: "2026-09-20",
      run_id: "2026-09-20-35497768799",
      job: "work",
      fingerprint: "5301d30a5a74b44c",
      cpu_observed_mhz: 2645.014,
      model_load_ms: 4147.213,
      server_prompt_tokens: 30980,
      server_prompt_seconds: 3245.15,
    },
    totals: { tokens: 30980, seconds: 3245.15 },
  });
  expect(reading?.host).not.toHaveProperty("job_seconds");
});

test("normalizes a declared legacy host row before reading it", async () => {
  await withEvidenceRoot(async stateRoot => {
    const day = "2026-09-20";
    const runId = `${day}-1`;
    const row = LegacyHostFingerprintRowSchema.parse({
      version: day, date: day, run_id: runId, job: "work", shard: 0,
      fingerprint: "5301d30a5a74b44c", cores: 4, threads: 8,
      mhz_max: 3400, mhz_at_probe: 2645.014,
      measured_at: "2026-09-20T07:51:31Z", model_load_ms: 4147.213,
      server_prompt_tokens: 30980, server_prompt_seconds: 3245.15,
    });
    const written = await persistLedger({
      ledger: "host-fingerprint",
      rowContract: { schema: LegacyHostFingerprintRowSchema, schemaVersion: row.version },
      rows: [row], outputRoot: stateRoot, registryEntry: hostRegistration, ledgerSettings,
      period: { tier: "raw", covers: day },
      writerContext: WriterIdentitySchema.parse({
        run_id: runId, attempt: 1, job: "work", pipeline_name: null, task_name: null,
        shard: 0, producer: "telemetry.silicon", git_sha: "a".repeat(40),
      }),
    });
    expect(written.status).toBe("written");
    const evidence = await readConsoleBandHostEvidence({
      stateRoot, configRoot: join(repositoryRoot, "config"), days: [day],
    });
    expect(evidence.hostReadings[0]).toMatchObject({
      host: {
        version: "2026-10-26", run_id: runId, job: "work", fingerprint_version: 1,
        cpu_observed_mhz: 2645.014, model_load_ms: 4147.213,
      },
      totals: { tokens: 30980, seconds: 3245.15 },
    });
    expect(evidence.hostReadings[0]?.host).not.toHaveProperty("cores");
    expect(evidence.hostReadings[0]?.host).not.toHaveProperty("mhz_at_probe");
  });
});
