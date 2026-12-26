/** Do the two daily telemetry reads preserve packed history and settled observations? */
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { createFileId, createUnitId } from "@idhazh/ledger-file-writer";
import { buildArrowTable } from "../../../packages/ledger-file-writer/src/parquet/arrow-builder";
import { buildEnvelopeMetadata } from "../../../packages/ledger-file-writer/src/parquet/envelope-footer";
import { serializeRowsBytes } from "../../../packages/ledger-file-writer/src/parquet/row-digest";
import { serializeParquet } from "../../../packages/ledger-file-writer/src/parquet/wasm-serializer";
import type { LogicalField, ScalarKind } from "../../../packages/ledger-file-writer/src/parquet/row-digest";
import { buildIdentityCells } from "../../../packages/ledger-file-writer/src/row-identity";
import { readDayMetricsLedger } from "@idhazh/digest-publication/day-metrics-ledger";
import { prepare } from "../src/operator-ledger-layout";
import { prepareDayMetrics } from "../src/prepare-day-metrics";
import { readConsoleCheckerHistory } from "../src/read-console-checker-history";
import { readOperatorLedgerDays, readOperatorLedgerHistory } from "../src/read-operator-ledger";
import { readCompactPeriodOnce } from "../src/read-operator-ledger-days";

const root = resolve(import.meta.dir, "../../..");
const day = "2026-08-21";
type Name = "item-health" | "summary-quality-evals";
type Period = "daily" | "monthly" | "yearly";
type Row = Record<string, unknown>;

async function fixture(path: string): Promise<Row> {
  return JSON.parse(await readFile(join(root, "tests", "fixtures", "contracts", path), "utf8")) as Row;
}

async function withState(run: (state: string) => Promise<void>) {
  const state = join(root, "backend", "digest-publication", `.day-metrics-reader-${randomUUID()}`);
  await mkdir(state);
  try { await run(state); } finally { await rm(state, { recursive: true, force: true }); }
}

function writer(run: number, attempt = 1): WriterIdentity {
  return WriterIdentitySchema.parse({
    run_id: `${day}-${run}`, attempt, job: "work", shard: 0,
    producer: "tests.day-metrics", git_sha: "a".repeat(40),
  });
}

async function put(path: string, value: Uint8Array | string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value);
}

async function file(
  state: string, ledger: Name, rows: Row[], identity: WriterIdentity, clock: number,
  period?: Period, json = false, date = day,
) {
  const covers = period === "yearly" ? date.slice(0, 4) : period === "monthly" ? date.slice(0, 7) : date;
  const unitId = createUnitId({
    ledger, covers, runId: identity.run_id, job: identity.job, pipelineName: identity.pipeline_name,
    taskName: identity.task_name, shard: identity.shard, producer: identity.producer,
  });
  const fileId = createFileId({ unit: unitId, attempt: identity.attempt, writtenAtMs: clock });
  const stored = rows.map(row => ({
    ...buildIdentityCells(ledger, String(row.date), identity, createUnitId({
      ledger, covers: String(row.date), runId: identity.run_id, job: identity.job, pipelineName: identity.pipeline_name,
      taskName: identity.task_name, shard: identity.shard, producer: identity.producer,
    })), ...row,
  }));
  const columns: LogicalField[] = Object.keys(stored[0]!).map(name => {
    const sample = stored.map(row => row[name as keyof typeof row]).find(value => value !== null && value !== undefined);
    const scalar: ScalarKind = typeof sample === "boolean" ? "bool"
      : typeof sample === "number" ? Number.isInteger(sample) ? "int64" : "float64" : "string";
    return { name, nullable: true, type: { kind: "scalar", scalar, nullable: true } };
  });
  const contents = json
    ? Buffer.from(`${stored.map(row => JSON.stringify(row)).join("\n")}\n`)
    : serializeRowsBytes(stored, columns);
  const metadata = buildEnvelopeMetadata({
    rowSchemaVersion: "2026-12-08", tier: period ? "compact" : "raw", ledger, covers,
    period: period ?? null, writtenAtMs: clock, identity, unitId, fileId,
    contentSha256: createHash("sha256").update(contents).digest("hex"), writerVersion: "fixture",
    compression: json ? "none" : "snappy", builtFrom: period ? 1 : null,
  });
  if (json) metadata.set("writer", "idhazh.ledger.json_lines");
  const bytes = json
    ? Buffer.concat([Buffer.from(`${JSON.stringify(Object.fromEntries(metadata))}\n`), contents])
    : (await serializeParquet(buildArrowTable(columns, stored), metadata, "snappy")).data;
  const parts = covers.split("-");
  const leaf = parts.pop()!;
  const path = period
    ? join(state, "compact", ledger, period, ...(parts.length ? parts : [leaf]), `${leaf}.${json ? "json" : "parquet"}`)
    : join(state, "raw", ledger, ...covers.split("-"), `${fileId}.${json ? "json" : "parquet"}`);
  await put(path, bytes);
  return { covers, rows: rows.length, bytes: bytes.byteLength };
}

