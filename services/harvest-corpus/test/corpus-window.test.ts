/** Does the rolling window spend only verified monthly replacements while retaining unchanged bytes? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { CORPUS_VERSION, CorpusSnapshotSchema } from "../src/declare-corpus-contracts";
import type { CorpusRow } from "../src/declare-corpus-contracts";
import { CorpusSettingsSchema } from "../src/load-corpus-settings";
import { encodePart, prepareCorpusUpdate } from "../src/prepare-corpus-update";
import type { VerifiedCorpus } from "../src/read-corpus-snapshot";
import type { CorpusCandidate } from "../src/select-corpus-articles";

const settings = CorpusSettingsSchema.parse(await Bun.file(new URL("../../../config/corpus-harvester/harvest-corpus.json", import.meta.url)).json());
const signal = new AbortController().signal;
const row = (n: number): CorpusRow => ({
  version: CORPUS_VERSION, url_key: createHash("sha256").update(String(n)).digest("hex"),
  captured_at: new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString(), text: `Saved body ${n}`, truncated: false,
});
const candidate = (n: number, wordCount = 3, sourceId = `feed-${n}`): CorpusCandidate => ({
  row: row(n), sourceId, wordCount,
});

function prepare(
  input: Omit<Parameters<typeof prepareCorpusUpdate>[0], "publishersByFeed">,
  publishersByFeed: ReadonlyMap<string, string> = new Map(input.candidates.map(({ sourceId }) => [sourceId, sourceId])),
) {
  return prepareCorpusUpdate({ ...input, publishersByFeed });
}

function baseline(count: number, month = "2026-11", evictions = 0): VerifiedCorpus {
  const parts = count === 0 ? [] : [encodePart(Array.from({ length: count }, (_, i) => row(i)))];
  return {
    manifestSha256: "a".repeat(64), parts,
    snapshot: CorpusSnapshotSchema.parse({
      version: CORPUS_VERSION, rows: count,
      parts: parts.map(part => ({ sha256: part.sha256, rows: part.rows.length, bytes: part.bytes.byteLength })),
      rotation_month: count === 0 ? null : month, month_capacity_rows: count === 0 ? null : settings.capacity_rows,
      month_refresh_percent: count === 0 ? null : settings.monthly_refresh_percent,
      opening_rows_remaining: count - evictions,
      evicted_keys_this_month: Array.from({ length: evictions }, (_, i) => row(10000 + i).url_key),
    }),
  };
}

test("fill 30 vacancies and replace only the next 50 oldest articles from 80 fresh candidates", () => {
  const result = prepare({
    baseline: baseline(4970), candidates: Array.from({ length: 80 }, (_, i) => candidate(5000 + i)),
    settings, month: "2026-12", signal,
  });
  expect(result.newRows).toBe(80);
  expect(result.evictedRows).toBe(50);
  expect(result.snapshot.rows).toBe(5000);
  expect(result.snapshot.opening_rows_remaining).toBe(4920);
  expect(result.snapshot.evicted_keys_this_month).toEqual(Array.from({ length: 50 }, (_, i) => row(i).url_key));
  expect(result.parts[0]!.rows[0]).toEqual(row(50));
});

test("a full window spends only its 20 remaining positions and keeps the month's policy", () => {
  const before = baseline(5000, "2026-12", 480);
  const result = prepare({
    baseline: before, candidates: Array.from({ length: 80 }, (_, i) => candidate(5000 + i)),
    settings: { ...settings, monthly_refresh_percent: 50 }, month: "2026-12", signal,
  });
  expect(result.newRows).toBe(20);
  expect(result.evictedRows).toBe(20);
  expect(result.snapshot.month_refresh_percent).toBe(10);
  expect(result.snapshot.evicted_keys_this_month.length).toBe(500);
});

test("held bytes and same-month evictions cannot be readmitted, but a new month opens fresh policy", () => {
  const before = baseline(5000, "2026-12", 500);
  const unchanged = prepare({
    baseline: before, candidates: [candidate(0), candidate(10000)], settings, month: "2026-12", signal,
  });
  expect(unchanged.status).toBe("unchanged");
  expect(unchanged.snapshot).toBe(before.snapshot);
  expect(unchanged.parts[0]!.bytes).toBe(before.parts[0]!.bytes);
  const next = prepare({
    baseline: before, candidates: [candidate(10000)], settings: { ...settings, monthly_refresh_percent: 1 },
    month: "2027-01", signal,
  });
  expect(next.newRows).toBe(1);
  expect(next.evictedRows).toBe(1);
  expect(next.snapshot.rotation_month).toBe("2027-01");
  expect(next.snapshot.month_refresh_percent).toBe(1);
  expect(next.snapshot.evicted_keys_this_month).toEqual([row(0).url_key]);
});

test("a no-change month retains its checkpoint and reports the specific full-window restriction", () => {
  const limited = prepare({ baseline: baseline(5000, "2026-12", 500), candidates: [candidate(9000)], settings, month: "2026-12", signal });
  expect(limited.status).toBe("monthly_limit_reached");
  const opening = baseline(5000, "2026-12");
  opening.snapshot.opening_rows_remaining = 0;
  expect(prepare({ baseline: opening, candidates: [candidate(9000)], settings, month: "2026-12", signal }).status).toBe("no_older_articles");
  const empty = baseline(0);
  expect(prepare({ baseline: empty, candidates: [], settings, month: "2027-01", signal }).snapshot.rotation_month).toBeNull();
});

test("changing capacity changes growth, while lowered capacity and byte excess refuse the entire update", () => {
  const before = baseline(2);
  const candidates = [candidate(10), candidate(11), candidate(12)];
  expect(prepare({ baseline: before, candidates, settings: { ...settings, capacity_rows: 4, monthly_refresh_percent: 0 }, month: "2026-12", signal }).newRows).toBe(2);
  expect(() => prepare({ baseline: before, candidates, settings: { ...settings, capacity_rows: 1 }, month: "2026-12", signal })).toThrow();
  expect(() => prepare({ baseline: before, candidates, settings: { ...settings, max_snapshot_bytes: 1 }, month: "2026-12", signal })).toThrow();
  expect(before.snapshot.rows).toBe(2);
  expect(before.parts[0]!.rows).toEqual([row(0), row(1)]);
});

test("a stored checkpoint may not spend more than its frozen monthly allowance or opening capacity", () => {
  const held = {
    version: CORPUS_VERSION, rows: 2, parts: [{ sha256: "a".repeat(64), rows: 2, bytes: 12 }],
    rotation_month: "2026-12", month_capacity_rows: 3, month_refresh_percent: 50, opening_rows_remaining: 1,
    evicted_keys_this_month: ["b".repeat(64)],
  };
  // floor(3 * 50 / 100) = 1, not two.
  for (const [change, accepted] of [
    [{}, true],
    [{ evicted_keys_this_month: ["b".repeat(64), "c".repeat(64)] }, false],
    [{ month_capacity_rows: 2, month_refresh_percent: 100, opening_rows_remaining: 2 }, false],
    [{ rows: 0, parts: [], opening_rows_remaining: 0, evicted_keys_this_month: [] }, false],
    [{ month_capacity_rows: 2, month_refresh_percent: 100 }, true],
    // Growth may exceed the frozen opening capacity.
    [{ month_capacity_rows: 1, month_refresh_percent: 0, evicted_keys_this_month: [] }, true],
  ] as const) {
    expect(CorpusSnapshotSchema.safeParse({ ...held, ...change }).success, JSON.stringify(change)).toBe(accepted);
  }
});

test("intact parts survive prefix eviction and appended parts obey exact LF byte bounds", () => {
  const before = baseline(4);
  before.parts = [encodePart([row(0), row(1)]), encodePart([row(2), row(3)])];
  before.snapshot.parts = before.parts.map(part => ({ sha256: part.sha256, rows: part.rows.length, bytes: part.bytes.byteLength }));
  const result = prepare({
    baseline: before, candidates: [candidate(20)], month: "2026-12", signal,
    settings: { ...settings, capacity_rows: 4, monthly_refresh_percent: 50, max_part_bytes: before.parts[0]!.bytes.byteLength },
  });
  expect(result.parts[1]).toBe(before.parts[1]);
  expect(result.deleteParts).toEqual([before.parts[0]!.sha256]);
  expect(result.parts.every(part => part.bytes.byteLength <= before.parts[0]!.bytes.byteLength)).toBe(true);
  expect(new TextDecoder().decode(result.parts.at(-1)!.bytes).endsWith("\n")).toBe(true);
});

test("the publisher median drives a medium, short, medium, long mix without changing storage order", () => {
  const candidates = [
    candidate(40, 800), candidate(35, 800), candidate(30, 800, "second-feed"),
    candidate(25, 800), candidate(20, 400), candidate(5, 1200), candidate(2, 1600), candidate(1, 200),
    ...Array.from({ length: 10 }, (_, i) => candidate(100 + i, 3200, "noisy-feed")),
  ];
  const publishers = new Map(candidates.map(({ sourceId }) => [sourceId, sourceId]));
  publishers.set("second-feed", "feed-25");
  const input = { baseline: baseline(0), candidates, settings: { ...settings, capacity_rows: 4 }, month: "2026-12", signal };
  expect(prepare(input, publishers).parts.flatMap(part => part.rows)).toEqual([row(5), row(20), row(25), row(35)]);

  const narrower = { ...input.settings, selection: { ...settings.selection, length_spread_percent: 25 } };
  expect(prepare({ ...input, settings: narrower }, publishers).parts.flatMap(part => part.rows)).toEqual([row(25), row(35), row(40)]);
});

test("publisher limits leave unused replacement room for a later batch without extra evictions", () => {
  const before = baseline(4);
  const publishers = new Map([["first-feed", "one-publisher"], ["second-feed", "one-publisher"]]);
  const input = { settings: { ...settings, capacity_rows: 4, monthly_refresh_percent: 100 }, month: "2026-12", signal };
  const first = prepare({
    ...input, baseline: before, candidates: [candidate(21, 3, "second-feed"), candidate(20, 3, "first-feed")],
  }, publishers);
  expect(first).toMatchObject({ newRows: 1, evictedRows: 1 });
  expect(first.parts.flatMap(part => part.rows)).toEqual([row(1), row(2), row(3), row(20)]);

  const second = prepare({
    ...input, baseline: { ...before, snapshot: first.snapshot, parts: first.parts },
    candidates: [candidate(22, 3, "second-feed")],
  }, publishers);
  expect(second).toMatchObject({ newRows: 1, evictedRows: 1 });
  expect(second.parts.flatMap(part => part.rows)).toEqual([row(2), row(3), row(20), row(22)]);
});
