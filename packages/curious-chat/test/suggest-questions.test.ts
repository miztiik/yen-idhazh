import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import type { ChatMessage } from "../src/load-chat-model";
import type { Judges } from "../src/load-helper-models";
import type { AnswerModel, ChatTurnResult } from "../src/run-chat-turn";
import { offersFollowUps, suggestQuestions } from "../src/suggest-questions";
import { NO_TIMINGS } from "../src/declare-turn-trace";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const ANSWER = "No. Engineers are still checking the engines that failed last week [1]. The harbour authority says "
  + "repairs could take a month [1], and traders say the pause is costing them business [1].";
const turn = (shown: string, outcome = "answered", kind = "question") => ({
  kind, shown, trace: { outcome },
  stories: [{ title: "Harbour ferry stays docked after engine failure", summary: "Engineers found engine faults." }],
}) as unknown as ChatTurnResult;

test("only a news answer that says something offers next questions", () => {
  expect(offersFollowUps(turn(ANSWER), settings)).toBe(true);
  expect([
    offersFollowUps(turn("I don't know. None of the stories answer that."), settings),
    offersFollowUps(turn(ANSWER, "declined"), settings),
    offersFollowUps(turn("Hello!", "answered", "chat"), settings),
  ]).toEqual([false, false, false]);
});

test("a suggestion is offered only when it asks, names what was said and a story answers it", async () => {
  const lines = [
    "What caused the ferry engines to fail?",
    "2. Will the ferry resume soon?",
    "3. Why did Captain Reyes stop the service?",
    "4. Can you get your money back?",
    "The engines failed last week.",
    "Is example.com the ferry site?",
    "What is the repair plan for the ferry?",
    "Why did the ferry \"fail\" last week?",
    "Will the article say the ferry is back?",
    "Are traders losing money while the ferry is docked?",
    "How long could the engine repairs take?",
    "Who pays for the harbour repairs?",
  ];
  let read: ChatMessage[] = [];
  let primed: string | undefined;
  const model: AnswerModel = {
    reasoningTokens: 0,
    countTokens: async () => 100,
    async reply(messages, { prefill }) {
      read = messages;
      primed = prefill;
      return {
        prompt: "<prompt>", answer: lines.join("\n"), reasoning: null,
        timings: { ...NO_TIMINGS, decode_tokens: 1 },
      };
    },
  };
  const judges = {
    relevance: async (query: string, passages: readonly string[]) =>
      passages.map(() => (query.includes("traders") ? -20 : 5)),
  } as unknown as Judges;
  const stage = await suggestQuestions(
    { question: "HAS THE FERRY RESUMED", result: turn(ANSWER), charsMax: 800 }, { model, judges }, settings);
  expect(stage.questions).toEqual(["What caused the ferry engines to fail?", "How long could the engine repairs take?"]);
  expect(stage.timings).toEqual({ ...NO_TIMINGS, decode_tokens: 1 });
  expect(stage.rejected.map(one => one.reason)).toEqual([
    "repeats the question", "names something the answer does not", "speaks to the reader", "not one question",
    "names a web address", "only looks something up", "quotes the answer", "asks about the text", "no story answers it",
    "one too many",
  ]);
  // The model reads the question as spoken and the answer without its story numbers, fenced.
  const asked = read.at(-1)!.content;
  expect(asked).toStartWith("Question: has the ferry resumed\nAnswer:\n");
  expect(asked).toEndWith(settings.follow_ups.closing);
  expect(asked).toContain("engines that failed last week.");
  expect(asked).not.toContain("[1]");
  expect(primed).toBe(settings.follow_ups.prefill);
});
