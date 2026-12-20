/** Does bounded feed history preserve recorded-day selection and settlement? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION } from "../../../packages/common-contracts/src/schemas/ledger-index.schema";
import { FeedHealthRowSchema } from "../../../packages/common-contracts/src/schemas/feed-health.schema";
import { WriterIdentitySchema } from "../../../packages/common-contracts/src/schemas/envelope.schema";
import { PUBLISHER_IDENTITY_VERSION } from "../../../packages/common-contracts/src/version";
import { persistLedger } from "../../../packages/ledger-file-writer/src/persist-ledger";
import { decodeConsoleBandFeedFile } from "../src/console-band-decode-feed-file";
import { readConsoleBandFeedHistory } from "../src/console-band-read-feed-history";
import { selectConsoleBandFeedDays } from "../src/console-band-select-feed-days";
import { CompactIndexSchema } from "../../../packages/common-contracts/src/schemas/ledger-index.schema";

const root = resolve(import.meta.dir, "../../..");
const configRoot = join(root, "config");
const date = "2026-08-21";
const row = FeedHealthRowSchema.parse({
  run_id: `${date}-1`, date, feed_id: "one", checked_at: `${date}T08:00:00Z`,
  outcome: "transient", items: 0,
});
const registration = {
  name: "feed-health", family: "feed-health", grain: "raw-and-compact" as const,
  lifecycle_status: "active" as const, prefix: ["feed-health"],
};
const settings = { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "snappy" as const };
type Period = "yearly" | "monthly" | "daily";

async function inState(run: (state: string) => Promise<void>) {
  const state = join(root, "backend", "digest-publication", `.feed-history-${randomUUID()}`);
  await mkdir(state);
  try { await run(state); } finally { await rm(state, { recursive: true, force: true }); }
}

async function put(path: string, value: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value);
}

async function writeRaw(state: string, changes: Partial<typeof row>, attempt: number, shard: number, clock: number) {
  const day = changes.date ?? date;
  const identity = WriterIdentitySchema.parse({
    run_id: changes.run_id ?? row.run_id, attempt, job: "work", shard, producer: "tests.feed-health", git_sha: "a".repeat(40),
  });
  const result = await persistLedger({
    ledger: "feed-health", outputRoot: state, writerContext: identity, writtenAtMs: clock,
    rowContract: { schema: FeedHealthRowSchema, schemaVersion: PUBLISHER_IDENTITY_VERSION },
    registryEntry: registration, ledgerSettings: settings, period: { tier: "raw", covers: day },
    rows: [{ ...row, ...changes }],
  });
  if (result.status !== "written") throw new Error("Feed fixture did not write");
  return decodeConsoleBandFeedFile(await readFile(join(state, result.files[0]!.path)));
}

async function index(state: string, period: Period, entries: object[], coverage: object[] = []) {
  await put(join(state, "compact", "feed-health", "index", `${period}.json`), JSON.stringify({
    version: COMPACT_INDEX_VERSION, ledger: "feed-health", period, entries, coverage,
  }));
}

test("selects newest distinct recorded days from overlapping indexed periods", () => {
  const indexes = [
    { period: "yearly", entries: [{ covers: "2024", rows: 1, bytes: 1 }] },
    { period: "monthly", entries: [{ covers: "2025-02", rows: 1, bytes: 1 }] },
    { period: "daily", entries: [{ covers: "2025-02-28", rows: 1, bytes: 1 }, { covers: "2025-03-05", rows: 0, bytes: 0 }] },
  ].map(value => CompactIndexSchema.parse({
    version: COMPACT_INDEX_VERSION, ledger: "feed-health", coverage: [], ...value,
  }));
  expect(selectConsoleBandFeedDays(indexes, ["2025-03-03"], 4)).toEqual([
    "2025-02-26", "2025-02-27", "2025-02-28", "2025-03-03",
  ]);
  expect(selectConsoleBandFeedDays(indexes.slice(0, 1), [], 2)).toEqual(["2024-12-30", "2024-12-31"]);
  expect(() => selectConsoleBandFeedDays([], ["2025-02-30"], 1)).toThrow();
});

test("refuses unnamed raw history and settles attempts and productive observations", async () => {
  await inState(async state => {
    await writeRaw(state, { detail: "first" }, 1, 0, 1);
    await writeRaw(state, { detail: "retry", checked_at: `${date}T09:00:00Z` }, 2, 0, 2);
    const input = { stateRoot: state, configRoot, windowDays: 2, requiredDays: 1 };
    await expect(readConsoleBandFeedHistory(input)).rejects.toThrow("explicitly supplied");
    const retry = await readConsoleBandFeedHistory({ ...input, rawDays: [date] });
    expect(retry.rows.map(held => held.detail)).toEqual(["retry"]);
    await writeRaw(state, { detail: "latest", checked_at: `${date}T09:00:00Z` }, 2, 0, 3);
    const latest = await readConsoleBandFeedHistory({ ...input, rawDays: [date] });
    expect(latest.rows.map(held => held.detail)).toEqual(["latest"]);
    await writeRaw(state, { outcome: "ok", items: 2, detail: "productive" }, 1, 1, 4);
    const result = await readConsoleBandFeedHistory({ ...input, rawDays: [date] });
    expect(result.selectedDays).toEqual([date]);
    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ outcome: "ok", items: 2, detail: "productive" });
    expect((await readConsoleBandFeedHistory({ ...input, rawDays: [date], requiredDays: 2 })).complete).toBe(false);
    await put(join(state, "raw", "feed-health", "2026", "08", "21", "bad"), "not a ledger");
    const damaged = await readConsoleBandFeedHistory({ ...input, rawDays: [date] });
    expect(damaged.complete).toBe(false);
    expect(damaged.rows).toEqual(result.rows);
    expect(damaged.warnings.some(warning => warning.kind === "raw")).toBe(true);
  });
});

test("chooses yearly, then monthly, then daily indexed files for a shared day", async () => {
  await inState(async state => {
    const day = "2026-12-31";
    const raw = await writeRaw(state, {
      date: day, run_id: `${day}-1`, checked_at: `${day}T08:00:00Z`, detail: "raw",
    }, 1, 0, 1);
    for (const [period, covers] of [["yearly", "2026"], ["monthly", "2026-12"], ["daily", day]] as const) {
      const written = await persistLedger({
        ledger: "feed-health", outputRoot: state, writerContext: raw.envelope.identity, writtenAtMs: 2,
        rowContract: { schema: FeedHealthRowSchema, schemaVersion: PUBLISHER_IDENTITY_VERSION },
        registryEntry: registration, ledgerSettings: settings,
        period: { tier: "compact", period, covers, builtFrom: 1 },
        rows: [{ identity: raw.rows[0]!.identity, row: { ...raw.rows[0]!.row, detail: period } }],
      });
      if (written.status !== "written") throw new Error("Feed compact fixture did not write");
      await index(state, period, [{ covers, rows: 1, bytes: 1 }]);
    }
    const read = () => readConsoleBandFeedHistory({
      stateRoot: state, configRoot, windowDays: 1, requiredDays: 1, rawDays: [day],
    });
    expect((await read()).rows[0]?.detail).toBe("yearly");
    await index(state, "yearly", []);
    expect((await read()).rows[0]?.detail).toBe("monthly");
    await index(state, "monthly", []);
    expect((await read()).rows[0]?.detail).toBe("daily");
    await index(state, "daily", [], [{ covers: day, state: "empty" }]);
    const empty = await read();
    expect(empty.rows).toEqual([]);
    expect(empty.complete).toBe(false);
    await put(join(state, "compact", "feed-health", "index", "yearly.json"), "corrupt");
    const corrupt = await read();
    expect(corrupt.complete).toBe(false);
    expect(corrupt.warnings.some(warning => warning.kind === "index")).toBe(true);
  });
});

test("uses indexed compact evidence before raw, reporting missing and lost evidence", async () => {
  await inState(async state => {
    const raw = await writeRaw(state, { detail: "raw" }, 1, 0, 1);
    const writerContext = raw.envelope.identity;
    const compact = await persistLedger({
      ledger: "feed-health", outputRoot: state, writerContext, writtenAtMs: 2,
      rowContract: { schema: FeedHealthRowSchema, schemaVersion: PUBLISHER_IDENTITY_VERSION },
      registryEntry: registration, ledgerSettings: settings,
      period: { tier: "compact", period: "daily", covers: date, builtFrom: 1 },
      rows: [{ identity: raw.rows[0]!.identity, row: { ...row, detail: "compact" } }],
    });
    if (compact.status !== "written") throw new Error("Feed compact fixture did not write");
    await index(state, "yearly", []);
    await index(state, "monthly", []);
    await index(state, "daily", [{ covers: date, rows: 1, bytes: 1 }]);
    const input = { stateRoot: state, configRoot, windowDays: 1, requiredDays: 1, rawDays: [date] };
    const packed = await readConsoleBandFeedHistory(input);
    expect(packed.complete).toBe(true);
    expect(packed.rows[0]?.detail).toBe("compact");
    await writeFile(join(state, compact.files[0]!.path), "corrupt");
    const corrupt = await readConsoleBandFeedHistory(input);
    expect(corrupt.complete).toBe(false);
    expect(corrupt.rows).toEqual([]);
    expect(corrupt.warnings.some(warning => warning.kind === "compact")).toBe(true);
    await rm(join(state, compact.files[0]!.path));
    const missing = await readConsoleBandFeedHistory(input);
    expect(missing.complete).toBe(false);
    expect(missing.rows).toEqual([]);
    expect(missing.warnings.some(warning => warning.kind === "compact")).toBe(true);
    await index(state, "daily", [], [{ covers: date, state: "lost" }]);
    const lost = await readConsoleBandFeedHistory(input);
    expect(lost.complete).toBe(false);
    expect(lost.rows).toEqual([]);
    expect(lost.warnings.some(warning => warning.kind === "lost")).toBe(true);
  });
});

test("rejects indexed files whose envelope does not match the compact address", async () => {
  await inState(async state => {
    const raw = await writeRaw(state, { detail: "raw" }, 1, 0, 1);
    const common = {
      writerContext: raw.envelope.identity, writtenAtMs: 2,
      rowContract: { schema: FeedHealthRowSchema, schemaVersion: PUBLISHER_IDENTITY_VERSION },
      ledgerSettings: settings,
    };
    async function compact(name: string, period: Period, covers: string, ledger: "feed-health" | "item-health", day: string) {
      const outputRoot = join(state, "cases", name);
      const written = await persistLedger({
        ...common, outputRoot, ledger,
        registryEntry: { ...registration, name: ledger, family: ledger, prefix: [ledger] },
        period: { tier: "compact", period, covers, builtFrom: 1 },
        rows: [{
          identity: { ...raw.rows[0]!.identity, ledger, covers: day },
          row: { ...row, date: day },
        }],
      });
      if (written.status !== "written") throw new Error("Feed compact fixture did not write");
      return readFile(join(outputRoot, written.files[0]!.path));
    }
    const target = join(state, "compact", "feed-health", "daily", "2026", "08", "21.parquet");
    const valid = await compact("valid", "daily", date, "feed-health", date);
    const variants = [
      await compact("ledger", "daily", date, "item-health", date),
      await readFile(join(state, "raw", "feed-health", "2026", "08", "21", `${raw.envelope.file_id}.parquet`)),
      await compact("period", "monthly", "2026-08", "feed-health", date),
      await compact("covers", "daily", "2026-08-22", "feed-health", "2026-08-22"),
    ];
    await index(state, "yearly", []);
    await index(state, "monthly", []);
    await index(state, "daily", [{ covers: date, rows: 1, bytes: 1 }]);
    const input = { stateRoot: state, configRoot, windowDays: 1, requiredDays: 1, rawDays: [date] };
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, valid);
    expect((await readConsoleBandFeedHistory(input)).complete).toBe(true);
    for (const bytes of variants) {
      await writeFile(target, bytes);
      const result = await readConsoleBandFeedHistory(input);
      expect(result.complete).toBe(false);
      expect(result.rows).toEqual([]);
      expect(result.warnings).toEqual([{ kind: "compact", path: "compact/feed-health/daily/2026/08/21" }]);
    }
  });
});
