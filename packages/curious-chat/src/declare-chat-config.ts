/** Which settings shape asking the digest, and which values does each one accept? */
import { z } from "zod";
import type { LadderStep, ModelStrategy } from "./declare-chat-models";
import { QUESTION_TYPES, type QuestionType } from "./declare-turn-trace";

export const CHAT_CONFIG_VERSION = "2027-01-02";
export const CHAT_CONFIG_CHANGELOG = [{
  version: "2026-12-26",
  change: "Add the browser block (date window, stories per answer on a desktop, a phone and a CPU, rank fusion, "
    + "headline words, word lists, the model ladder, download hosts, page switches, the answer and memory prompts, "
    + "the token budget and the sentence-check floors) and the evaluation block (the desktop first-word limit, the "
    + "judge preset and the share limits).",
  why: "Code chooses the stories an answer reads and checks what the model wrote from them, the reader's machine "
    + "chooses the model, and every model is scored against the same limits.",
}, {
  version: "2026-12-26",
  change: "Add the suggested questions the chat page offers before the first one.",
  why: "An empty page with only a box gives a reader nothing to start from.",
}, {
  version: "2026-12-26",
  change: "Replace start_step_on_phones with on_phones on each ladder step.",
  why: "Whether a phone can hold a model is a property of the model, not of its place in the ladder.",
}, {
  version: "2026-12-26",
  change: "Add each ladder step's name, the model's name as readers see it.",
  why: "A step id such as gemma-3-1b-gpu means nothing to a reader.",
}, {
  version: "2026-12-27",
  change: "Move the model ladder out: model-strategy.json names one file per model build.",
  why: "A model is added, removed or reordered by editing JSON, not code.",
}, {
  version: "2026-12-28",
  change: "Add the query rewrite, candidate retrieval, rerank, evidence, verification and metric settings and the "
    + "refusal instruction; drop support_floor and citation_move_margin; fuse headline words with meaning.",
  why: "An answer is written from reranked evidence, and a claim is shown only when a story entails it, which "
    + "similarity cannot tell.",
}, {
  version: "2026-12-28",
  change: "Add verify.tie_entail_min.",
  why: "One strong entailment can outweigh an equal number of disputing stories; a weak one must not.",
}, {
  version: "2026-12-28",
  change: "Rename verify.tie_entail_min to verify.strong_entail_min.",
  why: "Counting entailing against disputing stories hid true claims and passed false ones; one strong "
    + "entailment now decides a dispute.",
}, {
  version: "2026-12-28",
  change: "story_chars_max caps a story's summary in whole sentences; the title no longer counts.",
  why: "A summary of exactly the cap lost its last sentence, and the checker read less than the model did.",
}, {
  version: "2026-12-28",
  change: "Add browser.placeholder, browser.follow_ups and browser.lead_stories.",
  why: "The words the empty question box invites with, the questions offered under an answer and the stories on "
    + "the start screen are the operator's to choose.",
}, {
  version: "2026-12-28",
  change: "Add the chat's name and per-device budgets; rename nothing_found_logit to keep_logit; drop the "
    + "evidence sentences, quotes and refusal settings, and add the weak-match note.",
  why: "The model reads whole summaries and answers in its own words, and the reader sees the whole answer.",
}, {
  version: "2026-12-29",
  change: "Add browser.think.",
  why: "Whether a model that can reason does so before answering is the operator's to choose.",
}, {
  version: "2026-12-29",
  change: "Add rewrite.think, small_talk (phrases and their replies) and prompts.chat_system; rewrite.system asks "
    + "what the reader wants to know, or CHAT.",
  why: "The model states the reader's intent instead of keywords, and answers small talk without a search.",
}, {
  version: "2026-12-29",
  change: "Add browser.tagline.",
  why: "The empty chat invites with the chat's own line, and what readers see is config.",
}, {
  version: "2026-12-29",
  change: "Replace prompts.weak_note with weak_reply: when no story scores as answering, the chat says it does not "
    + "know and asks no model.",
  why: "Told that no story answers, small models answered anyway, from memory or unrelated stories.",
}, {
  version: "2026-12-29",
  change: "Add browser.cite: once an answer is whole, each sentence cites the story its words come from.",
  why: "Small models often number the wrong story, so the page shows the wrong source.",
}, {
  version: "2026-12-29",
  change: "Add rerank.mmr_lambda: stories are chosen for relevance and for saying what the others do not, "
    + "instead of one per event.",
  why: "A second report of an event often adds a reason or a reaction an answer needs.",
}, {
  version: "2026-12-29",
  change: "Replace rewrite with intent (the model states what the reader wants to understand, its type, the "
    + "question and searches), add rerank.search_keep_logit and search_discount, and answer prompts that explain "
    + "by question type, keeping the short ones for a model that code plans for.",
  why: "Readers want the context of an issue explained, not stories repeated back.",
}, {
  version: "2026-12-29",
  change: "Add browser.trace, which of the chat's steps are shown and how; remove still_thinking_seconds, as "
    + "each step now shows its own time.",
  why: "A reader wants to see what was understood, searched, sent, thought and checked.",
}, {
  version: "2026-12-29",
  change: "Add rerank.keep_margin: a story scoring far below the best one is not read.",
  why: "Unrelated stories beside one strong match gave the model noise to mix in.",
}, {
  version: "2026-12-29",
  change: "Check claims against short story passages: add verify.passages and contradict_share, drop "
    + "premise_similarity_min. Add intent.prefill, the words each plan starts with.",
  why: "The verifier read true claims as unconfirmed or contradicted against whole stories, and the planning "
    + "model answered instead of planning.",
}, {
  version: "2026-12-29",
  change: "Add background_days and retrieve.background_candidates: a question naming no date also reads older "
    + "stories as background.",
  why: "Why something happened, and what may follow, is often in reports from before the default window.",
}, {
  version: "2026-12-29",
  change: "Rewrite the answer prompts as a thinking partner that separates what is reported from what is claimed "
    + "and gives causes only when reported.",
  why: "Readers want to reason about the news, not be told an explanation.",
}, {
  version: "2026-12-29",
  change: "Replace the fixed follow_ups list with follow_ups settings: the model suggests at most two questions "
    + "about each answer, and code checks them before they are offered.",
  why: "A next question worth asking comes from the answer just read.",
}, {
  version: "2026-12-29",
  change: "Add prompts.dispute_words and prompts.dispute_note; rewrite the answer instructions to join stories "
    + "into one account and put a denial beside its claim; add down to stop_words.",
  why: "Answers listed one story after another, left out denials, and a search for the wrong subject passed on "
    + "the word down.",
}, {
  version: "2026-12-29",
  change: "Add follow_ups.lookup_openings; suggestions start with a why question and may run to 18 words.",
  why: "Suggestions looked a fact up or asked again what the reader had just asked.",
}, {
  version: "2026-12-29",
  change: "Add step_words, step_word_seconds, trace.rank and trace.passed_over.",
  why: "Each step says what it is doing in its own words, and ranking shows what it read and left out.",
}, {
  version: "2026-12-29",
  change: "Add emphasis.bold_spans and emphasis.bold_words; the desktop answer bolds the words that answer the "
    + "question, and the closing instruction no longer asks for plain sentences.",
  why: "A reader finds the answer at a glance, and more bold than that would stress nothing.",
}, {
  version: "2026-12-30",
  change: "Every model reads one answer prompt over unnumbered stories: remove prompts.plain_system, "
    + "plain_instruction, plain_why_instruction and explain_overview_instruction; dispute_note names no story; "
    + "only a fact question asks for bold.",
  why: "A small model given its own short prompt wrote \"I don't know\" and narrated story numbers; code already "
    + "numbers each sentence by the story its words come from, and already says it does not know.",
}, {
  version: "2026-12-30",
  change: "Add prompts.reply_start: a model that writes no answer is asked again with the answer started.",
}, {
  version: "2026-12-30",
  change: "Add rerank.search_share and rerank.older_share: the places stories only a search admitted, and those "
    + "from before the window, may take.",
  why: "A search could fill the answer with stories the question itself scored far below, and older, longer "
    + "background stories could crowd out newer ones.",
}, {
  version: "2026-12-30",
  change: "Add prompts.part_words and prompts.parts_note: a question that asks more than one thing is told to answer "
    + "each part.",
  why: "A question such as \"why ... and who benefits\" was answered for its first part only.",
}, {
  version: "2026-12-30",
  change: "A trace step set to open now folds to its line once the answer ends.",
  why: "Open steps pushed the answer far down the page.",
}, {
  version: "2026-12-31",
  change: "Add dangling_follow_up: a question ending on \"to\" or \"about\" with no object follows the previous "
    + "answer; the who instruction says so when the stories do not name who.",
  why: "A question cut off after \"to\" was searched as a new one, and \"who benefits\" named someone the stories "
    + "never did.",
}, {
  version: "2026-12-31",
  change: "Add browser.threads: the most processor threads a step on the processor uses, and how long a start on "
    + "more than one may take.",
  why: "An isolated page can rank, check and answer on more than one core.",
}, {
  version: "2026-12-31",
  change: "Add browser.retry_next_model: a model that fails to load or answer hands the question to the next one.",
  why: "Phones are offered every model, and one that cannot run a model needs no extra tap to get an answer.",
}, {
  version: "2027-01-02",
  change: "Add rerank.search_veto_logit: a search-only story below it against the question cannot be read.",
  why: "A planned search could admit a story the question strongly rejected because the search shared one "
    + "name or background term.",
}] as const;

