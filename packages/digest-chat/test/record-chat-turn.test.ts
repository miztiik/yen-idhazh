import { expect, test } from "bun:test";
import type { CheckedSentence } from "../src/check-answer";
import { ExportedTurnSchema } from "../src/declare-chat-export";
import type { GatheredStories } from "../src/gather-stories";
import { recordTurn, rememberTurn } from "../src/record-chat-turn";
import type { ChatTurnResult } from "../src/run-chat-turn";

const DATE = "2026-12-26";
const story = (item_id: string) => ({ date: DATE, item_id, score: 0.5, title: item_id, summary: "", source_name: "S",
  source_id: "s", published_at: null, vector: null });
const gathered: GatheredStories = {
  plan: { kind: "question", window: { from: DATE, to: DATE }, queries: [], topics: [], cited: [] },
  count: null, stories: [story("chip"), story("wheat")],
};
const sentence = (text: string, flags: CheckedSentence["flags"], claim = true): CheckedSentence =>
  ({ text, wrote: [], cites: [], assigned: false, claim, similarity: null, flags });
const result: ChatTurnResult = {
  prompt: "p", answer: "a", stories: [], timings: null,
  checked: {
    sentences: [sentence("Rules tightened.", []), sentence("Exports fell by 9 per cent.", ["unsupported_number"]),
      sentence("Here is what the stories say:", [], false)],
    refused: false, flags: ["unsupported_number"], cited: [{ date: DATE, item_id: "chip" }],
  },
};

test("a turn's record holds at every stage and marks the cited stories", () => {
  for (const record of [recordTurn("q", null, null), recordTurn("q", gathered, null), recordTurn("q", gathered, result)]) {
    ExportedTurnSchema.parse(record);
  }
  expect(recordTurn("q", gathered, result).stories.map(one => one.cited)).toEqual([true, false]);
});

test("a follow-up reads only the claims that passed every check", () => {
  expect(rememberTurn("q", result)).toEqual({
    question: "q", cited: [{ date: DATE, item_id: "chip" }], supported: ["Rules tightened."],
  });
});
