/** Committed settings and every retired Python canary refusal use the native declarations. */
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { MAX_CANARY_PAIRS, SimilarityCanariesSchema } from "../src/declare-similarity-canaries";
import { boundedReasoningBudget, ReviewJudgeSchema, SimilarityJudgeSchema } from "../src/declare-similarity-settings";

const ROOT = join(import.meta.dir, "../../..");
const synthetic = (id = "synthetic-yes-1") => ({
  id, kind: "same", expected: "YES", origin: "synthetic", labelled_by: "agent",
  basis: "Two plain restatements of one invented event",
  left: { summary: "A footbridge over the river opened on Monday." },
  right: { summary: "On Monday the new river footbridge was opened." },
});
function example() {
  const examples = [
    ["yes-1", "same", "YES", "A footbridge opened Monday.", "On Monday, a footbridge opened."],
    ["yes-2", "same", "YES", "The library reopened Tuesday.", "The library is open again as of Tuesday."],
    ["no-1", "different", "NO", "A train derailed.", "A team won the cup."],
    ["no-2", "different", "NO", "The mayor resigned.", "A comet was discovered."],
    ["unclear-1", "unclear", "UNCLEAR", "A road was closed.", "Flooding closed Main Street."],
  ];
  return { version: "2026-11-18", pairs: examples.map(([id, kind, expected, left, right]) => ({
    id, kind, expected, left: { summary: left }, right: { summary: right },
  })) };
}
// JSON-shaped mutations deliberately preserve the exact invalid inputs of the Python cases.
type Raw = { version?: unknown; pairs: Record<string, any>[] };
const published = (raw: Raw) => {
  const pair = raw.pairs[0]!;
  pair.origin = "published";
  Object.assign(pair.left, { date: "2026-11-07", item_id: "india-4at2refk8ng9fhy3" });
  Object.assign(pair.right, { date: "2026-11-07", item_id: "india-689nbq3f7gm8ja9d" });
};
const refusals: [string, (raw: Raw) => void][] = [
  ["missing kind", raw => { raw.pairs = raw.pairs.filter(pair => pair.kind !== "different"); }],
  ["duplicate ids", raw => { raw.pairs[1]!.id = raw.pairs[0]!.id; }],
  ["mislabelled kind", raw => { raw.pairs[0]!.kind = "different"; }],
  ["name disagreeing with the answer", raw => { raw.pairs[0]!.id = "no-9"; }],
  ["over cap", raw => { raw.pairs.push(...Array.from({ length: MAX_CANARY_PAIRS }, (_, i) => synthetic(`synthetic-yes-${i}`))); }],
  ["synthetic without prefix", raw => { raw.pairs.push(synthetic("yes-3")); }],
  ["published with synthetic prefix", raw => { published(raw); raw.pairs[0]!.id = "synthetic-yes-1"; }],
  ["published with no source", raw => { published(raw); delete raw.pairs[0]!.left.item_id; delete raw.pairs[0]!.left.date; }],
  ["synthetic naming item", raw => { raw.pairs.push({ ...synthetic(), left: {
    summary: "A footbridge over the river opened on Monday.", date: "2026-11-07", item_id: "india-4at2refk8ng9fhy3",
  } }); }],
  ["day without item", raw => { published(raw); delete raw.pairs[0]!.left.item_id; }],
  ["nonexistent source day", raw => { published(raw); raw.pairs[0]!.left.date = "2026-02-30"; }],
  ["missing version", raw => { delete raw.version; }],
  ["unknown key", raw => { raw.pairs[0]!.url = "https://example.invalid/"; }],
  ["unknown kind", raw => { raw.pairs[0]!.kind = "similar"; }],
  ["multiline basis", raw => { raw.pairs[0]!.basis = "Two lines\nof reasons"; }],
  ["integer revision", raw => { raw.version = 20261118; }],
  ["nonexistent revision", raw => { raw.version = "2026-02-30"; }],
];
for (const [name, mutate] of refusals) {
  test(`canaries refuse ${name}`, () => {
    const raw: Raw = example();
    mutate(raw);
    expect(() => SimilarityCanariesSchema.parse(raw)).toThrow();
  });
}
for (const summary of ["", "A caf\u00e9 opened on Monday.", "A footbridge  opened on Monday.",
  "A footbridge opened on Monday.\n", "A footbridge opened\ton Monday."]) {
  test(`canaries refuse unshaped summary ${JSON.stringify(summary)}`, () => {
    const raw = example();
    raw.pairs[0]!.right.summary = summary;
    expect(() => SimilarityCanariesSchema.parse(raw)).toThrow();
  });
}
test("a well-formed synthetic pair and today's revision are accepted", () => {
  const raw: Raw = example();
  raw.pairs.push(synthetic());
  const loaded = SimilarityCanariesSchema.parse({ ...raw, version: new Date().toISOString().slice(0, 10) });
  expect(loaded.pairs.at(-1)!.origin).toBe("synthetic");
  expect(loaded.pairs.at(-1)!.left.item_id).toBeNull();
});
test("a set testing only same and different events is accepted", () => {
  const raw = example();
  raw.pairs = raw.pairs.filter(pair => pair.kind !== "unclear");
  expect(SimilarityCanariesSchema.parse(raw).pairs).toHaveLength(4);
});
test("committed canaries are ASCII and retain every declared value", async () => {
  const bytes = await readFile(join(ROOT, "config/judges/content-similarity-canaries.json"));
  expect([...bytes].every(byte => byte < 128 && byte !== 13)).toBe(true);
  const raw = JSON.parse(bytes.toString());
  const loaded = SimilarityCanariesSchema.parse(raw);
  expect(new Set(loaded.pairs.map(pair => pair.kind))).toEqual(new Set(["same", "different"]));
  expect(loaded.pairs.length).toBeLessThanOrEqual(MAX_CANARY_PAIRS);
  expect(JSON.parse(JSON.stringify(loaded))).toMatchObject(raw);
});
test("committed judge settings retain values and reject retired draw ownership and unknown keys", async () => {
  const raw = JSON.parse(await readFile(join(ROOT, "config/judges/content-similarity-judge.json"), "utf8"));
  expect(SimilarityJudgeSchema.parse(raw)).toEqual(raw);
  const { explanation: _explanation, ...legacy } = raw;
  expect(SimilarityJudgeSchema.parse(legacy).explanation).toEqual({ enabled: false, max_chars: 140 });
  expect(SimilarityJudgeSchema.parse({ ...raw, explanation: { enabled: true, max_chars: 1 } }).explanation.max_chars).toBe(1);
  for (const explanation of [null, { enabled: "true" }, { extra: true }, { max_chars: 0 },
    { max_chars: 1025 }, { max_chars: 1.5 }]) {
    expect(() => SimilarityJudgeSchema.parse({ ...raw, explanation })).toThrow();
  }
  for (const changed of [{ draw: {} }, { typo: 1 }, { judge_temperature: 0.5 },
    { request_timeout_minutes: 0 }, { reasoning: { mode: "on", budget_tokens: 0 } }]) {
    expect(() => SimilarityJudgeSchema.parse({ ...raw, ...changed })).toThrow();
  }
  const pointer = JSON.parse(await readFile(join(ROOT, "config/cluster-stories/settings.json"), "utf8"));
  const recipe = JSON.parse(await readFile(join(ROOT, pointer.recipe_file), "utf8"));
  expect(ReviewJudgeSchema.parse({ ...raw, draw: recipe.draw }).thresholds).toEqual(raw.thresholds);
  expect(() => ReviewJudgeSchema.parse({ ...raw, draw: recipe.draw, thresholds: {
    ...raw.thresholds, smallest_gap: 0.001,
  } })).toThrow();
});
test("the committed judge reasons on for every pair, capped at 128 tokens, which is what bounded means", async () => {
  const raw = JSON.parse(await readFile(join(ROOT, "config/judges/content-similarity-judge.json"), "utf8"));
  const judge = SimilarityJudgeSchema.parse(raw);
  expect(judge.reasoning).toEqual({ mode: "on", budget_tokens: 128 });
  expect(boundedReasoningBudget(judge.reasoning)).toBe(128);
  expect(boundedReasoningBudget({ mode: "on" })).toBeNull();
  expect(boundedReasoningBudget({ mode: "off" })).toBeNull();
});
test("a bounded setting needs temperature 0 and a budget of 0 is refused, while an uncapped one may run warm", async () => {
  const raw = JSON.parse(await readFile(join(ROOT, "config/judges/content-similarity-judge.json"), "utf8"));
  const parses = (changed: object) => SimilarityJudgeSchema.safeParse({ ...raw, ...changed }).success;
  expect(parses({ reasoning: { mode: "on", budget_tokens: 128 }, judge_temperature: 0.5 })).toBe(false);
  expect(parses({ reasoning: { mode: "on", budget_tokens: 0 } })).toBe(false);
  for (const reasoning of [{ mode: "off" }, { mode: "on" }]) {
    expect(parses({ reasoning, judge_temperature: 0.5 })).toBe(true);
  }
  const { reasoning: _reasoning, ...unspecified } = raw;
  expect(SimilarityJudgeSchema.parse({ ...unspecified, judge_temperature: 0.5 }).reasoning).toEqual({ mode: "off" });
});
test("a file still carrying bounded_thinking is refused by name instead of ignored", async () => {
  const { reasoning: _reasoning, ...raw } = JSON.parse(
    await readFile(join(ROOT, "config/judges/content-similarity-judge.json"), "utf8"),
  );
  const refused = SimilarityJudgeSchema.safeParse({ ...raw, bounded_thinking: { max_reasoning_tokens: 128 } });
  expect(refused.success).toBe(false);
  expect(refused.error?.issues.map(issue => issue.message)).toEqual([
    "content-similarity-judge.bounded_thinking is now content-similarity-judge.reasoning",
  ]);
});
test("settings and canaries expose JSON Schema under their unchanged file stems", () => {
  expect(z.toJSONSchema(SimilarityJudgeSchema).$id).toBe("content-similarity-judge.schema.json");
  expect(z.toJSONSchema(SimilarityCanariesSchema).$id).toBe("content-similarity-canaries.schema.json");
});