async function index(state: string, ledger: Name, period: Period, entries: Row[], coverage: Row[] = []) {
  await put(join(state, "compact", ledger, "index", `${period}.json`), JSON.stringify({
    version: COMPACT_INDEX_VERSION, ledger, period, entries, coverage,
  }));
}

test("checker history uses its own nearest predecessor within one bounded span", async () => {
  await withState(async state => {
    const template = await fixture("eval-row/high.json");
    for (const [date, version] of [
      ["2026-08-18", "old"], ["2026-08-19", "previous"], ["2026-08-21", "current"],
    ] as const) {
      await file(state, "summary-quality-evals", [{
        ...template, date, run_id: `${date}-1`, scorer_version: version,
      }], writer(1), 1, undefined, false, date);
    }
    const history = await readConsoleCheckerHistory({
      stateRoot: state, configRoot: join(root, "config"), anchor: day, windowDays: 2,
    });
    expect(history.first).toBe("2026-08-20");
    expect(history.versions).toEqual({
      "2026-08-19": ["previous"], "2026-08-20": [], "2026-08-21": ["current"],
    });
    expect(history.warnings).toEqual([]);
  });
});

test("prepares the named day record from settled ledger evidence", async () => {
  await withState(async state => {
    const clock = `${day}T08:00:00Z`;
    const row: Row = { ...await fixture("eval-row/high.json"), date: day, run_id: `${day}-1` };
    await file(state, "summary-quality-evals", [row], writer(1), 1);
    const prepared = await prepareDayMetrics({
      stateRoot: state, configRoot: join(root, "config"), date: day,
      day: {
        date: day, generated_at: clock, partial: false, items_planned: 0, items_failed: 0,
        runs: [{ n: 1, at: clock, run_id: `${day}-1`, completed_at: clock, items_added: 0 }],
        items: [],
      },
      manifest: {
        date: day, runs: [{
          run_id: `${day}-1`, n: 1, started_at: clock, completed_at: clock,
          status: "completed", commit_sha: "a".repeat(40), runner: "test",
          items_planned: 0, items_succeeded: 0, items_failed: 0, site_bytes: 0, site_files: 0,
        }],
      },
    });
    expect(prepared.write?.path).toBe("state/day-metrics/2026/08/21.json");
    const written = JSON.parse(new TextDecoder().decode(prepared.write!.bytes));
    expect(written).toMatchObject({
      date: day, items_published: 0, model_id: row.model_id,
      instruments: expect.arrayContaining([expect.objectContaining({ column: "hhem" })]),
    });
    expect(prepared.warnings).toEqual([]);
  });
});

test("refuses a compact file whose envelope names a different day", async () => {
  await withState(async state => {
    const other = "2026-08-20";
    const row = { ...await fixture("item-health-row/published.json"), date: other, run_id: `${other}-1` };
    const result = await file(state, "item-health", [row], writer(1), 1, "daily", true, other);
    await put(join(state, "compact", "item-health", "daily", "2026", "08", "21.json"),
      await readFile(join(state, "compact", "item-health", "daily", "2026", "08", "20.json")));
    await index(state, "item-health", "yearly", []);
    await index(state, "item-health", "monthly", []);
    await index(state, "item-health", "daily", [{ ...result, covers: day }]);
    const read = await readDayMetricsLedger({ stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "item-health" });
    expect(read.complete).toBe(false);
    expect(read.rows).toEqual([]);
    expect(read.warnings.map(warning => warning.kind)).toContain("compact");
  });
});

