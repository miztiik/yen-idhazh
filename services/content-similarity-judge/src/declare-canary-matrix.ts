/** What may the judge comparison read, freeze, capture and hand to its report? */
import { z } from "zod";
import { CommitShaSchema, HOST_HARDWARE_VERSION, HostHardwareRowSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { OnnxModelIdSchema, onnxModelFile, OnnxRepoSchema } from "@idhazh/common-contracts/config-files/onnx-model";
import { LlamaModelPresetSchema, LlamaModelsFileSchema, LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { SameEventVerdictSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";
import { ReasoningSettingSchema } from "@idhazh/common-contracts/reasoning-setting";
import { MAX_REASON_CHARS } from "@idhazh/common-contracts/similarity-judge/reasons";
import { CanaryReportSettingsSchema } from "./declare-canary-report";
import { SimilarityJudgeSchema } from "./declare-similarity-settings";
import { shaText } from "./similarity-digests";

export const MATRIX_FILE = "judges/content-similarity-canary-matrix.json";
/** The version cases, inputs and results are written with. */
export const MATRIX_VERSION = "2026-12-31" as const;
// Settings, cases, inputs and results stamped with these are still read.
const NEAR_LINE_VERSION = "2026-12-29";
const NAMED_VERSION = "2026-12-30";
/** The most characters of thinking or answer text one slot keeps. */
export const MATRIX_TEXT_CHARS = 65_536;
const Positive = z.int().positive();
const Count = z.int().nonnegative();
const Text = z.string().trim().min(1);
const Day = z.iso.date();
const Score = z.number().min(0).max(1);
const ReadVersion = z.enum([NEAR_LINE_VERSION, NAMED_VERSION, MATRIX_VERSION]);
const COMPARE = "Compare judges on YES or NO with a reason, one reading order per pair.";
const dated = (change: string, previous: string, readCompatibility: string) => ({
  version: MATRIX_VERSION,
  changelog: [{ version: MATRIX_VERSION, change }, { version: NAMED_VERSION, change: previous },
    { version: NEAR_LINE_VERSION, change: COMPARE }],
  readCompatibility,
});

export const MatrixVerdictSchema = z.enum(["YES", "NO"]);
export const ReadingOrderSchema = z.enum(["as_filed", "swapped"]);
export type ReadingOrder = z.infer<typeof ReadingOrderSchema>;
/** Every model reads a pair in the same order: the order is a property of the pair's key alone. */
export const readingOrderFor = (id: string): ReadingOrder =>
  Number.parseInt(shaText(`reading-order:${id}`).slice(0, 2), 16) % 2 === 0 ? "as_filed" : "swapped";
/** A near-line pair was sampled by score, a named pair asked for by key, a drawn pair judged by the night's run. */
export const Cohort = z.enum(["known", "near_line", "named", "drawn"]);

const Model = z.union([
  z.strictObject({ key: SlugSchema, name: Text, models_file: LlamaModelsFileSchema }),
  z.strictObject({ key: SlugSchema, name: Text, onnx_build: OnnxModelIdSchema }),
]);
export type MatrixModel = z.infer<typeof Model>;
/** The config-relative file that states what a judge loads. */
export const matrixModelFile = (model: MatrixModel) =>
  "models_file" in model ? model.models_file : onnxModelFile(model.onnx_build);
const On = ReasoningSettingSchema.and(z.object({ mode: z.literal("on"), budget_tokens: Positive }));

export const CanaryMatrixSettingsSchema = z.strictObject({
  version: z.enum([NEAR_LINE_VERSION, MATRIX_VERSION]),
  changelog: z.array(z.strictObject({ version: Day, change: Text })).min(1).max(5),
  models: z.array(Model).min(1).max(8),
  prompt_file: z.string().regex(/^prompts\/[a-z0-9][a-z0-9-]*\.txt$/u),
  reasoning: On,
  reason_max_chars: Positive.max(MAX_REASON_CHARS),
  probe_budget_tokens: Positive,
  capture_minutes: Positive.max(320),
  slices: Positive.max(16),
  near_line: z.strictObject({ min_score: Score, max_score: Score, pairs: Positive.max(1000) }),
  instruction_check: SlugSchema,
  proof_cases: z.array(SlugSchema).min(1).max(5),
  /** What the local report reads; an input frozen before it carries none. */
  report: CanaryReportSettingsSchema.optional(),
}).refine(settings => new Set(settings.models.map(model => model.key)).size === settings.models.length
  && new Set(settings.models.map(matrixModelFile)).size === settings.models.length
  && settings.probe_budget_tokens < settings.reasoning.budget_tokens
  && settings.near_line.min_score < settings.near_line.max_score, "Require distinct models, a smaller proof budget and a score range")
  .meta({
    version: MATRIX_VERSION,
    changelog: [
      { version: MATRIX_VERSION, change: "A judge may name an ONNX build in place of a llama preset." },
      { version: NEAR_LINE_VERSION, change: "Add the report's ruling queue, pick margin, reason groups and history length." },
      { version: NEAR_LINE_VERSION, change: COMPARE },
    ],
    readCompatibility: "2026-12-29 settings, as frozen inputs hold them, name llama presets only.",
  });

const NearLinePair = z.strictObject({
  pair_key: Sha256Schema, date: Day, left_url_key: Sha256Schema, right_url_key: Sha256Schema,
  cosine: z.number(), rescaled_score: z.number(),
  /** Set only for a drawn pair. */
  draw: z.strictObject({
    /** The night's candidate pairs of its score band that this judged pair stands for. */
    stands_for: z.number().min(1),
    /** What the nightly judge read, once in each order. */
    verdict: SameEventVerdictSchema.nullable(),
    verdict_swapped: SameEventVerdictSchema.nullable(),
  }).optional(),
});

/** The pairs picked from the replay or one night's draw: keys, dates and scores, never article text. */
export const MatrixCasesSchema = z.strictObject({
  version: ReadVersion,
  /** A named or drawn list's range is only what its pairs cover. */
  selection: z.enum(["near_line", "named", "drawn"]).default("near_line"),
  min_score: Score,
  max_score: Score,
  days: z.array(z.strictObject({ date: Day, trusted: z.boolean(), eligible: Count })).min(1),
  eligible: Count,
  pairs: z.array(NearLinePair).min(1).max(1000),
}).refine(cases => new Set(cases.pairs.map(pair => pair.pair_key)).size === cases.pairs.length
  && cases.pairs.length <= cases.eligible
  && cases.pairs.every(pair => pair.rescaled_score >= cases.min_score && pair.rescaled_score <= cases.max_score
    && (pair.draw !== undefined) === (cases.selection === "drawn")),
"Require distinct pairs inside the score range, with draw facts on drawn pairs only")
  .meta(dated("Name one night's drawn pairs, each with the pairs it stands for.",
    "Name pairs by key as well as by score range.", "2026-12-29 cases are a near-line sample."));

const Side = z.strictObject({ summary: Text, title: z.string().nullable(), published_at: z.string().nullable() });
export const MatrixCaseSchema = z.strictObject({
  id: SlugSchema,
  cohort: Cohort,
  expected: MatrixVerdictSchema.nullable(),
  basis: z.string().nullable(),
  reading_order: ReadingOrderSchema,
  left: Side,
  right: Side,
  pair: NearLinePair.nullable(),
}).refine(one => one.reading_order === readingOrderFor(one.id) && (one.cohort === "known"
  ? one.expected !== null && one.pair === null : one.expected === null && one.pair?.pair_key === one.id
    && (one.pair.draw !== undefined) === (one.cohort === "drawn")),
"Require the pair's own reading order and the fields of its cohort");

export const CanaryMatrixInputSchema = z.strictObject({
  version: ReadVersion,
  settings: CanaryMatrixSettingsSchema,
  git_sha: CommitShaSchema,
  canary_sha256: Sha256Schema,
  /** Null on a proof run, which asks only the named known-answer cases. */
  cases_sha256: Sha256Schema.nullable(),
  judge: SimilarityJudgeSchema,
  prompt: z.strictObject({ system: Text, reask: Text }),
  slices: Positive,
  cases: z.array(MatrixCaseSchema).min(1).max(1100),
}).refine(input => new Set(input.cases.map(one => one.id)).size === input.cases.length
  && (input.cases_sha256 === null
    || input.cases.some(one => one.id === input.settings.instruction_check && one.expected === "NO")),
"Require distinct cases and, on a full run, the planted-instruction case")
  .meta(dated("Ask one night's drawn pairs in their own cohort.", "Ask a named list of pairs in its own cohort.",
    "Earlier inputs read unchanged."));

/** llama-server's own token counts and milliseconds for one reading; tokens per second are their ratio. */
const ServerTimings = z.strictObject({
  prompt_n: Count.nullable(), prompt_ms: z.number().nonnegative().nullable(),
  predicted_n: Count.nullable(), predicted_ms: z.number().nonnegative().nullable(),
});
const Measured = {
  request_sha256: Sha256Schema,
  wall_ms: z.number().nonnegative(),
  finish: z.string().max(80).nullable(),
  prompt_tokens: Count.nullable(),
  completion_tokens: Count.nullable(),
  thought_tokens: Count.nullable(),
  /** Null without a reply, and in 2026-12-29 results. */
  timings: ServerTimings.nullable().default(null),
  /** The text streamed for this reading; on a failure, what arrived before it. */
  thinking: z.string().max(MATRIX_TEXT_CHARS),
  answer: z.string().max(MATRIX_TEXT_CHARS),
};
export const MatrixReadingSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("not_started") }),
  z.strictObject({
    state: z.literal("accepted"), ...Measured, verdict: MatrixVerdictSchema,
    /** The model's reason after cleaning; empty when it gave none. */
    reason: z.string(),
    /** Cleaning changed the reason; `other_characters` means some became "?". */
    reason_cleaned: z.boolean().default(false),
    reason_other_characters: z.boolean().default(false),
  }),
  z.strictObject({
    state: z.literal("invalid"), ...Measured,
    // Only 2026-12-29 results hold reason_characters: a reason no longer refuses a reading.
    refusal: z.enum(["finish", "answer_shape", "reason_characters"]),
  }),
  z.strictObject({ state: z.literal("timeout"), ...Measured }),
  z.strictObject({ state: z.literal("transport_error"), ...Measured, failure: z.string().max(80) }),
]);
export const MatrixSlotSchema = z.strictObject({
  model: SlugSchema,
  case_id: SlugSchema,
  cohort: Cohort,
  reading_order: ReadingOrderSchema,
  host: z.string().nullable(),
  reading: MatrixReadingSchema,
});

