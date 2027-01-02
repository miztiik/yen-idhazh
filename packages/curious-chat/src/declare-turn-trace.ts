/** What does a turn record of each stage: query, retrieve, rerank, reason and respond? */
import { z } from "zod";

const Day = z.iso.date();
const Count = z.int().nonnegative();
const Unit = z.number().min(0).max(1);
const Ms = z.number().nonnegative().nullable();

export const SENTENCE_FLAGS = [
  "uncited_sentence", "unsupported_sentence", "unsupported_number", "contradicted_sentence",
] as const;
export const VERDICTS = ["supported", "contradicted", "unconfirmed"] as const;
/**
 * What the reader gets: the model's answer, nothing, a count code wrote, "I don't know" from the
 * chat itself when no story scores as answering, or nothing because the reader stopped it before
 * the answer was written; older files hold related too.
 */
export const OUTCOMES = ["answered", "related", "nothing_found", "count", "declined", "stopped"] as const;
/** What kind of answer a question asks for; it decides how the answer is written. */
export const QUESTION_TYPES = ["fact", "why", "impact", "next", "compare", "who", "status", "what"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const STAGES = ["query", "retrieve", "rerank", "reason", "respond", "score"] as const;
export type Stage = (typeof STAGES)[number];
export type Outcome = (typeof OUTCOMES)[number];

/** What one call to the model cost, as measured in the browser. */
export const TimingsSchema = z.strictObject({
  first_word_ms: Ms,
  prefill_tokens: Count.nullable(),
  prefill_tps: z.number().nonnegative().nullable(),
  decode_tokens: Count.nullable(),
  decode_tps: z.number().nonnegative().nullable(),
  token_gap_ms: z.strictObject({ p50: Count, p95: Count, max: Count }).nullable().default(null)
    .describe("Milliseconds between the tokens written; null when fewer than two were."),
});
export type Timings = z.infer<typeof TimingsSchema>;
/** The timings of a call that was never made, or whose worker ended before it answered. */
export const NO_TIMINGS: Timings = {
  first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null,
  token_gap_ms: null,
};

const PassageRead = z.strictObject({ story: z.int().positive(), passage: z.string() }).nullable().default(null);

export const SentenceSchema = z.strictObject({
  text: z.string().describe("Without citation marks, list bullets, emphasis marks or a leading Yes or No."),
  wrote: z.array(z.int()).describe("The story numbers shown on it, the model's or the page's re-cited ones."),
  cites: z.array(z.int().positive()).describe("The stories it cites, by number in the prompt."),
  supporting: z.array(z.int().positive()).describe("Every story the verifier found to entail it."),
  assigned: z.boolean().describe("The model cited no story, and the verifier chose the one in cites."),
  claim: z.boolean().describe("False for a refusal or a lead-in, which state nothing."),
  verdict: z.enum(VERDICTS).nullable().describe("Null when it claims nothing."),
  entail: Unit.nullable(),
  contradict: Unit.nullable(),
  entail_from: PassageRead.describe("The story passage that gave entail; null when none was read."),
  contradict_from: PassageRead.describe("The story passage that gave contradict; null when none was read."),
  disputing: z.array(z.int().positive()).default([]).describe("Every story found to dispute it."),
  flags: z.array(z.enum(SENTENCE_FLAGS)),
});
export type CheckedSentence = z.infer<typeof SentenceSchema>;

export const QueryStageSchema = z.strictObject({
  original: z.string(),
  model_reply: z.string().nullable().describe("The model's whole reply to the query call; null when not asked."),
  reasoning: z.string().nullable().default(null).describe("What the model reasoned before that reply."),
  timings: TimingsSchema.nullable().default(null).describe("What the query call cost; null when not asked."),
  intent: z.string().nullable().default(null).describe("What the reader wants to understand, as the model put it."),
  type: z.enum(QUESTION_TYPES).nullable().default(null).describe("The kind of answer asked for."),
  rewrite: z.string().nullable().describe("What the reader wants to know, as the model put it, when the guards accept it."),
  searches: z.array(z.string()).default([]).describe("The model's accepted searches."),
  rejected: z.string().nullable().describe("Why the model's question was not used; null when none was rejected."),
  standalone: z.string().describe("The question the reranker reads."),
  searched: z.array(z.string()).describe("The texts ranked against the stories; empty for chat."),
});
export type QueryStage = z.infer<typeof QueryStageSchema>;

export const CandidateSchema = z.strictObject({
  date: Day,
  item_id: z.string(),
  score: z.number().describe("The fused retrieval score."),
  rerank: z.number().nullable().describe("The reranker's logit against the question; null when it did not run."),
  search_rerank: z.number().nullable().default(null)
    .describe("Its best logit against the model's searches; null when there were none."),
  kept: z.boolean().describe("Whether the model read it."),
});
export type CandidateTrace = z.infer<typeof CandidateSchema>;

export const EvidenceSchema = z.strictObject({
  story: z.int().positive().describe("The story's number in the prompt."),
  text: z.string(),
  score: z.number().nullable().describe("The reranker's logit; null for an overview's opening sentences."),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const MetricsSchema = z.strictObject({
  faithfulness: Unit.nullable().describe("RAGAS: claims the stories support, over all claims the model wrote."),
  context_precision: Unit.nullable().describe("RAGAS: useful stories ranked first; useful entails a claim."),
  answer_relevancy: Unit.nullable().describe("RAGAS: similarity of the question to one written from the answer."),
  generated_question: z.string().nullable(),
  question_reply: z.string().nullable().describe("The model's whole reply when asked for that question."),
  question_timings: TimingsSchema.nullable().default(null)
    .describe("What writing that question cost; null when not asked."),
  contradicted: z.boolean().describe("A claim the model wrote that its stories contradict."),
  score: Unit.nullable().describe(
    "The hill-climbing score of this turn: the harmonic mean of faithfulness and answer relevancy, 0 when a claim "
    + "is contradicted; null when the model wrote no claim or relevancy was not measured."),
});
export type Metrics = z.infer<typeof MetricsSchema>;

export const FollowUpStageSchema = z.strictObject({
  reply: z.string().describe("The model's whole reply when asked what to ask next."),
  questions: z.array(z.string()).describe("The suggestions offered."),
  rejected: z.array(z.strictObject({ text: z.string(), reason: z.string() })).describe("Lines left out, and why."),
  timings: TimingsSchema.nullable().default(null).describe("What suggesting them cost; null in older files."),
});
export type FollowUpStage = z.infer<typeof FollowUpStageSchema>;

export const RetrievalTimingsSchema = z.strictObject({
  windows_ms: z.number().nonnegative().describe("Month indexes and vectors read."),
  rank_ms: z.number().nonnegative().describe("Queries embedded and ranked; the first also loads the search encoder."),
  days_ms: z.number().nonnegative().describe("Day files read."),
  days_read: Count,
});
export type RetrievalTimings = z.infer<typeof RetrievalTimingsSchema>;

export const TurnTraceSchema = z.strictObject({
  outcome: z.enum(OUTCOMES),
  query: QueryStageSchema.nullable().describe("Null for a count, which ranks no text."),
  candidates: z.array(CandidateSchema),
  evidence: z.array(EvidenceSchema).describe("The sentences an older file's model read; empty now."),
  first_try: z.strictObject({ answer: z.string(), timings: TimingsSchema }).nullable().default(null)
    .describe("The first reply, when it showed nothing and the model was asked again; null otherwise."),
  sentences: z.array(SentenceSchema).describe("The answer's check, made after it is shown; empty until then."),
  left_out: Count.describe("Claims an older file's reader was not shown; 0 now."),
  stage_ms: z.partialRecord(z.enum(STAGES), Ms),
  helpers: z.strictObject({
    reranker: z.string().nullable(), verifier: z.string().nullable(),
    threads: z.int().positive().nullable().default(null)
      .describe("Processor threads they ran on; null when they did not run, or in an older file."),
  }).describe("The repositories of the helper models that ran; null when one did not."),
  metrics: MetricsSchema.nullable(),
  follow_ups: FollowUpStageSchema.nullable().default(null)
    .describe("The next questions suggested after the answer; null when none were asked for."),
  retrieval: RetrievalTimingsSchema.nullable().default(null)
    .describe("Where retrieval's time went; null when nothing was retrieved."),
  check_ms: Ms.default(null).describe("The verifier's check, inside the score stage."),
  queued_ms: Ms.default(null).describe("Waiting on the previous answer's check and suggestions before this turn."),
  helpers_ms: Ms.default(null).describe("Loading the reranker and verifier."),
  hidden_ms: Ms.default(null).describe(
    "How long the page was hidden from the question to the shown answer: another tab, minimised, or a locked "
    + "screen. A long stage time with a long hidden time is a machine that stopped, not slow work."),
});
export type TurnTrace = z.infer<typeof TurnTraceSchema>;