test("settles real raw files by attempt, measurement key and machine evidence", async () => {
  await withState(async state => {
    const evalFixture = await fixture("eval-row/high.json");
    const evalRow: Row = { ...evalFixture, date: day, run_id: `${day}-1` };
    const { source_words: sourceWords, ...oldNames } = evalRow;
    await file(state, "summary-quality-evals", [
      { ...oldNames, source_seen_word_count: sourceWords },
      { ...oldNames, source_seen_word_count: sourceWords, item_id: "ai-02", output_digest: "b".repeat(64) },
    ], writer(1, 1), 1);
    await file(state, "summary-quality-evals", [{ ...oldNames, source_seen_word_count: sourceWords, model_id: "retry" }], writer(1, 2), 2);
    await file(state, "summary-quality-evals", [{ ...evalRow, run_id: `${day}-2`, model_id: "duplicate" }], writer(2), 3);
    const scores = await readDayMetricsLedger({ stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "summary-quality-evals" });
    expect(scores.complete).toBe(true);
    expect(scores.rows).toHaveLength(1);
    expect(scores.rows[0]).toMatchObject({ model_id: "retry", source_words: sourceWords });
    expect(scores.rows[0]).not.toHaveProperty("unsupported_numbers");

    const health = { ...await fixture("item-health-row/published.json"), date: day, run_id: `${day}-1` };
    await file(state, "item-health", [health], writer(1), 4, undefined, true);
    await file(state, "item-health", [{ ...health, machine_job: "work", machine_shard: 0 }], writer(2), 5);
    const result = await readDayMetricsLedger({ stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "item-health" });
    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ machine_job: "work", machine_shard: 0 });
  });
});

test("reads historical coherence without reviving it in Parquet or JSON records", async () => {
  for (const json of [false, true]) {
    await withState(async state => {
      const fixtureRow = await fixture("eval-row/high.json");
      const row = { ...fixtureRow, date: day, run_id: `${day}-1`, coherence: 0.8 };
      await file(state, "summary-quality-evals", [row], writer(1), 1, undefined, json);
      const result = await readDayMetricsLedger({
        stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "summary-quality-evals",
      });
      expect(result.complete).toBe(true);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).not.toHaveProperty("coherence");
      expect(result.rows[0]).toMatchObject({
        hhem: fixtureRow.hhem, hhem_full: fixtureRow.hhem_full,
        hhem_delta: fixtureRow.hhem_delta, scorer_version: fixtureRow.scorer_version,
        output_digest: fixtureRow.output_digest,
      });
    });
  }
});

test("chooses the coarsest indexed period, ignores late raw and reports missing or lost evidence", async () => {
  await withState(async state => {
    const row: Row = { ...await fixture("eval-row/high.json"), date: day, run_id: `${day}-1` };
    const yearly = await file(state, "summary-quality-evals", [
      { ...row, model_id: "year" }, { ...row, date: "2026-08-22", model_id: "other-day" },
    ], writer(1), 1, "yearly", true);
    const monthly = await file(state, "summary-quality-evals", [{ ...row, model_id: "month" }], writer(1), 2, "monthly");
    const daily = await file(state, "summary-quality-evals", [{ ...row, model_id: "day" }], writer(1), 3, "daily");
    await file(state, "summary-quality-evals", [{ ...row, model_id: "late" }], writer(2), 4);
    await index(state, "summary-quality-evals", "yearly", [yearly]);
    await index(state, "summary-quality-evals", "monthly", [monthly]);
    await index(state, "summary-quality-evals", "daily", [daily]);
    const read = () => readDayMetricsLedger({ stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "summary-quality-evals" });
    const fromYear = await read();
    expect(fromYear.rows.map(held => held.model_id)).toEqual(["year"]);
    await index(state, "summary-quality-evals", "yearly", []);
    expect((await read()).rows[0]?.model_id).toBe("month");
    await index(state, "summary-quality-evals", "monthly", []);
    expect((await read()).rows[0]?.model_id).toBe("day");
    await index(state, "summary-quality-evals", "daily", [], [{ covers: day, state: "lost", lost_days: [], set_aside: 0 }]);
    const lost = await read();
    expect(lost.rows).toEqual([]);
    expect(lost.warnings.map(warning => warning.kind)).toEqual(["lost"]);
    await index(state, "summary-quality-evals", "daily", [{ ...daily, covers: day }]);
    await rm(join(state, "compact", "summary-quality-evals", "daily", "2026", "08", "21.parquet"));
    const missing = await read();
    expect(missing.rows).toEqual([]);
    expect(missing.warnings.map(warning => warning.kind)).toEqual(["compact"]);
  });
});

