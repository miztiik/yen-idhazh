import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import type { DigestReader, PublishedDay } from "../src/gather-stories";
import type { Judges } from "../src/load-helper-models";
import { measureTurn } from "../src/measure-turn";
import { runChatTurn, type AnswerModel, type StageEvent, type TurnRequest } from "../src/run-chat-turn";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const DATE = "2026-12-23";

const day: PublishedDay = {
  date: DATE,
  items: [{
    item_id: "obit", title: "Clint Eastwood dies at 96", source_name: "Deutsche Welle", source_id: "dw",
    summary: "Clint Eastwood died on Tuesday at 96. He directed films into his 90s.", published_at: null,
  }],
  leads: [],
};
const reader: DigestReader = {
  async readWindow() {
    const entries = day.items.map(({ item_id, title }) => ({ date: DATE, item_id, title }));
    return { entries, rankByMeaning: async () => entries.map(entry => ({ entry, score: 0.5 })) };
  },
  readDay: async () => day,
};
const judges = (relevance: number): Judges => ({
  models: { reranker: "r", verifier: "v" },
  relevance: async (_query, passages) => passages.map(() => relevance),
  entailment: async pairs => pairs.map(([, claim]) => ({
    entail: claim.includes("died") ? 0.9 : 0.02, contradict: claim.includes("alive") ? 0.95 : 0.01,
  })),
});
const embed = async () => [1];

// The chat model is not under test, so its replies are recorded, one per call.
function recorded(...replies: string[]) {
  const asked: number[] = [];
  const model: AnswerModel = {
    maxOutputTokens: undefined,
    countTokens: async () => 100,
    async reply(_messages, { maxNewTokens }) {
      asked.push(maxNewTokens);
      return {
        prompt: "<prompt>", answer: replies.shift() ?? "",
        timings: { first_word_ms: 1, prefill_tokens: 100, prefill_tps: 1, decode_tokens: 5, decode_tps: 1 },
      };
    },
  };
  return { model, asked };
}
const request = (question: string): TurnRequest =>
  ({ question, earlier: null, today: DATE, limit: 3, sentences: 4, mayRefuse: false });

test("a turn rewrites the question, answers from reranked evidence and shows only supported claims", async () => {
  const { model, asked } = recorded("clint eastwood death", "Clint Eastwood is still alive [1]. He died at 96 [1].");
  const stages: StageEvent["stage"][] = [];
  const result = await runChatTurn(request("is clint eastwood alive"),
    { model, embed, judges: judges(5), reader, onStage: event => stages.push(event.stage) }, settings);
  expect(stages).toEqual(["query", "retrieve", "rerank", "reason", "draft", "respond"]);
  expect(result.trace.query).toMatchObject({ rewrite: "clint eastwood death", standalone: "clint eastwood death" });
  // The rewrite's own cost is kept, so a request's totals include it.
  expect(result.trace.query!.timings?.decode_tokens).toBe(5);
  expect(result.trace.query!.searched).toEqual(["is clint eastwood alive", "clint eastwood death"]);
  expect([result.trace.outcome, result.trace.left_out]).toEqual(["answered", 1]);
  expect(asked).toEqual([settings.rewrite.output_tokens, settings.output_tokens.answer]);
});

test("with nothing near the question no answer is written, and code writes a count", async () => {
  const far = recorded("clint eastwood death");
  const nothing = await runChatTurn(
    request("is clint eastwood alive"), { model: far.model, embed, judges: judges(-20), reader }, settings);
  expect([nothing.trace.outcome, nothing.prompt, nothing.checked.refused]).toEqual(["nothing_found", null, true]);
  expect(far.asked).toHaveLength(1);
  const counter = recorded();
  const counted = await runChatTurn(
    request("How many stories mention Eastwood?"), { model: counter.model, embed, judges: null, reader }, settings);
  expect(counted.trace.outcome).toBe("count");
  expect(counted.answer).toContain("1 headline");
  expect(counter.asked).toEqual([]);
});

test("a contradicted claim scores 0 even when relevancy cannot be measured", async () => {
  const { model } = recorded("", "Clint Eastwood is still alive [1].", "");
  const result = await runChatTurn(request("is clint eastwood alive"), { model, embed, judges: judges(5), reader }, settings);
  const metrics = await measureTurn(
    { question: result.trace.query!.original, sentences: result.checked.sentences, stories: result.stories.length,
      verified: true },
    { model, embed, settings });
  expect([metrics.contradicted, metrics.answer_relevancy, metrics.score]).toEqual([true, null, 0]);
});

test("a question about a past month also reads later reports of it", async () => {
  const { model } = recorded("", "He died at 96 [1].");
  const result = await runChatTurn(request("did eastwood die in October"), { model, embed, judges: judges(5), reader }, settings);
  expect([result.window, result.trace.outcome]).toEqual([{ from: "2026-10-01", to: DATE }, "answered"]);
});

test("without the helper models nothing unchecked is shown", async () => {
  const { model } = recorded("clint eastwood death", "He died at 96 [1].");
  const result = await runChatTurn(request("is clint eastwood alive"), { model, embed, judges: null, reader }, settings);
  expect(result.trace.outcome).toBe("related");
  expect(result.trace.evidence.map(one => one.text))
    .toEqual(["Clint Eastwood died on Tuesday at 96.", "He directed films into his 90s."]);
});
