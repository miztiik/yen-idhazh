/** Does a compact file rebuilt without some UTC days keep every other row, its identity, its months and its layout? */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FeedHealthRowContract, HOST_HARDWARE_VERSION, HostHardwareRowSchema, LegacyHostFingerprintRowSchema,
} from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, readStoredLedgerFile, rebuildWithoutDays, writeCompactLedgerFile } from "../src";
import type { DoorLedgerDeclaration, StoredHostRow, StoredLedgerRow } from "../src";
import { held } from "./held-ledger-row";
import { COMPACTION, PINNED_MS, registryOf, SETTINGS, writeRaw, writerOf } from "./maintain-period-fixtures";

setDefaultTimeout(60_000);

const WRITER = writerOf("2026-12-22-1");
const roots: string[] = [];
afterAll(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "rebuild-without-days-"));
  roots.push(root);
  return root;
}

const feedRow = (day: string, feed: string) => held("feed-health", FeedHealthRowContract.schema.parse({
  run_id: `${day}-1`, date: day, feed_id: feed, checked_at: `${day}T01:00:00Z`, outcome: "ok",
}), { unit: 1, covers: day });

async function packed<Row extends object>(
  declaration: DoorLedgerDeclaration<Row> & { ledger: string }, period: "monthly" | "yearly", covers: string,
  rows: readonly StoredLedgerRow<Row>[],
) {
  const root = await folder();
  const months = [...new Set(rows.map(({ identity }) => identity.covers.slice(0, 7)))].sort();
  const written = await writeCompactLedgerFile<object>({
    ledger: declaration.ledger, registryEntry: registryOf(declaration.ledger), ledgerSettings: SETTINGS, outputRoot: root,
    period: { tier: "compact", period, covers, builtFrom: months.length }, writerContext: COMPACTION,
    rowContract: declaration.unionLayout?.chooseForRows(rows) ?? declaration.admission.contracts[0],
    chunks: months.map(month => ({ label: month, rows: rows.filter(({ identity }) => identity.covers.startsWith(month)) })),
    nowMs: PINNED_MS,
  });
  return { root, path: written.file.path };
}

async function rebuilt<Row extends object>(
  declaration: DoorLedgerDeclaration<Row> & { ledger: string }, source: { root: string; path: string }, days: string[],
) {
  const outputRoot = await folder();
  const written = await rebuildWithoutDays({
    root: source.root, path: source.path, declaration, registry: registryOf(declaration.ledger),
    settings: SETTINGS, days: new Set(days), writer: WRITER, outputRoot, nowMs: PINNED_MS,
  });
  const file = await readStoredLedgerFile({
    root: outputRoot, path: written.file.path, registration: registryOf(declaration.ledger), admission: declaration.admission,
  });
  return { written, file };
}

describe("a compact file rebuilt without some days", () => {
  const feedHealth = LEDGER_DECLARATIONS["feed-health"];
  const year = [feedRow("2026-01-01", "a"), feedRow("2026-01-02", "a"), feedRow("2026-02-03", "a"), feedRow("2026-02-03", "b")];

  test("keeps every other row and identity, one row group a month, and names the writer that rebuilt it", async () => {
    const source = await packed(feedHealth, "yearly", "2026", year);

    const { written, file } = await rebuilt(feedHealth, source, ["2026-01-02"]);

    expect(written.file.path).toBe(source.path);
    expect(file.rows).toEqual([year[0]!, year[2]!, year[3]!]);
    expect(file.rowGroups).toBe(2);
    expect(file.envelope.identity).toEqual(WRITER);
    expect(written.file.row_count).toBe(3);
  });

  test("is written empty rather than dropped when every row goes", async () => {
    const source = await packed(feedHealth, "yearly", "2026", year);

    const { file } = await rebuilt(feedHealth, source, ["2026-01-01", "2026-01-02", "2026-02-03"]);

    expect(file).toMatchObject({ rows: [], rowGroups: 0, covers: "2026", period: "yearly" });
  });

  test("refuses a raw file, which a prune takes whole", async () => {
    const root = await folder();
    const [raw] = await writeRaw({
      root, ledger: "feed-health", registry: registryOf("feed-health"), contract: FeedHealthRowContract,
      rows: [year[0]!.row], covers: "2026-01-01", writer: writerOf("2026-01-01-1"),
    });

    await expect(rebuilt(feedHealth, { root: join(root, "state"), path: raw!.slice("state/".length) }, ["2026-01-01"]))
      .rejects.toThrow("is a raw file, which is taken whole");
  });

  test("keeps an older generation's host cells while a row needs them, and drops them once none does", async () => {
    const host = LEDGER_DECLARATIONS["host-fingerprint"];
    const legacy = (day: string) => held<StoredHostRow>("host-fingerprint", LegacyHostFingerprintRowSchema.parse({
      version: "2026-09-20", date: day, run_id: `${day}-1`, job: "work", shard: 0, cores: 2, threads: 4,
      mhz_at_probe: 2750, mhz_max: 3100, measured_at: `${day}T01:00:00Z`,
    }), { unit: 1, covers: day, job: "work" });
    const hardware = held<StoredHostRow>("host-fingerprint", HostHardwareRowSchema.parse({
      version: HOST_HARDWARE_VERSION, date: "2026-11-02", run_id: "2026-11-02-1", job: null, pipeline_name: "digest",
      task_name: "work", shard: 0, cpu_logical_processors: 4,
    }), { unit: 2, covers: "2026-11-02", job: null, pipeline: "digest", task: "work" });
    const source = await packed(host, "monthly", "2026-11", [legacy("2026-11-01"), hardware, legacy("2026-11-03")]);

    const kept = await rebuilt(host, source, ["2026-11-01"]);
    const narrowed = await rebuilt(host, source, ["2026-11-01", "2026-11-03"]);

    expect(kept.file.rows.map(({ identity }) => identity.covers)).toEqual(["2026-11-02", "2026-11-03"]);
    expect(kept.file.rows[1]!.row).toMatchObject({ cores: 2, mhz_max: 3100 });
    expect(narrowed.file.columns).not.toContain("cores");
    expect(narrowed.file.columns).toContain("cpu_logical_processors");
  });
});
