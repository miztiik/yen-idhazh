/** What can a private model comparison capture and the report read back? */
import { z } from "zod";
import { CommitShaSchema, HOST_HARDWARE_VERSION, HostHardwareRowSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { LlamaModelPresetSchema, LlamaModelsFileSchema, LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { ReasoningSettingSchema } from "@idhazh/common-contracts/reasoning-setting";
import { SameEventVerdictSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";
import { MAX_CANARY_PAIRS } from "@idhazh/common-contracts/similarity-judge/canaries";
import { ExplanationSettings } from "./declare-similarity-settings";

export const MATRIX_FILE = "judges/content-similarity-canary-matrix.json";
const VERSION = "2026-12-28";
const Positive = z.int().positive();
const Count = z.int().nonnegative();
const Text = z.string().trim().min(1);
const Version = z.literal(VERSION);
const changelog = [{ version: VERSION, change: "Declare the bounded private model and prompt comparison." }];
const Model = z.strictObject({ key: SlugSchema, name: Text, models_file: LlamaModelsFileSchema });
const Control = z.strictObject({ id: SlugSchema, expected: SameEventVerdictSchema, title: Text, left: Text, right: Text });
const On = ReasoningSettingSchema.and(z.object({ mode: z.literal("on"), budget_tokens: Positive }));
const Explanation = ExplanationSettings.extend({ enabled: z.literal(true) });
export const CanaryMatrixSettingsSchema = z.strictObject({
  version: Version,
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: Text })).min(1).max(5),
  models: z.tuple([Model, Model, Model]),
  reference_model: SlugSchema,
  reasoning: On,
  explanation: Explanation,
  probe_budget_tokens: Positive,
  capture_minutes: Positive.max(240),
  prompt_shards: Positive.max(MAX_CANARY_PAIRS),
  instruction_check: SlugSchema,
  update_check: SlugSchema,
  prompt_edits: z.strictObject({ p1: Text, p2: Text }),
  numeric_controls: z.tuple([Control.extend({ expected: z.literal("YES") }), Control.extend({ expected: z.literal("NO") })]),
}).refine(settings => new Set(settings.models.map(model => model.key)).size === settings.models.length
  && new Set(settings.models.map(model => model.models_file)).size === settings.models.length
  && settings.models.some(model => model.key === settings.reference_model)
  && settings.probe_budget_tokens < settings.reasoning.budget_tokens, "Require distinct models, a named reference and a smaller proof budget")
  .meta({ version: VERSION, changelog, readCompatibility: "Current study settings only." });

const Cue = Control.extend({ basis: Text.nullable(), cohort: z.enum(["canary", "numeric"]) });
export const CanaryMatrixInputSchema = z.strictObject({
  version: Version,
  settings: CanaryMatrixSettingsSchema,
  git_sha: CommitShaSchema,
  canary_sha256: Sha256Schema,
  cases: z.array(Cue).min(1).max(MAX_CANARY_PAIRS + 2),
}).superRefine(({ settings, cases }, ctx) => {
  const canaries = cases.filter(one => one.cohort === "canary");
  if (new Set(cases.map(one => one.id)).size !== cases.length
    || !canaries.some(one => one.id === settings.instruction_check && one.expected === "NO")
    || !canaries.some(one => one.id === settings.update_check && one.expected === "YES")
    || !SameEventVerdictSchema.options.every(expected => canaries.some(one => one.expected === expected))) {
    ctx.addIssue({ code: "custom", path: ["cases"], message: "Need unique cases and the declared canary checks" });
  }
  const numeric = cases.filter(one => one.cohort === "numeric").map(({ cohort: _, basis: _basis, ...one }) => one);
  if (JSON.stringify(numeric) !== JSON.stringify(settings.numeric_controls)) {
    ctx.addIssue({ code: "custom", path: ["cases"], message: "Numeric cases differ from settings" });
  }
}).meta({ version: VERSION, changelog, readCompatibility: "Current study input only." });

