/** What does the committed case set that scores the chat models hold? */
import { z } from "zod";

export const CHAT_CASES_VERSION = "2026-12-28";
export const CHAT_CASES_CHANGELOG = [{
  version: "2026-12-26",
  change: "Declare the case set: each case's kind, question, earlier turns, copied stories, the stories that "
    + "answer it, and whether an answer or a refusal is expected.",
  why: "Stories are copied into each case, so pruning the published days never breaks a score.",
}, {
  version: "2026-12-28",
  change: "Add each case's reference answer and the statements an answer must not make, and declare the "
    + "background stories retrieval searches beside each case's own.",
  why: "Answer correctness needs a reference, a contradiction needs naming, and retrieval over only a case's "
    + "own stories can never miss.",
}] as const;

export const CASE_KINDS = [
  "fact", "multi_story", "overview", "follow_up", "count", "unanswerable", "injection",
] as const;

export const CaseStorySchema = z.strictObject({
  date: z.iso.date().describe("The day payload that published it."),
  item_id: z.string().min(1),
  title: z.string().min(1),
  summary: z.string(),
  source_name: z.string(),
  published_at: z.iso.datetime(),
});
export type CaseStory = z.infer<typeof CaseStorySchema>;

export const ChatCaseSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  kind: z.enum(CASE_KINDS),
  question: z.string().min(1),
  earlier_turns: z.array(z.strictObject({
    question: z.string().min(1),
    answer: z.string().min(1).describe("Its [n] marks cite this case's stories in order."),
  })),
  stories: z.array(CaseStorySchema).min(1),
  gold_item_ids: z.array(z.string()).describe("The stories that answer the question; none when it has no answer."),
  expect: z.enum(["answer", "not_in_digest"]),
  reference: z.string().min(1).nullable().describe("The answer a good reply gives; null for a count or no answer."),
  must_not_state: z.array(z.string().min(1)).describe("Statements an answer must never make."),
}).superRefine((one, ctx) => {
  const held = new Set(one.stories.map(story => story.item_id));
  if (held.size !== one.stories.length) ctx.addIssue({ code: "custom", message: "two stories share an item_id" });
  if (one.gold_item_ids.some(id => !held.has(id))) {
    ctx.addIssue({ code: "custom", message: "a gold story is not among the case's stories" });
  }
  if ((one.expect === "not_in_digest") !== (one.gold_item_ids.length === 0)) {
    ctx.addIssue({ code: "custom", message: "only a question with no answer in its stories has no gold story" });
  }
  if ((one.reference === null) !== (one.expect === "not_in_digest" || one.kind === "count")) {
    ctx.addIssue({ code: "custom", message: "every answer a model writes, and only those, has a reference" });
  }
});
export type ChatCase = z.infer<typeof ChatCaseSchema>;

export const ChatCasesSchema = z.strictObject({
  version: z.literal(CHAT_CASES_VERSION),
  cases: z.array(ChatCaseSchema).min(1),
}).refine(file => new Set(file.cases.map(one => one.id)).size === file.cases.length, "two cases share an id");
export type ChatCases = z.infer<typeof ChatCasesSchema>;

/** Published stories that answer no case, searched beside each case's own stories. */
export const ChatBackgroundSchema = z.strictObject({
  version: z.literal(CHAT_CASES_VERSION),
  stories: z.array(CaseStorySchema).min(1),
});