const Captured = {
  version: ReadVersion,
  input_sha256: Sha256Schema,
  git_sha: CommitShaSchema,
  run_id: z.string().regex(/^[1-9]\d*$/u),
  attempt: Positive,
  model: SlugSchema,
  slice: Count,
  slices: Positive,
  host: HostHardwareRowSchema,
  runner_image: z.string().nullable(),
  context_tokens: Positive,
  reasoning: On,
  reason_max_chars: Positive,
  max_tokens: Positive,
  proof: z.enum(["not_run", "template", "closing_marker", "forced_close", "study_request", "proved"]),
  slots: z.array(MatrixSlotSchema).min(1).max(1100),
};
const LlamaResult = z.strictObject({
  ...Captured,
  model_observation: ModelObservationSchema,
  runtime: LlamaRuntimeReleaseSchema,
  server: LlamaModelPresetSchema.shape.summarizer.shape.server,
});
const OnnxResult = z.strictObject({
  ...Captured,
  /** What serve-onnx's readiness reported for the build it loaded. */
  onnx: z.strictObject({
    build: OnnxModelIdSchema,
    repo: OnnxRepoSchema,
    revision: CommitShaSchema,
    files: z.array(z.strictObject({ path: Text, bytes: Positive, sha256: Sha256Schema })).min(1),
    runtime_versions: z.strictObject({ transformers_js: Text, onnxruntime_node: Text }),
    cpu_threads: Positive,
  }),
});