export const MatrixArmSchema = z.enum(["p0", "p1", "p2", "p3"]);
export const MatrixPhaseSchema = z.enum(["baseline", "prompt", "combined"]);
export const MatrixOrder = z.enum(["ab", "ba"]);
const Proof = z.enum(["not_run", "template", "closing_marker", "forced_close", "study_request", "proved"]);
const Measured = {
  request_sha256: Sha256Schema,
  wall_ms: z.number().nonnegative(),
};
const Responded = {
  ...Measured,
  finish: z.string().max(80).nullable(),
  prompt_tokens: Count.nullable(),
  completion_tokens: Count.nullable(),
  thought_tokens: Count.nullable(),
  thought_present: z.boolean(),
};
const Refusal = z.enum(["finish", "answer_shape", "reason_characters"]);
export const MatrixSlotSchema = z.strictObject({
  case_id: SlugSchema, order: MatrixOrder,
  reading: z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("not_started") }),
    z.strictObject({ state: z.literal("accepted"), ...Responded, verdict: SameEventVerdictSchema, reason: z.string().min(1).nullable() }),
    z.strictObject({ state: z.literal("invalid"), ...Responded, refusal: Refusal }),
    z.strictObject({ state: z.literal("timeout"), ...Measured }),
    z.strictObject({ state: z.literal("transport_error"), ...Measured }),
  ]),
}).refine(({ reading }) => reading.state !== "accepted"
  || (reading.verdict === "YES" ? reading.reason === null : reading.reason !== null), "Only NO and UNCLEAR carry reasons");

export const CanaryMatrixResultSchema = z.strictObject({
  version: Version,
  input_sha256: Sha256Schema,
  git_sha: CommitShaSchema,
  run_id: z.string().regex(/^[1-9]\d*$/u),
  attempt: Positive,
  phase: MatrixPhaseSchema,
  model: SlugSchema,
  arm: MatrixArmSchema,
  shard: Count,
  model_observation: ModelObservationSchema,
  runtime: LlamaRuntimeReleaseSchema,
  host: HostHardwareRowSchema,
  runner_image: z.string().nullable(),
  server: LlamaModelPresetSchema.shape.summarizer.shape.server,
  context_tokens: Positive,
  reasoning: On,
  explanation: Explanation,
  max_tokens: Positive,
  prompt_sha256: Sha256Schema,
  grammar_sha256: Sha256Schema,
  config_sha256: Sha256Schema,
  proof: Proof,
  slots: z.array(MatrixSlotSchema).min(2).max(2 * (MAX_CANARY_PAIRS + 2)),
}).refine(({ slots, explanation, proof, host }) => host.version === HOST_HARDWARE_VERSION
  && new Set(slots.map(slot => `${slot.case_id}:${slot.order}`)).size === slots.length
  && slots.every(slot => (proof === "proved" || slot.reading.state === "not_started")
    && (slot.reading.state !== "accepted" || slot.reading.reason === null
      || (slot.reading.reason.length <= explanation.max_chars && /^[\x20-\x7e]+$/u.test(slot.reading.reason)
        && slot.reading.reason.trim().length > 0))),
"Require unique slots, a reasoning proof before reading, and bounded visible reasons")
  .meta({ version: VERSION, changelog, readCompatibility: "Current study results only; require the frozen input." });

export const MatrixReviewSchema = z.strictObject({
  version: Version,
  input_sha256: Sha256Schema,
  result_sha256: z.array(Sha256Schema).min(1),
  headline: Text,
  finding: Text,
  notes: z.record(SlugSchema, Text),
}).meta({ version: VERSION, changelog, readCompatibility: "Review applies only to the exact input and results named." });

export type MatrixInput = z.infer<typeof CanaryMatrixInputSchema>;
export type MatrixResult = z.infer<typeof CanaryMatrixResultSchema>;
export type MatrixSlot = z.infer<typeof MatrixSlotSchema>;
export type MatrixArm = z.infer<typeof MatrixArmSchema>;
export type MatrixPhase = z.infer<typeof MatrixPhaseSchema>;
export type MatrixReview = z.infer<typeof MatrixReviewSchema>;
