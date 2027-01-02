/** What do the steps of one evaluation run write for each other to read? */
import { CASE_KINDS } from "@idhazh/curious-chat/chat-cases";
import {
  CandidateSchema, MetricsSchema, OUTCOMES, SentenceSchema, TimingsSchema, TurnTraceSchema,
} from "@idhazh/curious-chat/turn-trace";
import { z } from "zod";

export const EVAL_RECORDS_VERSION = "2026-12-30";
export const EVAL_RECORDS_CHANGELOG = [{
  version: "2026-12-28",
  change: "Record each answer's outcome, rewrite, candidates, turn measures and stage times, and the run's arm, "
    + "helper models and reranker floor; drop story_similarity.",
  why: "The report scores the five-stage pipeline and shows where its reranker floor falls.",
}, {
  version: "2026-12-28",
  change: "Drop memory_answer.",
  why: "The page no longer asks the model to answer from memory.",
}, {
  version: "2026-12-28",
  change: "Rename the run's nothing_found_logit to keep_logit; answer is graded as the reader sees it.",
  why: "Stories below the floor are left out rather than ending the turn, and no sentence is withheld.",
}, {
  version: "2026-12-29",
  change: "Record each answer's reasoning; a record written without it reads with null.",
  why: "A wrong answer is diagnosed from what the model reasoned as much as from what it wrote.",
}, {
  version: "2026-12-29",
  change: "Add the chat question kind.",
  why: "Small talk is answered without stories.",
}, {
  version: "2026-12-29",
  change: "Add the declined outcome.",
  why: "The chat says it does not know when no story scores as answering.",
}, {
  version: "2026-12-30",
  change: "Add token gaps to every timing, the relevancy question's timings, the passages and disputing stories "
    + "behind each verdict and the stopped outcome; older files read the fields as null or empty.",
  why: "A stall between tokens shows in the gaps, and a wrong verdict is traced to its passage.",
}] as const;

// Every version the changelog names stays readable.
const Version = z.literal(EVAL_RECORDS_CHANGELOG.map(entry => entry.version));
const Count = z.int().nonnegative();

export const DeviceClassSchema = z.enum(["desktop", "phone", "cpu"]);
export type DeviceClass = z.infer<typeof DeviceClassSchema>;

/** Where native ONNX Runtime runs a step: a GPU step on a GPU, a CPU step on the CPU. */
export const RuntimeSchema = z.enum(["webgpu", "cpu"]);

export const AnswerRecordSchema = z.strictObject({
  case_id: z.string(),
  kind: z.enum(CASE_KINDS),
  expect: z.enum(["answer", "not_in_digest"]),
  question_kind: z.enum(["question", "overview", "follow_up", "count", "chat"]),
  question: z.string(),
  earlier_questions: z.array(z.string()),
  outcome: z.enum(OUTCOMES).nullable().describe("Null when the turn failed."),
  rewrite: z.string().nullable(),
  candidates: z.array(CandidateSchema).describe("The stories retrieval handed the reranker."),
  story_ids: z.array(z.string()).describe("The stories the answer read, in citation order."),
  gold_item_ids: z.array(z.string()),
  reference: z.string().nullable(),
  must_not_state: z.array(z.string()),
  matched_ids: z.array(z.string()).describe("Stories a count matched; empty for every other question."),
  premise: z.string().describe("The story texts the model read, which the graders compare the answer with."),
  prompt: z.string().nullable(),
  answer: z.string().describe("The model's words; what the reader sees of them is derived when graded."),
  reasoning: z.string().nullable().default(null).describe("What the model reasoned before answering."),
  refused: z.boolean().describe("The model wrote only that the stories do not cover the question."),
  sentences: z.array(SentenceSchema),
  turn_metrics: MetricsSchema.nullable().describe("The measures the browser would take; null when no model wrote."),
  stage_ms: TurnTraceSchema.shape.stage_ms,
  timings: TimingsSchema.nullable(),
  error: z.string().nullable(),
});
export type AnswerRecord = z.infer<typeof AnswerRecordSchema>;

export const AnswerRunSchema = z.strictObject({
  version: Version,
  model: z.strictObject({
    step_id: z.string(), repo: z.string(), revision: z.string().nullable(), dtype: z.string(), runtime: RuntimeSchema,
  }),
  device_class: DeviceClassSchema,
  arm: z.string().describe("The pipeline variant of eval-arms.json this run answered with."),
  helpers: z.strictObject({ reranker: z.string(), verifier: z.string() }),
  stories_limit: z.int().positive(),
  settings: z.strictObject({ context_tokens: z.int(), answer_tokens: z.int(), keep_logit: z.number() }),
  machine: z.strictObject({
    cpu: z.string(), cores: z.int().positive(), memory_gib: z.int().positive(), bun: z.string(),
    transformers: z.string(), onnxruntime: z.string(),
  }),
  records: z.array(AnswerRecordSchema),
});
export type AnswerRun = z.infer<typeof AnswerRunSchema>;

export const FaithfulnessFileSchema = z.strictObject({
  version: Version,
  grades: z.array(z.strictObject({ case_id: z.string(), score: z.number().min(0).max(1) })),
});
export type FaithfulnessFile = z.infer<typeof FaithfulnessFileSchema>;

export const CLAIM_VERDICTS = ["supported", "contradicted", "not_found"] as const;

/** What the judge made of an answer's claims against the stories the model read. */
export const JudgedClaimsSchema = z.strictObject({
  claims: z.array(z.strictObject({ claim: z.string(), verdict: z.enum(CLAIM_VERDICTS) })),
  states_forbidden: z.boolean(),
});

/** What the judge made of an answer against its reference; the similarities are the encoder's. */
export const JudgedCorrectnessSchema = z.strictObject({
  tp: Count, fp: Count, fn: Count,
  noncommittal: z.boolean(),
  reference_similarity: z.number(),
  question_similarities: z.array(z.number()),
});

export const JudgementFileSchema = z.strictObject({
  version: Version,
  judge_model: z.string(),
  judgements: z.array(z.strictObject({
    case_id: z.string(),
    claims: JudgedClaimsSchema.nullable().describe("Null when the judge's reply could not be read."),
    correctness: JudgedCorrectnessSchema.nullable().describe("Null when the judge's reply could not be read."),
  })),
});
export type JudgementFile = z.infer<typeof JudgementFileSchema>;
export type Judgement = JudgementFile["judgements"][number];
