import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import type { DigestReader, PublishedDay } from "../src/gather-stories";
import type { ChatMessage } from "../src/load-chat-model";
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
const readerOf = (items: PublishedDay["items"]): DigestReader => ({
  async readWindow() {
    const entries = items.map(({ item_id, title }) => ({ date: DATE, item_id, title }));
    return { entries, rankByMeaning: async () => entries.map(entry => ({ entry, score: 0.5 })) };
  },
  readDay: async () => ({ ...day, items }),
});
const reader = readerOf(day.items);
const judges = (relevance: number): Judges => ({
  models: { reranker: "r", verifier: "v" },
  relevance: async (_query, passages) => passages.map(() => relevance),
  entailment: async pairs => pairs.map(([, claim]) => ({
    entail: claim.includes("died") ? 0.9 : 0.02, contradict: claim.includes("alive") ? 0.95 : 0.01,
  })),
});
const embed = async () => [1];

// The chat model is not under test, so its replies are recorded, one per call, and written a few letters at a time.
function recorded(...replies: string[]) {
  const asked: number[] = [];
  const thought: boolean[] = [];
  const primed: (string | undefined)[] = [];
  const read: ChatMessage[][] = [];
  const model: AnswerModel = {
    reasoningTokens: 0,
    countTokens: async () => 100,
    async reply(messages, { maxNewTokens, think = false, prefill, onText }) {
      asked.push(maxNewTokens);
      thought.push(think);
      primed.push(prefill);
      read.push(messages);
      const answer = replies.shift() ?? "";
      const reasoning = think ? "Weigh it." : null;
      for (let at = 3; at <= answer.length + 2; at += 3) onText?.(answer.slice(0, at), reasoning);
      return {
        prompt: "<prompt>", answer, reasoning,
        timings: {
          first_word_ms: 1, prefill_tokens: 100, prefill_tps: 1, decode_tokens: 5, decode_tps: 1, token_gap_ms: null,
        },
      };
    },
  };
  return { model, asked, thought, primed, read };
}
const request = (question: string): TurnRequest =>
  ({ question, earlier: null, today: DATE, budget: settings.budgets.desktop });
const PLAN = "Intent: The reader wants to know whether Clint Eastwood is alive.\nType: status\n"
  + "Question: has clint eastwood died\nSearch: clint eastwood death";

