/** What do the steps of one evaluation run write for each other to read? */
import { CASE_KINDS } from "@idhazh/curious-chat/chat-cases";
import { z } from "zod";

export const EVAL_RECORDS_VERSION = "2026-12-28";

const Version = z.literal(EVAL_RECORDS_VERSION);
const Flag = z.enum(["uncited_sentence", "unsupported_sentence", "unsupported_number"]);
const Count = z.int().nonnegative();
const Measure = z.number().nonnegative().nullable();

export const DeviceClassSchema = z.enum(["desktop", "phone", "cpu"]);
export type DeviceClass = z.infer<typeof DeviceClassSchema>;

/** Where native ONNX Runtime runs a step: a GPU step on a GPU, a CPU step on the CPU. */
export const RuntimeSchema = z.enum(["webgpu", "cpu"]);

export const CheckedSentenceSchema = z.strictObject({
  text: z.string(),
  wrote: z.array(z.int()),
  cites: z.array(z.int().positive()),
  assigned: z.boolean().describe("The model cited no story, and the page chose the one in cites."),
  claim: z.boolean(),
  similarity: z.number().nullable(),
  flags: z.array(Flag),
});

export const AnswerRecordSchema = z.strictObject({
  case_id: z.string(),
  kind: z.enum(CASE_KINDS),
  expect: z.enum(["answer", "not_in_digest"]),
  question_kind: z.enum(["question", "overview", "follow_up", "count"]),
  question: z.string(),
  earlier_questions: z.array(z.string()),
  story_ids: z.array(z.string()).describe("The stories the answer read, in citation order."),
  gold_item_ids: z.array(z.string()),
  reference: z.string().nullable(),
  must_not_state: z.array(z.string()),
  matched_ids: z.array(z.string()).describe("Stories a count matched; empty for every other question."),
  premise: z.string().describe("The story texts the model read, which the graders compare the answer with."),
  prompt: z.string().nullable(),
  answer: z.string(),
  refused: z.boolean(),
  sentences: z.array(CheckedSentenceSchema),
  story_similarity: z.array(z.array(z.number().nullable()))
    .describe("For each sentence, its similarity to each story read; empty when it claims nothing."),
  timings: z.strictObject({
    first_word_ms: Measure, prefill_tokens: Count.nullable(), prefill_tps: Measure,
    decode_tokens: Count.nullable(), decode_tps: Measure,
  }).nullable(),
  memory_answer: z.string().nullable(),
  error: z.string().nullable(),
});
export type AnswerRecord = z.infer<typeof AnswerRecordSchema>;

export const AnswerRunSchema = z.strictObject({
  version: Version,
  model: z.strictObject({
    step_id: z.string(), repo: z.string(), revision: z.string().nullable(), dtype: z.string(), runtime: RuntimeSchema,
  }),
  device_class: DeviceClassSchema,
  stories_limit: z.int().positive(),
  settings: z.strictObject({
    support_floor: z.number(), citation_move_margin: z.number(), context_tokens: z.int(), answer_tokens: z.int(),
  }),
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
