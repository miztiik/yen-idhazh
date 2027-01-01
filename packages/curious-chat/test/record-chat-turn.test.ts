import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { ExportedTurnSchema } from "../src/declare-chat-export";
import { recordTurn, rememberTurn } from "../src/record-chat-turn";
import type { ChatTurnResult } from "../src/run-chat-turn";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const DATE = "2026-12-26";
const story = (item_id: string) => ({ date: DATE, item_id, score: 0.5, title: `${item_id} title`, summary: "",
  source_name: "S", source_id: "s", published_at: null, same_story_as: null });
const result: ChatTurnResult = {
  kind: "question", window: { from: DATE, to: DATE }, newest_day: null, count: null,
  stories: [story("chip"), story("wheat")],
  weak: false, prompt: "p", answer: "a", reasoning: null, cut_off: false, shown: "a",
  cited: [{ date: DATE, item_id: "wheat" }], timings: null,
  trace: {
    outcome: "answered", query: null, candidates: [], evidence: [], first_try: null, sentences: [], left_out: 0,
    stage_ms: {},
    helpers: { reranker: null, verifier: null, threads: null }, metrics: null, follow_ups: null,
    retrieval: null, check_ms: null, queued_ms: null, helpers_ms: null, hidden_ms: null,
  },
};

test("a turn's record holds before and after its result, and marks the cited stories", () => {
  for (const record of [recordTurn("q", null), recordTurn("q", result)]) ExportedTurnSchema.parse(record);
  expect(recordTurn("q", result).stories.map(one => one.cited)).toEqual([false, true]);
});

test("a follow-up's rewrite reads the question and the first cited story's title", () => {
  expect(rememberTurn("q", result, null, settings))
    .toEqual({ question: "q", asked: ["q"], cited: [{ date: DATE, item_id: "wheat" }], title: "wheat title" });
});

test("a follow-up that cites nothing keeps the earlier subject and stories for the next one", () => {
  const before = rememberTurn("chip bill", result, null, settings)!;
  const followUp = (question: string, earlier: typeof before) =>
    rememberTurn(question, { ...result, kind: "follow_up", cited: [] }, earlier, settings)!;
  expect(followUp("why?", before)).toEqual(before);
  // Thanks is not a new subject.
  expect(rememberTurn("thanks", { ...result, kind: "chat", cited: [] }, before, settings)).toBe(before);
  // A long chain keeps the first question and the last two that name a topic or a date, never the whole run.
  const chain = ["what about China?", "why?", "and last week?", "what about Japan?"]
    .reduce((earlier, question) => followUp(question, earlier), before);
  expect(chain.question).toBe("chip bill and last week? what about Japan?");
});
