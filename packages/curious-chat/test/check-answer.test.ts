import { expect, test } from "bun:test";
import { checkAnswer, isRefusal, splitAnswer, supportedSentences, type CitableStory } from "../src/check-answer";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { runChatTurn, type AnswerModel, type TurnStory } from "../src/run-chat-turn";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);

// A word-count encoder over a few words: enough to tell the stories apart.
const WORDS = ["library", "saturday", "bridge", "lane", "wheat", "water"];
async function embed(text: string): Promise<number[]> {
  const counts = WORDS.map(word => text.toLowerCase().split(word).length - 1);
  const length = Math.hypot(...counts) || 1;
  return counts.map(count => count / length);
}

const texts = [
  "Library opens later\nThe library stays open until 9 pm on Saturdays.",
  "Bridge loses a lane\nOne bridge lane closes for six weeks from 3 April.",
  "Wheat needs less water\nThe wheat used a third less water.",
];
const stories: CitableStory[] = await Promise.all(texts.map(async (text, index) => (
  { date: "2026-12-26", item_id: `article-${index + 1}`, text, vector: await embed(text) })));
const check = (answer: string) => checkAnswer(answer, stories, embed, settings);

test("sentences keep their own citations, wherever the model writes them", () => {
  expect(splitAnswer("The library is open. [1] Mr. Rao said so [1, 2].\n- **Bridge:** one lane closes [2][3]")).toEqual([
    { text: "The library is open.", wrote: [1] },
    { text: "Mr. Rao said so.", wrote: [1, 2] },
    { text: "Bridge: one lane closes", wrote: [2, 3] },
  ]);
});

test("a claim is flagged without a citation, with a figure its story lacks, or far from it", async () => {
  const checked = await check(
    "The library stays open until 9 pm on Saturdays [1]. Six weeks of bridge work start on 3 April [2]. "
    + "The library is popular. The bridge lane closes for 12 weeks [2]. The wheat harvest is good [1].");
  expect(checked.sentences.map(sentence => sentence.flags)).toEqual([
    [], [], ["uncited_sentence"], ["unsupported_number"], [],
  ]);
  // The third names no story, so the page cites the library story for it. The last one is close to
  // the wheat story only, so the citation moves there.
  expect(checked.sentences.map(sentence => sentence.cites)).toEqual([[1], [2], [1], [2], [3]]);
  expect(checked.sentences.map(sentence => sentence.assigned)).toEqual([false, false, true, false, false]);
  expect(checked.cited.map(story => story.item_id)).toEqual(["article-1", "article-2", "article-3"]);
  expect(supportedSentences(checked)).toEqual([
    "The library stays open until 9 pm on Saturdays.", "Six weeks of bridge work start on 3 April.",
    "The wheat harvest is good.",
  ]);
});

test("a citation stays when the closer story lacks the sentence's figure, and none names a missing story", async () => {
  const checked = await check("The library closes for 3 April wheat water [2]. The wheat used less water [7].");
  expect(checked.sentences.map(sentence => sentence.cites)).toEqual([[2], [3]]);
  expect(checked.sentences.map(sentence => sentence.flags)).toEqual([["unsupported_sentence"], ["uncited_sentence"]]);
});

test("the page cites for the model only a story close enough, and one holding the figures first", async () => {
  const checked = await check("The mayor resigned on Tuesday. The library and library bridge lane close for 6 weeks.");
  expect(checked.sentences.map(sentence => [sentence.cites, sentence.assigned, sentence.flags])).toEqual([
    [[], false, ["uncited_sentence"]],
    // Closer to the library story, but only the bridge story says six weeks.
    [[2], true, ["uncited_sentence"]],
  ]);
});

test("an answer that only says the stories do not cover it is a refusal", async () => {
  expect((await check("The digest stories do not cover this.")).refused).toBe(true);
  expect((await check("The stories don't mention who won that final.")).refused).toBe(true);
  expect((await check("The stories do not say why, but the library stays open later [1].")).refused).toBe(false);
  expect(isRefusal("The bridge is not mentioned in any story.")).toBe(true);
  expect(isRefusal("The mayor did not say when the bridge opens.")).toBe(false);
});

// The model is not under test here, so its reply is recorded.
function replying(answer: string, maxOutputTokens?: number) {
  const model: AnswerModel & { calls: number; maxNewTokens?: number; signal?: AbortSignal } = {
    calls: 0,
    maxOutputTokens,
    countTokens: async () => 100,
    async reply(_messages, options) {
      model.calls++;
      model.maxNewTokens = options.maxNewTokens;
      if (options.signal) model.signal = options.signal;
      return {
        prompt: "<prompt>", answer,
        timings: { first_word_ms: 1, prefill_tokens: 100, prefill_tps: 1, decode_tokens: 5, decode_tps: 1 },
      };
    },
  };
  return model;
}

test("a turn answers from its stories, and code answers a count or an empty window", async () => {
  const turnStories: TurnStory[] = await Promise.all(["library", "bridge"].map(async (word, index) => ({
    date: "2026-12-26", item_id: `article-${index + 1}`, title: word, summary: `The ${word} story.`,
    source_name: "BBC", published_at: null, vector: await embed(word),
  })));
  const turn = { question: "What opens later?", kind: "question" as const, count: null, earlier: [] };
  const model = replying("The library opens later [1]. It also [3].");
  const stop = new AbortController();
  const answered = await runChatTurn(
    { ...turn, stories: turnStories }, { model, embed, settings, signal: stop.signal });
  expect(model.signal).toBe(stop.signal);
  expect(answered.stories.map(story => story.item_id)).toEqual(["article-1", "article-2"]);
  expect(answered.checked.sentences.every(sentence => sentence.cites.every(n => n <= answered.stories.length))).toBe(true);
  const nothing = await runChatTurn({ ...turn, stories: [] }, { model, embed, settings });
  expect(nothing).toMatchObject({ answer: settings.not_covered_reply, prompt: null, checked: { refused: true } });
  const count = { count: 2, matches: [], sentence: "2 headlines mention the library." };
  const counted = await runChatTurn({ ...turn, kind: "count", count, stories: [] }, { model, embed, settings });
  expect(counted.answer).toBe(count.sentence);
  expect(model.calls).toBe(1);
  expect(model.maxNewTokens).toBe(settings.output_tokens.answer);
  // A model with its own limit writes up to it, and its prompt leaves that much room.
  const roomy = replying("The library opens later [1].", settings.context_tokens - 150);
  roomy.countTokens = async messages => 100 * (messages[1]!.content.match(/^\[\d+\]/gmu)?.length ?? 0);
  const cut = await runChatTurn({ ...turn, stories: turnStories }, { model: roomy, embed, settings });
  expect([cut.stories.length, roomy.maxNewTokens]).toEqual([1, settings.context_tokens - 150]);
});
