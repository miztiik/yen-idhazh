/** Exercise the Council boundary with generated ledger files and named UTC days. */
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION, ItemHealthRowContract, SummaryQualityRatingRowContract, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { CompactCoverage, WriterIdentity } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  CouncilLedgerEvidenceRefused, CouncilLedgerSourceCorrupt, createFileId, createUnitId, openCouncilLedgerReader,
  persistLedger,
} from "@idhazh/ledger-file-writer";
import type { LedgerRowContract } from "@idhazh/ledger-file-writer";
import { localCouncilLedgerSource } from "../src/council-ledger-source";
import { readCouncilRegistry, registerCouncilLedger, resolveCouncilLedger } from "../src/council-ledger-registration";
import { buildArrowTable } from "../src/parquet/arrow-builder";
import { buildEnvelopeMetadata } from "../src/parquet/envelope-footer";
import { serializeRowsBytes } from "../src/parquet/row-digest";
import { serializeParquet } from "../src/parquet/wasm-serializer";
import { buildIdentityCells } from "../src/row-identity";
import { appendIdentityColumns, describeObjectSchema } from "../src/row-schema";
import { readLedgerDay } from "../src/read-period";
import { admitSimilarityJudgeRow } from "@idhazh/common-contracts/similarity-judge/admit-row";
import { SimilarityPairRowSchema } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { SimilarityThresholdStoredRowSchema } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { shaText } from "@idhazh/common-contracts/similarity-judge/digests";
import { readLedgerFile } from "../src/read-ledger-file";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";

const common = z.object({ version: z.string(), date: z.string(), run_id: z.string() });
const ledgers = {
  "canary-runs": {
    family: "model-guardrails", version: "2026-12-05",
    payload: common.extend({ canary_id: z.string(), stage_outcome: z.string() }),
  },
  "canary-verdicts": {
    family: "model-guardrails", version: "2026-12-05",
    payload: common.extend({ canary_run_id: z.string(), canary_id: z.string(), judge_verdict: z.string() }),
  },
  "pair-verdicts": {
    family: "content-similarity-judge", version: "2026-11-30",
    payload: SimilarityPairRowSchema,
  },
  "threshold-history": {
    family: "content-similarity-judge", version: "2026-11-30",
    payload: SimilarityThresholdStoredRowSchema,
  },
} as const;
type Name = keyof typeof ledgers;
type Period = "yearly" | "monthly" | "daily";
type Stored = { identity: WriterIdentity; row: { date: string; run_id: string; version: string } & Record<string, unknown> };
type IndexEntry = { covers: string; rows: number; bytes: number; file_sha256?: string };

const repoRoot = resolve(import.meta.dir, "..", "..", "..");
const hash = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
// The first UTC day the reader does not open for a ledger, whatever its ceiling is today.
const versionAfterCeiling = (name: Name) => new Date(Date.parse(`${resolveCouncilLedger(name).version}T00:00:00Z`) + 86_400_000)
  .toISOString().slice(0, 10);

