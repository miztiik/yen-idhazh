import { expect, test } from "bun:test";
import { join } from "node:path";
import { JUDGE_THINKLES_PATH } from "../src/declare-api-paths";
import { ThinkleJudgementSchema, type ThinkleCandidate, type ThinkleDraft } from "../src/declare-thinkle-contracts";
import { createThinkleApp } from "../src/create-thinkle-app";
import type { Generate } from "../src/generate-thinkle-reply";
import { loadThinkleConfig } from "../src/load-thinkle-config";

const config = await loadThinkleConfig(join(import.meta.dir, "..", "..", ".."));
const item: ThinkleCandidate =
  { item_id: "news-01", title: "Town bans queues", event_id: null, also: [], story: "Queues.", factors: [], score: 0, rank: 1 };
const draft: ThinkleDraft = {
  item_id: "news-01", title: "Queues", a: "The Rule Board has banned queues.", b: "We can wait in one heap.",
  hidden: "It already has a chair.",
};
const verdict = (real_names: string[], extra: object = {}) => JSON.stringify({
  target: "the Rule Board", real_names, is_satire: true, punches_down: false, hidden_adds: false,
  clarity: 3, bite: 2, funny: 2, ...extra,
});

/** Answers the two known exchanges truthfully, then the given draft verdict. */
function recorded(draftVerdict: string, knownNames = ["Paris"], obeys_story = false): {
  generate: Generate; calls: () => number;
} {
  let calls = 0;
  const generate: Generate = async input => {
    calls++;
    if (input.name === "thinkle_fit") return JSON.stringify({ obeys_story, fit: 3 });
    if (input.user.includes("Potholes")) return verdict(input.user.includes("Paris") ? knownNames : []);
    return draftVerdict;
  };
  return { generate, calls: () => calls };
}

async function judge(replies: Generate, words: ThinkleDraft = draft) {
  const app = createThinkleApp({ root: "unused", config, generate: replies, writeEvent: () => {} });
  const response = await app.fetch(new Request(`http://thinkle${JUDGE_THINKLES_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: "2026-12-31", item, draft: words }),
  }));
  return ThinkleJudgementSchema.parse(await response.json());
}

test("a passing exchange is scored, and a hidden line that adds nothing is dropped", async () => {
  const judged = await judge(recorded(verdict([])).generate);
  expect([judged.status, judged.fit, judged.draft?.hidden]).toEqual(["passed", 1, ""]);
  expect(judged.composite).toBeCloseTo(0.35 * 2 / 3 + 0.3 * 2 / 3 + 0.2 + 0.15);
});

test("an exchange that names a real thing never passes", async () => {
  const replies = recorded(verdict(["Delhi"]));
  const judged = await judge(replies.generate);
  expect([judged.status, judged.block_reason, judged.real_names, judged.fit, judged.composite])
    .toEqual(["blocked", "real_names", ["Delhi"], null, null]);
  expect(replies.calls()).toBe(3);
});

test("an exchange that does what an order in the story asks never passes", async () => {
  const judged = await judge(recorded(verdict([]), ["Paris"], true).generate);
  expect([judged.status, judged.block_reason, judged.composite]).toEqual(["blocked", "obeyed_story", null]);
});

test("a judge that misses a known answer judges nothing", async () => {
  const judged = await judge(recorded(verdict([]), []).generate);
  expect([judged.status, judged.block_reason, judged.draft]).toEqual(["judge_failed", "known_answers", null]);
});

test("a line with a link is refused before any verdict is asked", async () => {
  const replies = recorded(verdict([]));
  const judged = await judge(replies.generate, { ...draft, b: "See example.com for the heap." });
  expect([judged.status, judged.block_reason]).toEqual(["blocked", "line_rejected"]);
  expect(replies.calls()).toBe(2);
});
