/** Does quality-led replacement work at capacity, including mid-month and on weak days? */
import { expect, test } from "bun:test";
import { ROLLING_CORPUS_VERSION, SCORED_CORPUS_ROW_VERSION } from "../src/declare-rolling-corpus";
import type { RollingCorpusRow, ScoredCorpusRow } from "../src/declare-rolling-corpus";
import { rotateCorpusArticles } from "../src/rotate-corpus-articles";
import type { RollingCandidate } from "../src/rotate-corpus-articles";
import { namedCorpusPart, readRollingCorpus } from "../src/read-rolling-corpus";
import { packRollingCorpus } from "../src/pack-rolling-corpus";
import { summarizeCorpusAge } from "../src/describe-corpus-snapshot";
import { findLengthBand } from "../src/find-length-band";

const signal = new AbortController().signal;
const now = "2026-12-30T00:00:00Z";
const policy = { capacityRows: 3, residenceDays: 30, graceDays: 7, headroomRows: 1,
  minSubstanceWords: 100, nearCopyShare: 0.9, probeWords: 120, phraseWords: 5 };
const resident = (text: string, admitted_at = "2026-12-12T00:00:00Z"):
  Extract<RollingCorpusRow, { version: typeof ROLLING_CORPUS_VERSION }> => ({
  version: ROLLING_CORPUS_VERSION, url_key: null, captured_at: admitted_at, admitted_at,
  text, publisher_id: "frequent", substance_share: 0.6, truncated: false,
});
const candidate = (text: string, substanceWords = 130, publisher_id = "rare"): RollingCandidate => ({
  row: { text, url_key: null, captured_at: now, publisher_id, truncated: false, substance_score: 1 },
  substanceWords,
});
// Bodies of a chosen length with distinct words, so only the length and the score tell them apart.
const body = (tag: string, words: number) => Array.from({ length: words }, (_, index) => `${tag}${index}`).join(" ");
const held = (tag: string, words: number, substance_share: number, admitted_at = now) =>
  ({ ...resident(body(tag, words), admitted_at), publisher_id: tag, substance_share });
const arrival = (tag: string, words: number, score: number): RollingCandidate => {
  const { row, substanceWords } = candidate(body(tag, words), words, tag);
  return { row: { ...row, substance_score: score }, substanceWords };
};
const wordCounts = (rows: Iterable<RollingCorpusRow>) =>
  [...rows].map(row => row.text.split(" ").length).sort((left, right) => left - right);

test("length buckets end at their word edges", () => {
  expect([500, 501, 1000, 1001].map(words => findLengthBand(body("w", words), [500, 1000]))).toEqual([0, 1, 1, 2]);
  expect(findLengthBand(body("w", 1001), undefined)).toBe(0);
});

test("long articles that outscore short ones cannot keep them out of a bucket below its floor", () => {
  const residents = ["a", "b", "c", "d", "e", "f"].map(tag => held(tag, 1100, 0.9));
  const candidates = [arrival("long", 1100, 1.5), ...["x", "y", "z"].map(tag => arrival(tag, 100, 0.1))];
  const run = (residenceDays: number) => rotateCorpusArticles({
    residents, candidates, credit: null, now, force: false, signal,
    policy: { ...policy, capacityRows: residents.length, residenceDays,
      lengthBands: { words: [500, 1000], floorShare: 1 / 3 } },
  });
  // One replacement is accrued: it goes to the short bucket, not to the better long article.
  expect(wordCounts(run(30).members)).toEqual([100, 1100, 1100, 1100, 1100, 1100]);
  // With room for all, short articles stop at their floor of two; above it the score decides.
  const roomy = run(1);
  expect(wordCounts(roomy.members)).toEqual([100, 100, 1100, 1100, 1100, 1100]);
  expect([...roomy.members].map(row => row.publisher_id)).toContain("long");
});