async function write(path: string, data: Uint8Array | string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

async function withState(run: (state: string, read: ReturnType<typeof openCouncilLedgerReader>) => Promise<void>) {
  const root = join(repoRoot, "packages", "ledger-file-writer", `.council-reader-${randomUUID()}`);
  await mkdir(root);
  try {
    const state = join(root, "state");
    await run(state, openCouncilLedgerReader(repoRoot, "config", state));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function writer(run_id: string, attempt: number, legacy = false) {
  return WriterIdentitySchema.parse({
    run_id, attempt, job: legacy ? "save_council_results" : null,
    pipeline_name: legacy ? null : "council", task_name: legacy ? null : "collect",
    shard: 0, producer: "tests.council-ledger-reader", git_sha: "a".repeat(40),
  });
}

function stored(name: Name, date: string, run: number, extras: Record<string, unknown>, attempt = 1, legacy = false): Stored {
  const identity = writer(`${date}-${run}`, attempt, legacy);
  const base = { date, version: ledgers[name].version, run_id: identity.run_id };
  const model = { scorer_model: "encoder", cosine_weight: 1, config_versions: '{"judges/similarity.json":"2026-12-21"}' };
  const payload = name === "pair-verdicts" ? {
    ...model, work_part_index: 0, pair_key: shaText("a".repeat(64) + "b".repeat(64)),
    left_url_key: "a".repeat(64), right_url_key: "b".repeat(64),
    similarity_score: 0.8, cosine: 0.8, headline: false, bucket: "middle_coarse",
    slice_low: 0.7, slice_high: 0.9, slice_pairs_available: 2, slice_pairs_judged: 1,
    lower_threshold_in_force: 0.7, upper_threshold_in_force: 0.9,
  } : name === "threshold-history" ? {
    ...model, lower_threshold_before: 0.7, lower_share_level: 0.25, lower_nights_used: 0, lower_usable_pairs_used: 0,
    lower_pull_centre: 1, lower_nights_beyond_ignore_range: 0,
    lower_move_limited_by: "none", lower_held_because: "not_enough_evidence", lower_threshold_after: 0.7,
    upper_threshold_before: 0.9, upper_share_level: 0.9, upper_nights_used: 0, upper_usable_pairs_used: 0,
    upper_pull_centre: 1, upper_nights_beyond_ignore_range: 0,
    upper_move_limited_by: "none", upper_held_because: "not_enough_evidence", upper_threshold_after: 0.9,
    runners_expected: 1, runners_reported: 0, pairs_dealt: 0, pairs_valid: 0, pairs_agreed: 0,
    pairs_unreadable: 0, pairs_refused: 0, pairs_abandoned: 0,
  } : {};
  const value = { ...base, ...payload, ...extras };
  const row = name === "pair-verdicts" || name === "threshold-history"
    ? admitSimilarityJudgeRow(name, value, { mode: "write", date, run_id: identity.run_id, attempt }) : value;
  return { identity, row: row as Stored["row"] };
}

function unitId(name: Name, covers: string, writer: WriterIdentity) {
  return createUnitId({
    ledger: name, covers, runId: writer.run_id, job: writer.job, pipelineName: writer.pipeline_name,
    taskName: writer.task_name, shard: writer.shard, producer: writer.producer,
  });
}

async function file(
  state: string, name: Name, covers: string, storedRows: Stored[], clock: number,
  options: { period?: Period; legacy?: boolean; format?: "json"; digest?: string; fileVersion?: string;
    payload?: z.ZodType } = {},
) {
  const { family, payload, version } = ledgers[name];
  const period = options.period ?? null;
  const identity = period === null ? storedRows[0]!.identity : writer("2026-12-06-1", 1, options.legacy);
  const unit = unitId(name, covers, identity);
  const fileId = createFileId({ unit, attempt: identity.attempt, writtenAtMs: clock });
  const envelopeVersion = options.legacy ? "2026-10-10" : undefined;
  const columns = appendIdentityColumns(describeObjectSchema(options.payload ?? payload).fields, envelopeVersion);
  const rows = storedRows.map(({ identity, row }) => {
    const cells = { ...buildIdentityCells(name, row.date, identity, unitId(name, row.date, identity)), ...row };
    return Object.fromEntries(columns.map(({ name }) => [name, cells[name as keyof typeof cells]]));
  });
  const content = serializeRowsBytes(rows, columns);
  const compression = options.format ? "none" : period === null ? "snappy" : "zstd";
  const metadata = buildEnvelopeMetadata({
    rowSchemaVersion: options.fileVersion ?? version, tier: period === null ? "raw" : "compact",
    ledger: name, covers, period, writtenAtMs: clock, identity, unitId: unit, fileId,
    contentSha256: options.digest ?? hash(content), writerVersion: "test-fixture",
    compression, builtFrom: period === null ? null : 1,
  });
  if (envelopeVersion !== undefined) {
    metadata.set("envelope_version", envelopeVersion);
    metadata.set("writer", "idhazh.ledger.parquet");
  }
  if (options.format) metadata.set("writer", "idhazh.ledger.json_lines");
  const bytes = options.format
    ? Buffer.concat([Buffer.from(`${JSON.stringify(Object.fromEntries(metadata))}\n`), content])
    : (await serializeParquet(buildArrowTable(columns, rows), metadata, compression)).data;
  const suffix = options.format ?? "parquet";
  const split = covers.split("-");
  const path = period === null
    ? join(state, "raw", family, name, ...split, `${fileId}.${suffix}`)
    : join(state, "compact", family, name, period, ...split.slice(0, -1),
      ...(period === "yearly" ? [covers] : []), `${split.at(-1)!}.${suffix}`);
  await write(path, bytes);
  return { path, entry: { covers, rows: rows.length, bytes: bytes.byteLength, file_sha256: hash(bytes) } };
}

function index(
  state: string, name: Name, period: Period, entries: IndexEntry[], coverage: CompactCoverage[] = [],
) {
  return write(join(state, "compact", ledgers[name].family, name, "index", `${period}.json`),
    JSON.stringify({ version: COMPACT_INDEX_VERSION, ledger: name, period, entries, coverage }));
}

test("selects an exact historical JSON row layout for a named day", async () => {
  await withState(async (state) => {
    const date = "2026-12-06";
    const name = "canary-runs";
    const row = stored(name, date, 1, { canary_id: "one", stage_outcome: "summarized" });
    const saved = await file(state, name, date, [row], 10, { format: "json" });
    const schemaVersion = ledgers[name].version;
    const alternative = common.extend({ canary_id: z.string() });
    const result = await readLedgerDay<object>({
      ledger: name, day: date, rawFiles: [saved.path],
      contract: [
        { schema: alternative, schemaVersion },
        { schema: ledgers[name].payload, schemaVersion },
      ],
    });
    expect(result.rows.map(item => item.row)).toEqual([row.row]);
    await expect(readLedgerDay<object>({
      ledger: name, day: date, rawFiles: [saved.path],
      contract: [{ schema: alternative, schemaVersion }],
    })).rejects.toThrow("Ledger file cannot be decoded or validated");
  });
});

test("settles raw attempts by work unit before applying first-wins business keys", async () => {
  await withState(async (state, read) => {
    const day = "2026-12-06";
    const canary = (run: number, attempt: number, id: string, outcome: string) =>
      stored("canary-runs", day, run, { canary_id: id, stage_outcome: outcome }, attempt);
    await file(state, "canary-runs", day, [canary(1, 1, "omitted-on-retry", "summarized")], 10);
    await file(state, "canary-runs", day, [canary(1, 3, "same", "failed")], 20);
    await file(state, "canary-runs", day, [canary(2, 1, "same", "summarized")], 25);
    const winner = canary(1, 3, "same", "summarized");
    await file(state, "canary-runs", day, [winner, canary(1, 3, "same", "failed")], 30);
    await file(state, "canary-runs", day, [canary(1, 2, "same", "failed")], 40);
    const runs = await read("model-guardrails-canary-runs", [day, day, "2026-12-05"]);
    expect(runs.complete).toBe(true);
    expect(runs.rows.map(({ run_id, attempt, row }) => [run_id, attempt, row.canary_id, row.stage_outcome])).toEqual([
      [`${day}-2`, 1, "same", "summarized"],
      [`${day}-1`, 3, "same", "summarized"],
    ]);
    expect(runs.rows[1]!.row).toEqual(winner.row);

    const name = "canary-verdicts";
    const verdict = (run: number, label: string, attempt: number) =>
      stored(name, day, run, { canary_run_id: `${day}-1`, canary_id: "same", judge_verdict: label }, attempt);
    const first = verdict(8, "CLEAN", 1);
    await file(state, name, day, [verdict(9, "DERAILED", 4)], 2);
    await file(state, name, day, [first], 1);
    expect(await read(name, [day])).toEqual({
      complete: true, rows: [{ date: day, run_id: first.row.run_id, attempt: 1, row: first.row }],
    });
  });
});

test("reads a night's ratings and the judged day's item health back through the ledger door", async () => {
  await withState(async (state, read) => {
    const day = "2027-01-02";
    const registry = await readCouncilRegistry(join(repoRoot, "config"));
    async function save<T extends object>(
      ledger: string, contract: LedgerRowContract<T>, rows: T[], attempt: number,
    ) {
      const written = await persistLedger({
        ledger, rowContract: contract, outputRoot: state, period: { tier: "raw", covers: day }, rows,
        writerContext: writer(`${day}-1`, attempt, true),
        registryEntry: registerCouncilLedger(registry, resolveCouncilLedger(ledger)),
        ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
      });
      expect(written.status).toBe("written");
    }
    const itemHealth = ItemHealthRowContract.schema.parse({
      date: day, run_id: `${day}-1`, item_id: "ai-01", url_key: "a".repeat(64), source_id: "example-lab",
      stage: "publish", outcome: "ok", source_words_before_cap: 900,
    });
    const article = SummaryQualityRatingRowContract.schema.parse({
      date: day, run_id: `${day}-1`, case_kind: "article", item_id: "ai-01", digest_run_id: `${day}-1`,
      length_bucket: "medium", judge_model_id: "judge-model", instrument_id: "prompts-a", consistency: 1,
      informativeness: 2, coherence: 2, fluency: 2, sentences_total: 5, sentences_unsupported: 1,
      key_facts_total: 5, key_facts_kept: 5, consistency_reason: "Says 500; the article says 50.",
      informativeness_reason: null, coherence_reason: null, fluency_reason: null, missed_faults: null,
      skip_reason: null,
    });
    const selfCheck = SummaryQualityRatingRowContract.schema.parse({
      ...article, case_kind: "self_check", length_bucket: null, consistency: 2, consistency_reason: null,
      sentences_unsupported: 0, missed_faults: [],
    });

    await save("item-health", ItemHealthRowContract, [itemHealth], 1);
    await save("summary-quality-ratings", SummaryQualityRatingRowContract, [article, selfCheck], 1);
    const ratings = await read("summary-quality-ratings", [day]);
    expect([ratings.complete, ratings.rows.map(({ row }) => row)]).toEqual([true, [article, selfCheck]]);
    const health = await read("item-health", [day]);
    expect([health.complete, health.rows.map(({ row }) => row)]).toEqual([true, [itemHealth]]);

    // A re-run of the same council run replaces what its first attempt filed.
    const again = { ...article, consistency: 2 as const, consistency_reason: null, sentences_unsupported: 0 };
    await save("summary-quality-ratings", SummaryQualityRatingRowContract, [again, selfCheck], 2);
    expect((await read("summary-quality-ratings", [day])).rows.map(({ attempt, row }) => [attempt, row]))
      .toEqual([[2, again], [2, selfCheck]]);
  });
});

test("chooses yearly, monthly, and daily sources ahead of raw and honors quiet and lost days", async () => {
  await withState(async (state, read) => {
    const name = "pair-verdicts";
    const pair = (day: string, run: number, part = 0, version = "2026-11-30") =>
      stored(name, day, run, { work_part_index: part, version });
    const yearDay = "2026-11-15", monthDay = "2027-02-09", packedDay = "2027-03-04";
    const quiet = "2027-03-05", lost = "2027-03-06", lostInYear = "2026-11-16";
    const first = pair(yearDay, 1, 0, "2026-11-18");
    const yearly = await file(state, name, "2026", [first, pair("2026-10-14", 2), pair(yearDay, 1, 1)], 1, { period: "yearly" });
    const monthly = await file(state, name, "2027-02", [pair(monthDay, 1)], 1, { period: "monthly", format: "json" });
    const daily = await file(state, name, packedDay, [pair(packedDay, 1)], 1, { period: "daily" });
    await index(state, name, "yearly", [{ ...yearly.entry, lost_days: [lostInYear] } as IndexEntry]);
    await index(state, name, "monthly", [monthly.entry]);
    await index(state, name, "daily", [
      { covers: yearDay, rows: 1, bytes: 12 }, // This file must not be opened.
      daily.entry,
    ], [
      { covers: quiet, state: "empty", lost_days: [], set_aside: 0 },
      { covers: lost, state: "lost", lost_days: [], set_aside: 0 },
    ]);
    await file(state, name, yearDay, [pair(yearDay, 5)], 1);
    await file(state, name, quiet, [pair(quiet, 4)], 1);
    const result = await read("content-similarity-judge-pair-verdicts", [packedDay, quiet, monthDay, yearDay, yearDay]);
    expect(result.complete).toBe(true);
    expect(result.rows.map(({ date, run_id, row }) => [date, run_id, row.work_part_index, row.version])).toEqual([
      [yearDay, first.row.run_id, 0, "2026-11-18"],
      [yearDay, first.row.run_id, 1, "2026-11-30"],
      [monthDay, `${monthDay}-1`, 0, "2026-11-30"],
      [packedDay, `${packedDay}-1`, 0, "2026-11-30"],
    ]);
    expect(await read(name, [lostInYear, lost])).toEqual({ rows: [], complete: false });
    const repaired = await read(name, [quiet], { rawOnly: true });
    expect(repaired.complete).toBe(true);
    expect(repaired.rows.map(row => row.run_id)).toEqual([`${quiet}-4`]);
  });
});

test("does not certify missing or changed compact bytes or allow an index to fall back silently", async () => {
  await withState(async (state, read) => {
    const name = "threshold-history";
    const day = "2026-11-15", missing = "2026-11-16";
    const earlier = stored(name, day, 1, { scorer_model: "retained", version: "2026-11-21" }, 2, true);
    const packed = await file(state, name, day, [earlier], 4, {
      period: "daily", fileVersion: "2026-11-21", legacy: true,
    });
    await file(state, name, missing, [stored(name, missing, 1, { scorer_model: "raw" })], 3);
    await index(state, name, "yearly", []);
    await index(state, name, "daily", [packed.entry]);
    const expected = { date: day, run_id: earlier.row.run_id, attempt: 2, row: earlier.row };
    expect(await read(name, [day])).toEqual({ rows: [expected], complete: false }); // Missing sibling index.
    await index(state, name, "monthly", []);
    expect(await read(name, [day])).toEqual({ rows: [expected], complete: true });
    await index(state, name, "daily", [packed.entry, { covers: missing, bytes: 1, rows: 1 }]);
    expect(await read(name, [missing])).toEqual({ rows: [], complete: false });
    expect((await read(name, [missing], { rawOnly: true })).rows).toHaveLength(1);
    await index(state, name, "daily", [{ ...packed.entry, rows: 2 }]);
    expect(await read(name, [day])).toEqual({ rows: [], complete: false });
    await index(state, name, "daily", [packed.entry]);
    const data = await readFile(packed.path);
    data[4] = data[4]! ^ 1;
    await writeFile(packed.path, data);
    expect(await read(name, [day])).toEqual({ rows: [], complete: false });
  });
});

test("filters unverified raw evidence and refuses to follow a linked day", async () => {
  await withState(async (state, read) => {
    const name = "pair-verdicts";
    const day = "2026-12-05", linked = "2026-12-06";
    const pair = (run: number) =>
      stored(name, day, run, { work_part_index: 0 });
    const valid = await file(state, name, day, [pair(1)], 1);
    await file(state, name, day, [pair(2)], 2, { digest: "0".repeat(64) });
    await file(state, name, day, [pair(3)], 3, { fileVersion: versionAfterCeiling(name) });
    const result = await read(name, [day]);
    expect(result.complete).toBe(false);
    expect(result.rows.map(row => row.run_id)).toEqual([`${day}-1`]);
    await symlink(dirname(valid.path), join(dirname(dirname(valid.path)), "06"), "junction");
    expect(await read(name, [linked])).toEqual({ rows: [], complete: false });
    await expect(read(name, ["2026-02-30"])).rejects.toThrow();
    await expect(read("holdout-pairs", [day])).rejects.toThrow("Not a registered Council input ledger");
  });
});

test("a pinned read names the ledger whose own bytes failed and leaves a fault of the source unnamed", async () => {
  await withState(async state => {
    const day = "2026-12-05";
    const pinned = (source = localCouncilLedgerSource(state)) => openCouncilLedgerReader(repoRoot, "config", { ...source, pinned: true });
    const failure = (read: Promise<unknown>) => read.then(() => undefined, (error: unknown) => error);

    const pair = stored("pair-verdicts", day, 1, { work_part_index: 0 });
    await file(state, "pair-verdicts", day, [pair], 1, { fileVersion: versionAfterCeiling("pair-verdicts") });
    const ahead = await failure(pinned()("pair-verdicts", [day]));
    expect(ahead).toBeInstanceOf(CouncilLedgerEvidenceRefused);
    expect(ahead).toMatchObject({ ledger: "pair-verdicts" });

    await write(join(state, "raw", "content-similarity-judge", "threshold-history", ...day.split("-"), "stray.txt"), "no writer names this");
    expect(await failure(pinned()("threshold-history", [day]))).toMatchObject({ ledger: "threshold-history" });

    await write(join(state, "compact", "model-guardrails", "canary-runs", "index", "yearly.json"), "not an index");
    expect(await failure(pinned()("canary-runs", [day]))).toMatchObject({ ledger: "canary-runs" });

    const tree = new CouncilLedgerSourceCorrupt("A pinned Council source is not a plain Git blob");
    const broken = { ...localCouncilLedgerSource(state), members: async () => { throw tree; } };
    const thrown = await failure(pinned(broken)("canary-verdicts", [day]));
    expect(thrown).toBe(tree);
    expect(thrown).not.toBeInstanceOf(CouncilLedgerEvidenceRefused);
  });
});

test("native judge readers admit historical and same-day missing nullable cells without projection", async () => {
  await withState(async (state, read) => {
    const day = "2026-12-21";
    let clock = 0;
    for (const name of ["pair-verdicts", "threshold-history"] as const) {
      const schema = ledgers[name].payload;
      const historical = z.strictObject(Object.fromEntries(Object.entries(schema.shape)
        .filter(([, field]) => !field.safeParse(undefined).success)));
      for (const version of ["2026-11-18", "2026-12-21"]) {
        for (const format of [undefined, "json"] as const) {
          const row = stored(name, day, ++clock, { version });
          const saved = await file(state, name, day, [row], clock, {
            fileVersion: version, payload: historical, ...(format ? { format } : {}),
          });
          // A projection supplied by a caller must not erase the native evidence.
          const projected = { schema: common, schemaVersion: "2026-12-21", projectedFields: ["version", "date", "run_id"] };
          expect((await readLedgerFile(saved.path, name, projected)).rows[0]?.row).toEqual(row.row);
          const native = await readLedgerDay<object>({
            ledger: name, day, rawFiles: [saved.path], contract: { schema, schemaVersion: "2026-12-21" },
          });
          expect(native.rows[0]?.row).toEqual(row.row);
        }
      }
      const council = await read(name, [day], { rawOnly: true });
      expect(council.complete).toBe(true);
      expect(council.rows).toHaveLength(4);
      expect(council.rows.every(held => held.row.version === "2026-11-18" || held.row.version === "2026-12-21")).toBe(true);
    }
  });
});

test("judge readback verifies retired cells and stored identities before admitting business rows", async () => {
  await withState(async (state) => {
    const name = "threshold-history", day = "2026-12-21";
    const schema = SimilarityThresholdStoredRowSchema;
    const payload = z.strictObject({ ...schema.shape, lower_move: z.number() });
    const value = stored(name, day, 1, {});
    value.row.lower_move = 7;
    value.row.run_id = `${day}-9`;
    const saved = await file(state, name, day, [value], 1, { format: "json", payload });
    const contract = { schema, schemaVersion: "2026-12-21" };
    const decoded = await readLedgerFile(saved.path, name, contract);
    expect(decoded.rows[0]?.row).not.toHaveProperty("lower_move");
    expect(decoded.rows[0]?.identity.run_id).toBe(`${day}-9`);
    const original = await readFile(saved.path, "utf8");
    const changed = original.replace('"lower_move":7', '"lower_move":8');
    expect(changed).not.toBe(original);
    await writeFile(saved.path, changed);
    await expect(readLedgerFile(saved.path, name, contract)).rejects.toThrow();

    for (const format of [undefined, "json"] as const) {
      const invalid = stored(name, day, 2, {});
      invalid.row.attempt = 3;
      const wrongIdentity = await file(state, name, day, [invalid], format ? 3 : 2, format ? { format } : {});
      await expect(readLedgerFile(wrongIdentity.path, name, contract)).rejects.toThrow();
    }
  });
});

test("judge readers refuse unknown cells and chat diagnostics while preserving historical token evidence", async () => {
  await withState(async state => {
    const day = "2026-12-21";
    for (const name of ["pair-verdicts", "threshold-history"] as const) {
      const value = stored(name, day, 1, {});
      value.row.unrecognized_diagnostic = null;
      const payload = z.strictObject({ ...ledgers[name].payload.shape, unrecognized_diagnostic: z.string().nullable() });
      for (const format of [undefined, "json"] as const) {
        const saved = await file(state, name, day, [value], format ? 2 : 1, { payload, ...(format ? { format } : {}) });
        await expect(readLedgerFile(saved.path, name, {
          schema: common, schemaVersion: "2026-12-21", projectedFields: ["version", "date", "run_id"],
        })).rejects.toThrow();
      }
    }
    const pair = stored("pair-verdicts", day, 1, {
      verdict: "NO", verdict_swapped: "NO", readings_agree: true,
      judge_model: "judge", prompt_digest: "c".repeat(64), grammar_digest: "d".repeat(64),
      grammar_applied: true, judge_policy_version: "2026-11-30",
      first_token_margin: 0.25, first_token_probabilities: '{"YES":0.25}', tokens_in: 3, tokens_out: 2,
    });
    const contract = { schema: SimilarityPairRowSchema, schemaVersion: "2026-12-21" };
    for (const format of [undefined, "json"] as const) {
      const saved = await file(state, "pair-verdicts", day, [pair], format ? 4 : 3, format ? { format } : {});
      const [held] = (await readLedgerFile(saved.path, "pair-verdicts", contract)).rows;
      expect(held?.row.first_token_probabilities).toBe('{"YES":0.25}');
      expect(held?.row.tokens_in).toBe(3);
      const chat = { ...pair, row: { ...pair.row, judge_policy_version: "2026-12-21" } };
      const refused = await file(state, "pair-verdicts", day, [chat], format ? 6 : 5, format ? { format } : {});
      await expect(readLedgerFile(refused.path, "pair-verdicts", contract)).rejects.toThrow();
    }
  });
});

test("threshold admission uses the original compact row attempt and preserves diagnostic strings", async () => {
  await withState(async state => {
    const name = "threshold-history", day = "2026-12-21";
    const value = stored(name, day, 9, {}, 2);
    const draw = {
      version: "2026-11-29", date: day, run_id: value.row.run_id, attempt: 2,
      merge_floor: 0.9, lower_anchor: 0.7, lower_threshold: 0.7, half_width: 0.05, pair_budget: 10,
      slices: [
        { bucket: "fully_dissimilar", low: -1, high: 0.65 },
        { bucket: "lower_thin", low: 0.65, high: 0.75 },
        { bucket: "middle_coarse", low: 0.75, high: 0.85 },
        { bucket: "upper_thin", low: 0.85, high: 0.95 },
        { bucket: "fully_similar", low: 0.95, high: 1 },
      ],
    };
    value.row.draw_sampling = canonicalSimilarityJson(draw, false);
    value.row.canary_answers = '{"known":["NO","NO",null,null,0,0]}';
    value.row.canary_reasons = '{"known":["Different event.",null]}';
    value.row.judge_feedback = "PRIVATE_INVALID_FEEDBACK";
    const contract = { schema: SimilarityThresholdStoredRowSchema, schemaVersion: "2026-12-21" };
    expect(() => admitSimilarityJudgeRow(name, value.row, {
      mode: "write", date: day, run_id: value.row.run_id, attempt: 2,
    })).toThrow();
    await index(state, name, "yearly", []);
    await index(state, name, "monthly", []);
    for (const format of [undefined, "json"] as const) {
      const saved = await file(state, name, day, [value], format ? 2 : 1, { period: "daily", ...(format ? { format } : {}) });
      const original = await readFile(saved.path);
      const [held] = (await readLedgerFile(saved.path, name, contract)).rows;
      expect(held?.identity.attempt).toBe(2);
      expect(held?.row).toMatchObject({
        draw_sampling: value.row.draw_sampling, config_versions: value.row.config_versions,
        canary_answers: value.row.canary_answers, canary_reasons: value.row.canary_reasons, judge_feedback: null,
      });
      expect(await readFile(saved.path)).toEqual(original);
      await index(state, name, "daily", [saved.entry]);
      const council = await openCouncilLedgerReader(repoRoot, "config", state)(name, [day], { packedOnly: true });
      expect(council.complete).toBe(true);
      expect(council.rows[0]?.row.draw_sampling).toBe(value.row.draw_sampling);
      for (const change of [{ attempt: 1 }, { date: "2026-12-20" }, { run_id: `${day}-10` }]) {
        const wrong = { ...value, row: { ...value.row, judge_feedback: null,
          draw_sampling: canonicalSimilarityJson({ ...draw, ...change }, false) } };
        const refused = await file(state, name, day, [wrong], 3, { period: "daily", ...(format ? { format } : {}) });
        await expect(readLedgerFile(refused.path, name, contract)).rejects.toThrow();
      }
      await rm(saved.path);
    }
  });
});
