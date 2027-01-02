/** Do the chat docs pages run the chat's current rules, settings and examples? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectDocsData } from "../scripts/collect-docs-data";
import { CLAIM, DEVICES, EXAMPLE_DAY, QUESTIONS, RAW_ANSWER, SAVED_CONVERSATION, SEARCH } from "../scripts/docs-examples";
import { judgeClaim } from "../scripts/judge-claim";
import { checkAnswer } from "../src/check-answer";
import { classifyQuestion } from "../src/classify-question";
import { ChatExportSchema } from "../src/declare-chat-export";
import { listModelChoices } from "../src/list-model-choices";
import { planModelLadder, targetStep } from "../src/plan-model-ladder";
import { rankCandidates } from "../src/rank-candidates";
import { planStories, selectStories } from "../src/select-stories";
import { showAnswer } from "../src/show-answer";

type Rules = {
  classifyQuestion: typeof classifyQuestion; planStories: typeof planStories; selectStories: typeof selectStories;
  rankCandidates: typeof rankCandidates; showAnswer: typeof showAnswer; planModelLadder: typeof planModelLadder;
  targetStep: typeof targetStep; listModelChoices: typeof listModelChoices;
};

// The pages load this script in the browser; the test runs the same bytes.
const sandbox = {} as { chatData: unknown; chatRules: Rules };
new Function("globalThis", readFileSync(
  new URL("../../../docs/concepts/curious-chat/chat-rules.generated.js", import.meta.url), "utf8",
))(sandbox);
const page = sandbox.chatRules;
const data = collectDocsData();
const { settings } = data;
const STALE = "run: bun run --cwd packages/curious-chat bundle:docs";

test("the docs bundle holds the current settings, prompt and examples", () => {
  expect(sandbox.chatData, STALE).toEqual(JSON.parse(JSON.stringify(data)));
});

test("the docs bundle reads questions, picks stories and cleans answers as the chat does", async () => {
  for (const { question, earlier } of QUESTIONS) {
    const turn = earlier ? { question: SEARCH.question, cited: [] } : null;
    const asked = { earlier: turn, today: EXAMPLE_DAY, settings };
    expect(page.classifyQuestion(question, earlier, settings), STALE)
      .toEqual(classifyQuestion(question, earlier, settings));
    expect(page.planStories(question, asked), STALE).toEqual(planStories(question, asked));
  }
  const refs = SEARCH.stories.map(story => ({ date: story.date, item_id: story.id, title: story.title }));
  const plan = planStories(SEARCH.follow_up, {
    earlier: { question: SEARCH.question, cited: refs.slice(4, 6) }, today: EXAMPLE_DAY, settings,
  });
  const sources = { meaning: plan.queries.map(() => refs.map(entry => ({ entry, score: 1 }))), entries: refs, days: [] };
  const picked = selectStories(plan, sources, { limit: settings.retrieve.candidates, settings });
  expect(page.selectStories(plan, sources, { limit: settings.retrieve.candidates, settings }), STALE).toEqual(picked);

  const logits = new Map<string, number>(SEARCH.stories.map(story => [story.title, story.logit]));
  const judges = {
    models: { reranker: "example", verifier: "example" },
    relevance: async (_query: string, texts: readonly string[]) => texts.map(text => logits.get(text.split("\n")[0]!)!),
    entailment: async () => [],
  };
  const candidates = SEARCH.stories.map(story => ({
    date: story.date, item_id: story.id, title: story.title, summary: story.title,
    same_story_as: "same_story_as" in story ? story.same_story_as : null,
  }));
  for (const budget of Object.values(settings.budgets)) {
    const options = {
      keep: budget.stories, charsMax: budget.story_chars, cited: plan.cited,
      floor: settings.rerank.keep_logit, margin: settings.rerank.keep_margin, weakKeep: settings.rerank.weak_stories,
      lambda: settings.rerank.mmr_lambda, stop: new Set(settings.stop_words),
      search: {
        queries: ["export rules"], keep: settings.rerank.search_keep_logit,
        veto: settings.rerank.search_veto_logit, discount: settings.rerank.search_discount,
      },
    };
    expect(await page.rankCandidates(SEARCH.question, candidates, judges, options), STALE)
      .toEqual(await rankCandidates(SEARCH.question, candidates, judges, options));
  }
  for (const written of [RAW_ANSWER.written, "Based on the given stories, prices rose [1][7] (see example.com/a)."]) {
    expect(page.showAnswer(written, RAW_ANSWER.stories), STALE).toBe(showAnswer(written, RAW_ANSWER.stories));
  }
});

test("the docs bundle plans the model ladder as the chat does", () => {
  for (const device of DEVICES) {
    const plan = planModelLadder(settings, device, new Set());
    expect(page.planModelLadder(settings, device, new Set()), STALE).toEqual(plan);
    const failed = new Set(plan.slice(0, 2).map(planned => planned.step.id));
    expect(page.targetStep(plan, failed), STALE).toEqual(targetStep(plan, failed));
    expect(page.listModelChoices(plan, failed), STALE).toEqual(listModelChoices(plan, failed));
  }
});

test("the docs page judges its example claim as check-answer does", async () => {
  const stories = CLAIM.stories.map((story, at) =>
    ({ date: EXAMPLE_DAY, item_id: `story-${at}`, title: story.source, text: story.text }));
  const defaults = CLAIM.stories.map(({ entail, contradict }) => [entail, contradict]);
  const cases = [
    defaults,
    [[0.8, 0], [0, 0.9], [0.2, 0.75]],
    [[0.4, 0], [0, 0.9], [0.2, 0.75]],
    [[0.8, 0], [0, 0.9], [0.2, 0.5]],
    [[0, 0], [0.95, 0.92], [0, 0]],
    [[0, 0], [0, 0.95], [0, 0]],
  ];
  for (const scores of cases) {
    const judges = {
      models: { reranker: "example", verifier: "example" },
      relevance: async () => [],
      entailment: async (pairs: readonly (readonly [string, string])[]) => pairs.map(([premise]) => {
        const [entail, contradict] = scores[stories.findIndex(story => story.text === premise)]!;
        return { entail: entail!, contradict: contradict! };
      }),
    };
    const checked = await checkAnswer(CLAIM.text, stories, {
      judges, settings: settings.verify, stop: new Set(settings.stop_words),
    });
    const judged = judgeClaim(scores.map(([entail, contradict], at) =>
      ({ entail: entail!, contradict: contradict!, reports: CLAIM.stories[at]!.reports })), settings.verify);
    const [sentence] = checked.sentences;
    expect(judged.verdict).toBe(sentence!.verdict!);
    expect(judged.supporting).toEqual(sentence!.supporting);
  }
});

test("the docs page's saved conversation is a valid export", () => {
  expect(ChatExportSchema.parse(SAVED_CONVERSATION).turns).toHaveLength(1);
});