test("a full corpus never takes a length bucket below its floor", () => {
  const old = "2026-11-01T00:00:00Z";
  const short = { ...held("short", 100, 0, old), url_key: "a".repeat(64) };
  const residents = [short, ...["b", "c", "d"].map(tag => held(tag, 1100, 0.9, old))];
  const run = (candidates: RollingCandidate[], force = false, headroomRows = 0) => rotateCorpusArticles({
    residents, candidates, credit: null, now, force, signal,
    policy: { ...policy, capacityRows: residents.length, headroomRows,
      lengthBands: { words: [500, 1000], floorShare: 0.25 } },
  });
  // The short article is the weakest, and neither a stronger nor a forced long article takes its place.
  expect([...run([arrival("new", 1100, 1.5)]).members]).toContain(short);
  expect([...run([arrival("forced", 1100, 0)], true).members]).toContain(short);
  const longer = arrival("longer", 1100, 1.5);
  longer.row.url_key = short.url_key;
  expect([...run([longer]).members]).toEqual(residents);
  expect([...run([arrival("shorter", 100, 1)]).members]).not.toContain(short);
  const thinned = run([], false, 1);
  expect(thinned.members.size).toBe(residents.length - 1);
  expect([...thinned.members]).toContain(short);
});

test("the age summary reads five points in days since each article joined", () => {
  const rows = ["2026-12-30T00:00:00Z", "2026-12-28T00:00:00Z", "2026-12-20T00:00:00Z", "2026-12-29T12:00:00Z"]
    .map((admitted, index) => resident(`story ${index}`, admitted));
  expect(summarizeCorpusAge(rows, now)).toEqual({
    age_days_min: 0, age_days_p25: 0.4, age_days_median: 1.3, age_days_p75: 4, age_days_max: 10,
  });
  expect(summarizeCorpusAge([], now).age_days_median).toBeNull();
});

test("a full corpus admits a good article mid-month and gives an underrepresented publisher a tied slot", () => {
  const residents = ["report on gardening", "autumn weather forecast", "annual reading festival"].map(text => resident(text));
  const choices = [candidate("a new survey of nearby coastlines", 130, "frequent"), candidate("evidence from a glacial survey")];
  const result = rotateCorpusArticles({ residents, candidates: choices, policy, credit: null, now, force: false, signal });
  expect(result).toMatchObject({ newRows: 1, evictedRows: 1 });
  expect([...result.members].at(-1)?.publisher_id).toBe("rare");
  const sameInstant = rotateCorpusArticles({
    residents: [...result.members], candidates: [choices[0]!], policy, credit: result.credit, now, force: false, signal,
  });
  expect(sameInstant).toMatchObject({ newRows: 0, evictedRows: 0 });
});

test("weak supply leaves limited vacancies after grace without forcing a refill", () => {
  const residents = ["very old sports story", "very old science story", "very old legal story"]
    .map(text => resident(text, "2026-11-01T00:00:00Z"));
  const result = rotateCorpusArticles({
    residents, candidates: [candidate("short blurb", 3)], policy, credit: null, now, force: false, signal,
  });
  expect(result).toMatchObject({ newRows: 0, evictedRows: 1, qualityRejected: 1 });
  expect(result.members.size).toBe(policy.capacityRows - policy.headroomRows);
  const swapOnly = rotateCorpusArticles({
    residents, candidates: [], policy: { ...policy, headroomRows: 0 }, credit: null, now, force: false, signal,
  });
  expect(swapOnly).toMatchObject({ newRows: 0, evictedRows: 0 });
});

test("force bypasses quality and empty credit without expanding capacity or storing a copied body", () => {
  const residents = ["Council met on Monday in the main hall", "unrelated old article", "another earlier original report"]
    .map(text => resident(text));
  const result = rotateCorpusArticles({
    residents, candidates: [candidate(" council  MET on Monday in the main hall ", 3), candidate("a distinct short import", 3)],
    policy, credit: { version: ROLLING_CORPUS_VERSION, accounted_at: now, available: 0 }, now, force: true, signal,
  });

  expect(result).toMatchObject({ newRows: 1, evictedRows: 1, duplicates: 1 });
  expect(result.members.size).toBe(policy.capacityRows);
  expect([...result.members].at(-1)?.text).toBe("a distinct short import");
});