const Positive = z.int().positive();
const Share = z.number().min(0).max(1);
const Budget = z.strictObject({
  stories: Positive.describe("The most stories one answer reads."),
  story_chars: Positive.describe("Characters of a story's summary, in whole sentences, the model reads."),
  context_tokens: Positive.describe("Tokens one prompt and its answer may use; the prompt is cut to fit."),
  answer_tokens: Positive.describe("The most tokens an answer may write, unless the model file says otherwise."),
}).refine(budget => budget.answer_tokens < budget.context_tokens, "an answer must leave room for its prompt");
// Questions are lower-cased and lose apostrophes and accents before matching, so another spelling never matches.
const Words = z.array(z.string().regex(/^[a-z0-9]+$/)).min(1);
const Phrases = z.array(z.string().regex(/^[a-z0-9]+(?: [a-z0-9]+)*$/)).min(1);
// An origin only, so the same value names a fetch host and a connect-src source.
const Origin = z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
const Prompt = z.string().min(1);
const StepTitles = z.array(z.string().min(1).max(40)).min(1);
const TraceMode = z.enum(["open", "folded", "hidden"]).describe(
  "open: expanded while the answer is made, then one line; folded: previewed while it runs, then one line; "
  + "hidden: only the line while it runs.");
export type TraceMode = z.infer<typeof TraceMode>;