test("one bounded read admits a shared compact month once and filters each requested day", async () => {
  await withState(async state => {
    const secondDay = "2026-08-22";
    const template = await fixture("eval-row/high.json");
    const first = { ...template, date: day, run_id: `${day}-1` };
    const second = {
      ...template, date: secondDay,
      item_id: "ai-02", output_digest: "b".repeat(64),
    };
    const monthly = await file(
      state, "summary-quality-evals", [first, second], writer(1), 1, "monthly",
    );
    await index(state, "summary-quality-evals", "yearly", []);
    await index(state, "summary-quality-evals", "monthly", [monthly]);
    await index(state, "summary-quality-evals", "daily", []);

    const cache = new Map();
    const declared = await prepare({
      stateRoot: state, configRoot: join(root, "config"), ledger: "summary-quality-evals",
    });
    const firstRead = await readCompactPeriodOnce(
      state, declared.registration, declared.declaration, "monthly", "2026-08", cache,
    );
    const secondRead = await readCompactPeriodOnce(
      state, declared.registration, declared.declaration, "monthly", "2026-08", cache,
    );
    expect(secondRead).toBe(firstRead);

    const result = await readOperatorLedgerDays({
      stateRoot: state, configRoot: join(root, "config"), ledger: "summary-quality-evals",
      dates: [day, secondDay], packedOnly: true,
    });
    expect(result.rows.map(row => (row as Row).date)).toEqual([day, secondDay]);
    expect(result.complete).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

test("warns and continues when an index or one raw file cannot be read", async () => {
  await withState(async state => {
    const row: Row = { ...await fixture("eval-row/high.json"), date: day, run_id: `${day}-1` };
    await file(state, "summary-quality-evals", [row], writer(1), 1);
    await put(join(state, "raw", "summary-quality-evals", "2026", "08", "21", "bad.parquet"), "not a ledger");
    await put(join(state, "compact", "summary-quality-evals", "index", "yearly.json"), "not an index");
    const result = await readDayMetricsLedger({
      stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "summary-quality-evals",
    });
    expect(result.rows.map(held => held.model_id)).toEqual([String(row.model_id)]);
    expect(result.complete).toBe(false);
    expect(result.warnings.map(warning => warning.kind)).toEqual([
      "index", "index-missing", "index-missing", "raw",
    ]);
  });
});

test("a missing daily index makes a partially indexed ledger incomplete", async () => {
  await withState(async state => {
    const row: Row = { ...await fixture("eval-row/high.json"), date: day, run_id: `${day}-1` };
    await file(state, "summary-quality-evals", [row], writer(1), 1);
    await index(state, "summary-quality-evals", "yearly", []);
    await index(state, "summary-quality-evals", "monthly", []);

    const result = await readDayMetricsLedger({
      stateRoot: state, configRoot: join(root, "config"), date: day, ledger: "summary-quality-evals",
    });

    expect(result.rows).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(result.warnings).toEqual([{
      ledger: "summary-quality-evals",
      date: day,
      path: "compact/summary-quality-evals/index/daily.json",
      kind: "index-missing",
    }]);
  });
});

test("degrades when named raw and compact paths are not regular entries", async () => {
  await withState(async state => {
    const row: Row = { ...await fixture("eval-row/high.json"), date: day, run_id: `${day}-1` };
    const rawDay = join(state, "raw", "summary-quality-evals", ...day.split("-"));
    await put(rawDay, "not a directory");
    const raw = await readDayMetricsLedger({
      stateRoot: state, configRoot: join(root, "config"), date: day,
      ledger: "summary-quality-evals",
    });
    expect(raw.rows).toEqual([]);
    expect(raw.warnings.map(warning => warning.kind)).toEqual(["raw"]);

    await rm(rawDay);
    const compact = await file(
      state, "summary-quality-evals", [row], writer(1), 1, "daily",
    );
    await index(state, "summary-quality-evals", "yearly", []);
    await index(state, "summary-quality-evals", "monthly", []);
    await index(state, "summary-quality-evals", "daily", [compact]);
    const candidate = join(
      state, "compact", "summary-quality-evals", "daily", "2026", "08", "21.parquet",
    );
    await rm(candidate);
    await mkdir(candidate, { recursive: true });
    const named = await readDayMetricsLedger({
      stateRoot: state, configRoot: join(root, "config"), date: day,
      ledger: "summary-quality-evals",
    });
    expect(named.rows).toEqual([]);
    expect(named.warnings.map(warning => warning.kind)).toEqual(["compact"]);
    const history = await readOperatorLedgerHistory({
      stateRoot: state, configRoot: join(root, "config"), ledger: "summary-quality-evals",
    });
    expect(history.rows).toEqual([]);
    expect(history.warnings.map(warning => warning.kind)).toEqual(["compact"]);
  });
});

test("history orders an earlier raw day before a later compact period", async () => {
  await withState(async state => {
    const fixtureRow = await fixture("eval-row/high.json");
    const earlyDate = "2026-08-20";
    const laterDate = "2026-09-01";
    const early = {
      ...fixtureRow,
      date: earlyDate,
      run_id: `${earlyDate}-1`,
      model_id: "earlier-raw",
    };
    const later = {
      ...fixtureRow,
      date: laterDate,
      run_id: `${laterDate}-1`,
      model_id: "later-compact",
    };
    await file(state, "summary-quality-evals", [early], writer(1), 1, undefined, false, earlyDate);
    const monthly = await file(
      state, "summary-quality-evals", [later], writer(2), 2, "monthly", false, laterDate,
    );
    await index(state, "summary-quality-evals", "yearly", []);
    await index(state, "summary-quality-evals", "monthly", [monthly]);
    await index(state, "summary-quality-evals", "daily", []);

    const result = await readOperatorLedgerHistory({
      stateRoot: state, configRoot: join(root, "config"), ledger: "summary-quality-evals",
    });

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ date: earlyDate, model_id: "earlier-raw" });
  });
});

test("history reports a compact gap even when its raw day is still readable", async () => {
  await withState(async state => {
    const template = await fixture("eval-row/high.json");
    const dates = ["2026-08-21", "2026-08-22", "2026-08-23"];
    const rows = dates.map((date, index) => ({
      ...template, date, run_id: `${date}-1`, model_id: `day-${index}`,
      output_digest: `${index + 1}`.repeat(64),
    }));
    const first = await file(
      state, "summary-quality-evals", [rows[0]!], writer(1), 1, "daily",
      false, dates[0]!,
    );
    const last = await file(
      state, "summary-quality-evals", [rows[2]!], writer(3), 3, "daily",
      false, dates[2]!,
    );
    await file(
      state, "summary-quality-evals", [rows[1]!], writer(2), 2,
      undefined, false, dates[1]!,
    );
    await index(state, "summary-quality-evals", "yearly", []);
    await index(state, "summary-quality-evals", "monthly", []);
    await index(state, "summary-quality-evals", "daily", [first, last]);

    const result = await readOperatorLedgerHistory({
      stateRoot: state, configRoot: join(root, "config"), ledger: "summary-quality-evals",
    });

    expect(result.rows.map(row => (row as Row).date)).toEqual(dates);
    expect(result.complete).toBe(false);
    expect(result.warnings).toEqual([{
      ledger: "summary-quality-evals",
      date: dates[1]!,
      path: "compact/summary-quality-evals/index/daily.json",
      kind: "index",
    }]);
  });
});
