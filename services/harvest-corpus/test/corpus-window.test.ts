/** Does quality-led replacement work at capacity, including mid-month and on weak days? */
import { expect, test } from "bun:test";
import { ROLLING_CORPUS_VERSION } from "../src/declare-rolling-corpus";
import type { RollingCorpusRow } from "../src/declare-rolling-corpus";
import { rotateCorpusArticles } from "../src/rotate-corpus-articles";
import type { RollingCandidate } from "../src/rotate-corpus-articles";
import { namedCorpusPart, readRollingCorpus } from "../src/read-rolling-corpus";
import { packRollingCorpus } from "../src/pack-rolling-corpus";

const signal = new AbortController().signal;
const now = "2026-12-30T00:00:00Z";
const policy = { capacityRows: 3, residenceDays: 30, graceDays: 7, headroomRows: 1,
  minSubstanceWords: 100, nearCopyShare: 0.9, probeWords: 120, phraseWords: 5 };
const resident = (text: string, admitted_at = "2026-12-12T00:00:00Z"): RollingCorpusRow => ({
  version: ROLLING_CORPUS_VERSION, url_key: null, captured_at: admitted_at, admitted_at,
  text, publisher_id: "frequent", substance_share: 0.6, truncated: false,
});
const candidate = (text: string, substanceWords = 130, publisher_id = "rare"): RollingCandidate => ({
  row: { text, url_key: null, captured_at: now, publisher_id, truncated: false, substance_share: 0.8 },
  substanceScore: 1, substanceWords,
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