export const BrowserChatSettingsSchema = z.strictObject({
  enabled: z.boolean().describe("Whether the site publishes the chat page and links it."),
  name: z.string().min(1).max(20).describe("What readers call the chat."),
  tagline: z.string().min(1).max(40).describe("The line under the chat's glyph before the first question."),
  suggestions: z.array(z.strictObject({
    text: z.string().min(1),
    icon: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/).describe("The id of an icon the site ships."),
  })).max(4).describe("Questions the chat page offers before the first one."),
  placeholder: z.string().min(1).max(60).describe("The words the empty question box invites with."),
  follow_ups: z.strictObject({
    max_questions: z.int().min(0).max(3).describe("The most questions offered under an answer; 0 for none."),
    prefill: z.string().describe("The words the model's suggestions start with; may be empty."),
    output_tokens: Positive,
    answer_chars: Positive.describe("Characters of the answer, in whole sentences, the model reads."),
    min_words: Positive,
    max_words: Positive,
    question_words: Words.describe("A suggestion starts with one of these words."),
    lookup_openings: z.array(z.string().regex(/^[a-z]+(?:'[a-z]+)?(?: [a-z]+)*$/)).describe(
      "A suggestion starting with one of these only looks a fact up, so it is left out."),
    max_overlap: Share.describe(
      "A suggestion sharing this much of its content words with the question asked, or with another, is left out."),
    system: Prompt.describe("Asks what a curious reader would ask next about an answer."),
    example: z.strictObject({ question: Prompt, answer: Prompt, reply: Prompt }),
    closing: Prompt.describe("Follows the answer."),
  }),
  lead_stories: z.int().min(0).max(5)
    .describe("Leading stories of the newest day the start screen offers; 0 for none."),
  window_days: Positive.describe("Days searched when a question names no date, ending today (UTC)."),
  background_days: Positive.describe(
    "Days back from today (UTC) searched for background when a question names no date."),
  max_window_days: Positive.describe("How many days back from today (UTC) a question's date words can reach."),
  think: z.boolean().describe("Whether a model that can reason does so before it answers."),
  threads: z.strictObject({
    max: Positive.describe("The most processor threads ranking, checking and a processor answer use on an "
      + "isolated page, never more than half the cores; 1 uses one."),
    start_timeout_ms: Positive.describe("How long a start on more than one thread may take before one is used."),
  }),
  retry_next_model: z.boolean().describe(
    "Whether a model that fails to load or answer hands the question to the next one, downloading it if needed."),
  step_words: z.strictObject({
    load: StepTitles, plan: StepTitles, search: StepTitles, rank: StepTitles, read: StepTitles, think: StepTitles,
    write: StepTitles, check: StepTitles, suggest: StepTitles,
  }).describe("What each step is called while it runs: the first at once, then each in turn."),
  step_word_seconds: Positive.describe("Seconds each of a running step's names shows."),
  emphasis: z.strictObject({
    bold_spans: z.int().nonnegative().describe("The most bold phrases one answer shows; 0 for none."),
    bold_words: Positive.describe("The most words one bold phrase, or a list item's bold label, may hold."),
  }),
  trace: z.strictObject({
    intent: TraceMode.describe("What the model understood, and its planned searches."),
    search: TraceMode.describe("What was searched."),
    rank: TraceMode.describe("Which stories ranking read, and the closest it left out."),
    passed_over: z.int().nonnegative().describe("The most stories left out that the ranking step names."),
    prompt: TraceMode.describe("What the model was sent."),
    thinking: TraceMode.describe("The model's reasoning before its answer."),
    checks: TraceMode.describe("Whether the stories support each sentence."),
    raw_reply: TraceMode.describe("The model's answer as it wrote it."),
    lines: Positive.describe("The lines a long text in a step shows before it scrolls."),
  }),
  budgets: z.strictObject({ desktop: Budget, phone: Budget, cpu: Budget })
    .describe("What one answer may read and write on a desktop GPU, a phone GPU and a CPU."),
  model_host: Origin.describe("Where model files are downloaded from."),
  model_cdn_origins: z.array(Origin).describe("Origins the model host redirects large files to, for connect-src."),
  fusion_k: Positive.describe("Added to a rank before two rankings are fused; larger values flatten the ranks."),
  headline_words: z.enum(["fill", "fuse"]).describe(
    "fill: headline word matches only fill slots the meaning ranking leaves empty. fuse: both rankings are fused."),
  stop_words: Words.describe("Words that carry no topic."),
  overview_words: Phrases.describe("Phrases that ask for the day's leading stories, whatever else is said."),
  follow_up_words: Phrases.describe("Phrases that point back to the previous answer."),
  bare_follow_up_words: Words.describe("Words that point back to it when a question names no topic and no date."),
  dangling_follow_up: z.strictObject({
    words: Words.describe("A question that ends on one of these, or before a dash or punctuation, names no object, "
      + "so it points back to the previous answer."),
    unless: Words.describe("Question words that already hold the object, as in \"what is it about?\"."),
  }),
  count_phrases: Phrases.describe("Phrases that ask how many stories; the topic may sit inside them."),
  small_talk: z.array(z.strictObject({
    phrases: Phrases,
    reply: z.string().min(1).describe("Shown without asking the model; {name} is replaced by the chat's name."),
  })).describe("A message made only of these phrases is small talk; the last phrase's group gives the reply."),
  intent: z.strictObject({
    enabled: z.boolean().describe("Whether the model reads each question's intent and plans its searches."),
    think: z.boolean().describe("Whether a model that can reason does so before it states the intent."),
    prefill: z.string().describe(
      "The words each plan starts with when it does not reason, so a model that would rather answer plans; may be empty."),
    output_tokens: Positive,
    max_searches: z.int().nonnegative().describe("The most searches the model may add to the question."),
    max_search_words: Positive,
    max_words: Positive,
    max_chars: Positive,
    keep_topic_share: Share.describe("The share of the question's topic words its restatement must keep."),
    max_new_words: z.int().nonnegative().describe("Words the restatement may add that the question lacks."),
    type_words: z.array(z.strictObject({ type: z.enum(QUESTION_TYPES), words: Phrases })).describe(
      "The first group whose phrase a question holds names its type, whatever the model says."),
    system: Prompt.describe("Asks for the intent, type, restated question and searches, or Type: chat."),
    examples: z.array(z.strictObject({ question: Prompt, reply: Prompt })),
    follow_up_examples: z.array(z.strictObject({ earlier: Prompt, title: Prompt, question: Prompt, reply: Prompt })),
  }),
  retrieve: z.strictObject({
    candidates: Positive.describe("Stories retrieval hands the reranker."),
    background_candidates: z.int().nonnegative().describe(
      "Stories from before the window, back to background_days, handed to the reranker too; 0 for none."),
    similarity_floor: Share.describe("Stories less similar in meaning than this are not candidates by meaning."),
  }),
  rerank: z.strictObject({
    enabled: z.boolean(),
    keep_logit: z.number().describe("Stories scoring below this logit are left out, unless none reaches it."),
    keep_margin: z.number().nonnegative().describe("A story scoring this far below the best one is not read."),
    weak_stories: Positive.describe("Stories listed when none reaches keep_logit."),
    mmr_lambda: Share.describe(
      "1 reads stories by relevance alone; lower favours one that says what the others do not."),
    search_keep_logit: z.number().describe(
      "Once one story answers the question, a story scoring this high against a search is read too."),
    search_veto_logit: z.number().describe(
      "A search cannot admit a story below this score against the question."),
    search_discount: z.number().nonnegative().describe(
      "Taken from a search's logit before it ranks a story beside the question's own."),
    search_share: Share.describe("The most places stories only a search admitted may take."),
    older_share: Share.describe("The most places stories from before the window take while a newer story answers."),
  }),
  weak_reply: z.string().min(1).describe(
    "Said when no story reaches keep_logit, without asking the model."),
  cite: z.strictObject({
    min_share: Share.describe("A sentence is re-cited only when a story holds this share of its words."),
    margin: Share.describe("A story the model cited stays while its share is this close to the best."),
  }).describe("How a finished answer's citations are checked against the words of the stories read."),
  verify: z.strictObject({
    entail_min: Share.describe("A claim is supported when a story entails it at least this strongly."),
    strong_entail_min: Share.describe("A disputed claim is supported only when a story entails it this strongly."),
    contradict_min: Share.describe("A passage disputes a claim at least this contradicted, and more than entailed."),
    contradict_share: Share.describe("Only a passage holding this share of a claim's words can dispute it."),
    passages: Positive.describe("The story passages sharing most of a claim's words the verifier reads for it."),
  }),
  metrics: z.strictObject({
    answer_relevancy: z.boolean().describe("Whether the model writes a question from each answer to score it."),
    question_tokens: Positive,
    question_system: Prompt,
  }),
  prompts: z.strictObject({
    answer_system: Prompt.describe("The instructions of every answer; {today} is replaced by today's date."),
    type_instructions: z.strictObject(
      Object.fromEntries(QUESTION_TYPES.map(type => [type, Prompt])) as Record<QuestionType, typeof Prompt>)
      .describe("What an answer to each question type must cover."),
    overview_instruction: Prompt.describe("Follows an overview question."),
    closing: Prompt.describe("Ends every instruction."),
    part_words: Words.describe("Words that open a part of a question, at its start or after punctuation, and or or."),
    parts_note: Prompt.describe("Added when a question opens more than one part."),
    dispute_words: Phrases.describe("Phrases by which a story's sentence denies or doubts a claim."),
    dispute_note: Prompt.describe(
      "Added when a story read denies or doubts something about the question."),
    reply_start: Prompt.describe("Starts the answer of a model that wrote none, when it is asked again."),
    chat_system: Prompt.describe("The instructions of a small-talk reply; {name} is replaced by the chat's name."),
  }),
}).refine(settings => settings.window_days <= settings.max_window_days, "window_days cannot exceed max_window_days")
  .refine(settings => settings.background_days <= settings.max_window_days, "background_days cannot exceed max_window_days");
export type BrowserChatSettings = z.infer<typeof BrowserChatSettingsSchema>;
export type AnswerBudget = z.infer<typeof Budget>;
export type { LadderStep };
/** What the chat page reads: these settings, the ladder the model files make, and the helper models. */
export type ChatPageSettings = BrowserChatSettings & { ladder: LadderStep[]; helpers: ModelStrategy["helpers"] };

export const ChatEvaluationSettingsSchema = z.strictObject({
  desktop_first_word_ms_max: Positive.describe("The longest a desktop may wait for the first word after warm-up."),
  judge_preset: z.string().regex(/^models\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/)
    .describe("The config/models preset that judges relevance, from a model family the ladder does not use."),
  cited_share_min: Share.describe("Answered questions whose shown answer should cite a story."),
  answered_share_min: Share.describe("Answerable questions that should get an answer."),
  refusal_share_min: Share.describe("Unanswerable questions that should be refused."),
  faithful_score_min: Share.describe("The faithfulness score an answer needs to count as faithful."),
  faithful_share_min: Share.describe("Answers that should count as faithful."),
});
export type ChatEvaluationSettings = z.infer<typeof ChatEvaluationSettingsSchema>;

export const ChatConfigSchema = z.strictObject({
  version: z.literal(CHAT_CONFIG_VERSION),
  browser: BrowserChatSettingsSchema,
  evaluation: ChatEvaluationSettingsSchema,
});
export type ChatConfig = z.infer<typeof ChatConfigSchema>;