test("the next eviction accounts for both publishers affected by a swap", () => {
  const starting = [
    { ...resident("a falls first", now), publisher_id: "a", substance_share: 0.30 },
    { ...resident("a becomes less crowded", now), publisher_id: "a", substance_share: 0.35 },
    { ...resident("b becomes more crowded", now), publisher_id: "b", substance_share: 0.65 },
    { ...resident("b keeps its strongest", now), publisher_id: "b", substance_share: 0.80 },
  ];
  const first = candidate("a fresh observation from b", 130, "b");
  const second = candidate("an unrelated new report");
  second.row.substance_score = 0.9;
  const result = rotateCorpusArticles({
    residents: starting, candidates: [second, first], policy: { ...policy, capacityRows: starting.length },
    credit: null, now, force: true, signal,
  });
  expect([...result.members].map(row => row.text)).toEqual([
    starting[1]!.text, starting[3]!.text, first.row.text, second.row.text,
  ]);
});

test("equal final priorities evict the earliest input even when the base scores differ", () => {
  const starting = [
    { ...resident("earliest beats the tie", now), publisher_id: "a", substance_share: Number.EPSILON / 16 },
    { ...resident("first from another publisher", now), publisher_id: "b", substance_share: 0 },
    { ...resident("lowest base from a", now), publisher_id: "a", substance_share: 0 },
    { ...resident("strongest from b", now), publisher_id: "b", substance_share: 0.9 },
  ];
  const result = rotateCorpusArticles({
    residents: starting, candidates: [candidate("a qualifying replacement")],
    policy: { ...policy, capacityRows: starting.length }, credit: null, now, force: true, signal,
  });
  expect(starting.filter(row => !result.members.has(row))).toEqual([starting[0]!]);
});

test("stored planner scores and legacy shares guide replacement from the same JSONL part", async () => {
  const legacy = { ...resident("legacy retained prose", now), publisher_id: null, substance_share: 0.9 };
  const newcomer = (text: string, score: number): RollingCandidate => {
    const { row, substanceWords } = candidate(text);
    return { row: { ...row, publisher_id: null, substance_score: score }, substanceWords };
  };
  const measured: ScoredCorpusRow = {
    ...newcomer("a measured original article", 1.2).row, version: SCORED_CORPUS_ROW_VERSION, admitted_at: now,
  };
  const slot = namedCorpusPart(1);
  const bytes = Buffer.from([legacy, measured].map(row => JSON.stringify(row)).join("\n") + "\n");
  const before = await readRollingCorpus(async () => new Map([[slot, bytes]]),
    { slots: 1, capacityRows: 2, maxPartBytes: 2048, maxTotalBytes: 2048 }, signal);
  const residents = before.parts.get(slot)!;
  expect(residents).toEqual([legacy, measured]);
  const run = (incoming: RollingCandidate) => rotateCorpusArticles({
    residents, candidates: [incoming], policy: { ...policy, capacityRows: residents.length },
    credit: null, now, force: false, signal,
  });
  expect([...run(newcomer("a weaker new article", 0.8)).members]).toEqual(residents);
  const stronger = newcomer("a stronger new article", 1);
  expect([...run(stronger).members]).toEqual([
    measured, { ...stronger.row, version: SCORED_CORPUS_ROW_VERSION, admitted_at: now },
  ]);
});

test("an unchanged hand-edited part counts its actual bytes against the store limit", async () => {
  const slot = namedCorpusPart(1);
  const original = Buffer.from(`      ${JSON.stringify(resident("Previously edited article text."))}\r\n`);
  const limits = { slots: 2, capacityRows: 2, maxPartBytes: 1024, maxTotalBytes: 2048 };
  const before = await readRollingCorpus(async () => new Map([[slot, original]]), limits, signal);
  const credit = { version: ROLLING_CORPUS_VERSION, accounted_at: now, available: 0 } as const;
  const members = new Set([before.parts.get(slot)![0]!, resident("A different article for a second slot.")]);
  const ready = packRollingCorpus({ before, members, credit, limits, signal });
  expect(ready.writes.has(slot)).toBe(false);
  const expectedBytes = original.length + [...ready.writes.values()].reduce((total, bytes) => total + bytes.byteLength, 0);
  expect(ready.storedBytes).toBe(expectedBytes);
  expect(() => packRollingCorpus({ before, members, credit, signal,
    limits: { ...limits, maxTotalBytes: expectedBytes - 1 } })).toThrow();
});