export const CanaryMatrixResultSchema = z.union([LlamaResult, OnnxResult])
  .refine(({ slots, model, host, proof, reason_max_chars, slice, slices }) => host.version === HOST_HARDWARE_VERSION
    && slice < slices
    && new Set(slots.map(slot => slot.case_id)).size === slots.length
    && slots.every(slot => slot.model === model && slot.host === host.cpu_model
      && (proof === "proved" || slot.reading.state === "not_started")
      && (slot.reading.state !== "accepted" || (slot.reading.reason.length <= reason_max_chars
        && /^[\x20-\x7e]*$/u.test(slot.reading.reason)))),
  "Require one slot per case on this host, a reasoning proof before reading, and bounded printable reasons")
  .meta(dated("A result may come from an ONNX build, with the files and libraries it loaded.",
    "Record server timings and reason cleaning; a reason no longer refuses a reading.",
    "2026-12-29 results read with no timings and no cleaning; earlier results are llama results."));

export type MatrixSettings = z.infer<typeof CanaryMatrixSettingsSchema>;
export type MatrixCases = z.infer<typeof MatrixCasesSchema>;
export type MatrixCase = z.infer<typeof MatrixCaseSchema>;
export type MatrixInput = z.infer<typeof CanaryMatrixInputSchema>;
export type MatrixResult = z.infer<typeof CanaryMatrixResultSchema>;
export type MatrixSlot = z.infer<typeof MatrixSlotSchema>;
export type MatrixReading = z.infer<typeof MatrixReadingSchema>;
export type NearLinePairKeys = z.infer<typeof NearLinePair>;