test("a turn streams the whole answer, unsupported claims included, and never shows an address", async () => {
  const { model, asked, primed } = recorded(PLAN, "Clint Eastwood is still alive [1]. See prize.example/win [1][9].");
  const stages: StageEvent["stage"][] = [];
  const written: string[] = [];
  const calls: string[] = [];
  const result = await runChatTurn(request("is clint eastwood alive"), {
    model, judges: judges(5), reader, onStage: event => stages.push(event.stage), onText: text => written.push(text),
    onWriting: call => calls.push(call),
  }, settings);
  expect(stages).toEqual(["query", "retrieve", "rerank", "reason"]);
  expect([calls[0], calls.at(-1)]).toEqual(["query", "answer"]);
  expect(result.trace.query).toMatchObject({
    intent: "The reader wants to know whether Clint Eastwood is alive.", type: "status",
    rewrite: "has clint eastwood died", standalone: "has clint eastwood died", searches: ["clint eastwood death"],
  });
  // The plan's own cost is kept, so a request's totals include it.
  expect(result.trace.query!.timings?.decode_tokens).toBe(5);
  expect(result.trace.candidates[0]).toMatchObject({ rerank: 5, search_rerank: 5, kept: true });
  expect(result.shown).toBe("Clint Eastwood is still alive [1]. See prize [1].");
  expect(written.length).toBeGreaterThan(5);
  for (const text of written) expect(text).not.toMatch(/\.example|\[9/u);
  expect(result.cited).toEqual([{ date: DATE, item_id: "obit" }]);
  expect([result.trace.outcome, result.trace.sentences, result.trace.left_out]).toEqual(["answered", [], 0]);
  expect(asked).toEqual([settings.intent.output_tokens, settings.budgets.desktop.answer_tokens]);
  // A plan is started for the model, and the answer is not.
  expect(primed).toEqual([settings.intent.prefill, undefined]);
});

test("a sentence cites only words the model read, not the part of a summary the prompt cut", async () => {
  const story = (item_id: string, title: string, summary: string) =>
    ({ item_id, title, summary, source_name: "Reuters", source_id: "reuters", published_at: null });
  const items = [
    story("council", "Harbour bridge talks", "The council met about parks on Monday. The harbour bridge reopened on Friday."),
    story("bridge", "Bridge news", "The harbour bridge reopened on Friday."),
  ];
  const { model } = recorded(PLAN, "The harbour bridge reopened on Friday [1].");
  const budget = { ...settings.budgets.desktop, story_chars: 50 };
  const result = await runChatTurn({ question: "did the harbour bridge reopen", earlier: null, today: DATE, budget },
    { model, judges: judges(5), reader: readerOf(items) }, settings);
  expect(result.shown).toBe("The harbour bridge reopened on Friday [2].");
});

test("every model plans, then reads the same answer prompt", async () => {
  const { model, asked, read } = recorded(PLAN.replace("status", "why"), "He died at 96 [1].");
  const result = await runChatTurn(request("why did clint eastwood die"), { model, judges: judges(5), reader }, settings);
  expect([asked.length, result.trace.query!.type]).toEqual([2, "why"]);
  expect(read[1]![1]!.content).toContain(settings.prompts.type_instructions.why);
  expect(read[1]![0]!.content).toContain("You are Kurious, a thinking partner");
});

test("when no story answers, the chat says so itself; with no story at all, there is nothing to say", async () => {
  const far = recorded(PLAN);
  const weak = await runChatTurn(
    request("is clint eastwood alive"), { model: far.model, judges: judges(-20), reader }, settings);
  expect([weak.trace.outcome, weak.weak, weak.prompt, weak.shown, weak.stories.length])
    .toEqual(["declined", true, null, settings.weak_reply, 1]);
  // Only the plan was asked; no answer was written.
  expect(far.asked).toHaveLength(1);
  const empty = recorded(PLAN);
  const nothing = await runChatTurn(
    request("is clint eastwood alive"), { model: empty.model, judges: judges(5), reader: readerOf([]) }, settings);
  expect([nothing.trace.outcome, nothing.prompt, nothing.shown]).toEqual(["nothing_found", null, ""]);
  expect(empty.asked).toHaveLength(1);
});

test("code writes a count", async () => {
  const counter = recorded();
  const counted = await runChatTurn(
    request("How many stories mention Eastwood?"), { model: counter.model, judges: null, reader }, settings);
  expect(counted.trace.outcome).toBe("count");
  expect(counted.shown).toContain("1 headline");
  expect(counter.asked).toEqual([]);
});

test("a contradicted claim scores 0 even when relevancy cannot be measured", async () => {
  const { model } = recorded("", "Clint Eastwood is still alive [1].", "");
  const result = await runChatTurn(request("is clint eastwood alive"), { model, judges: judges(5), reader }, settings);
  const { checked, metrics } = await measureTurn(
    { question: "is clint eastwood alive", shown: result.shown, stories: result.stories },
    { model, embed, judges: judges(5), settings, charsMax: settings.budgets.desktop.story_chars });
  expect([checked.sentences[0]!.verdict, metrics.contradicted, metrics.answer_relevancy, metrics.score])
    .toEqual(["contradicted", true, null, 0]);
  expect(metrics.question_timings).toMatchObject({ decode_tokens: 5 });
});

test("a question about a past month also reads later reports of it", async () => {
  const { model } = recorded("", "He died at 96 [1].");
  const result = await runChatTurn(request("did eastwood die in October"), { model, judges: judges(5), reader }, settings);
  expect([result.window, result.trace.outcome]).toEqual([{ from: "2026-10-01", to: DATE }, "answered"]);
});

test("without the helper models the answer is still shown", async () => {
  const { model } = recorded(PLAN, "He died at 96 [1].");
  const result = await runChatTurn(request("is clint eastwood alive"), { model, judges: null, reader }, settings);
  expect([result.trace.outcome, result.shown, result.weak]).toEqual(["answered", "He died at 96 [1].", false]);
});

test("a stop while planning or ranking ends the turn with no answer, and ranking stops between batches", async () => {
  const many = readerOf(Array.from({ length: 20 }, (_, i) => ({ ...day.items[0]!, item_id: `obit-${i}` })));
  const controller = new AbortController();
  let scored = 0;
  const stopping: Judges = {
    ...judges(5), relevance: async (_query, passages) => {
      scored += 1;
      controller.abort();
      return passages.map(() => 5);
    },
  };
  const ranking = recorded(PLAN, "He died at 96 [1].");
  const result = await runChatTurn(request("is clint eastwood alive"),
    { model: ranking.model, judges: stopping, reader: many, signal: controller.signal }, settings);
  expect([result.trace.outcome, result.shown, result.prompt, scored, ranking.asked.length])
    .toEqual(["stopped", "", null, 1, 1]);
  expect(Object.keys(result.trace.stage_ms)).toEqual(["query", "retrieve", "rerank"]);
  const planning = recorded(PLAN);
  const early = await runChatTurn(request("is clint eastwood alive"),
    { model: planning.model, judges: judges(5), reader, signal: AbortSignal.abort() }, settings);
  expect([early.trace.outcome, early.trace.candidates, early.trace.retrieval]).toEqual(["stopped", [], null]);
});

test("a model that can reason gets room to, and one that writes no answer is asked to answer at once", async () => {
  // The plan call reasons too; the answer comes back empty, and is asked again without.
  const reasoner = recorded(PLAN, "", "He died at 96 [1].");
  reasoner.model.reasoningTokens = 1024;
  const budget = { ...settings.budgets.desktop, answer_tokens: 5 };
  const reasoned: (string | null)[] = [];
  const result = await runChatTurn(
    { ...request("is clint eastwood alive"), budget }, {
      model: reasoner.model, judges: judges(5), reader,
      onWriting: (call, _reply, reasoning) => call === "answer" && reasoned.push(reasoning),
    },
    { ...settings, intent: { ...settings.intent, think: true } });
  // The second attempt writes without reasoning, and the first attempt's stays shown.
  expect(reasoned.at(-1)).toBe("Weigh it.");
  expect(reasoner.asked)
    .toEqual([settings.intent.output_tokens + 1024, budget.answer_tokens + 1024, budget.answer_tokens]);
  expect(reasoner.thought).toEqual([true, true, false]);
  // The reasoning that led nowhere is still kept, and the second reply used all 5 of its tokens.
  expect([result.shown, result.reasoning, result.trace.query!.reasoning, result.cut_off])
    .toEqual(["He died at 96 [1].", "Weigh it.", "Weigh it.", true]);
  const off = recorded(PLAN, "He died at 96 [1].");
  off.model.reasoningTokens = 1024;
  await runChatTurn(request("is clint eastwood alive"), { model: off.model, judges: judges(5), reader },
    { ...settings, think: false, intent: { ...settings.intent, think: false } });
  expect([off.asked[1], off.thought]).toEqual([settings.budgets.desktop.answer_tokens, [false, false]]);
});

test("a model that writes nothing is asked again with its answer started", async () => {
  const { reply_start } = settings.prompts;
  const silent = recorded(PLAN, "", `${reply_start} he died at 96 [1].`);
  const result = await runChatTurn(
    request("is clint eastwood alive"), { model: silent.model, judges: judges(5), reader }, settings);
  expect([result.shown, silent.primed[2]]).toEqual([`${reply_start} he died at 96 [1].`, reply_start]);
  // The reply that showed nothing is kept in the trace.
  expect(result.trace.first_try).toMatchObject({ answer: "", timings: { decode_tokens: 5 } });
  // A second reply that adds nothing leaves no answer.
  const mute = recorded(PLAN, "", reply_start);
  const none = await runChatTurn(
    request("is clint eastwood alive"), { model: mute.model, judges: judges(5), reader }, settings);
  expect(none.shown).toBe("");
});

test("plain small talk is answered without the model; the model's CHAT holds only when no story answers", async () => {
  const listed = recorded();
  const greeted = await runChatTurn(request("hi, who are you"), { model: listed.model, judges: judges(5), reader }, settings);
  expect([greeted.kind, greeted.stories, greeted.prompt, listed.asked]).toEqual(["chat", [], null, []]);
  expect(greeted.shown).toContain(settings.name);
  // "that was lovely, cheers" is not listed; the model calls it small talk and no story answers it.
  const judged = recorded("Intent: A thank you.\nType: chat", "You are welcome.");
  const thanked = await runChatTurn(
    request("that was lovely, cheers"), { model: judged.model, judges: judges(-20), reader }, settings);
  expect([thanked.kind, thanked.stories, thanked.shown]).toEqual(["chat", [], "You are welcome."]);
  expect(judged.read[1]![0]!.content).toContain(settings.name);
  // A news question the model wrongly calls small talk is answered, as a story answers it.
  const wrong = recorded("CHAT", "He died at 96 [1].");
  const asked = await runChatTurn(
    request("is clint eastwood alive"), { model: wrong.model, judges: judges(5), reader }, settings);
  expect([asked.kind, asked.stories.length, asked.shown]).toEqual(["question", 1, "He died at 96 [1]."]);
  // A reply that answers instead of planning changes nothing: the question is searched as typed.
  const chatty = recorded("I am doing well, how can I help you?", "He died at 96 [1].");
  const searched = await runChatTurn(
    request("is clint eastwood alive"), { model: chatty.model, judges: judges(5), reader }, settings);
  expect([searched.trace.query!.rejected, searched.trace.query!.searched])
    .toEqual(["no question", ["is clint eastwood alive"]]);
});
