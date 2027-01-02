/** What does a saved chat export hold? */
import { z } from "zod";
import type { QuestionKind } from "./classify-question";
import { SENTENCE_FLAGS, TimingsSchema, TurnTraceSchema } from "./declare-turn-trace";

export const CHAT_EXPORT_VERSION = "2026-12-31";
export const CHAT_EXPORT_CHANGELOG = [{
  version: "2026-12-26",
  change: "Declare the export: app build, model and device, load attempts, and each turn with its stories, "
    + "prompt, answer, flags, timings, feedback and error.",
  why: "A saved file is how a device that only the reader has can be compared and graded.",
}, {
  version: "2026-12-26",
  change: "Add each turn's total_ms; a file written without it reads with null.",
  why: "A reader waits for the whole answer, not only for its first word.",
}, {
  version: "2026-12-26",
  change: "Add each turn's model, the one that wrote its answer; a file written without it reads with null. "
    + "The top-level model is the one held when the file was saved.",
  why: "A reader can change models between questions.",
}, {
  version: "2026-12-28",
  change: "Add each turn's trace: the query and its rewrite, every candidate with its scores, the evidence, "
    + "each sentence's verdict, stage times, helper models and the RAGAS measures; add the contradicted_sentence "
    + "flag. A 2026-12-26 file reads with a null trace.",
  why: "A saved file holds everything needed to explain and grade an answer.",
}, {
  version: "2026-12-28",
  change: "Add the rewrite call's timings to the trace's query stage; a file written without it reads with null. "
    + "memory_answer is always null: the model is no longer asked from memory.",
  why: "A reader sees what each question cost, the rewrite included.",
}, {
  version: "2026-12-28",
  change: "The reader sees the whole answer: the trace's sentences and the turn's flags are a check made after it "
    + "is shown, evidence is empty and left_out is 0. Files written before keep theirs.",
  why: "The model answers in its own words from whole summaries, and no sentence is withheld.",
}, {
  version: "2026-12-29",
  change: "Add each turn's reasoning, what the model wrote before its answer; a file written without it reads "
    + "with null.",
  why: "A saved file shows how an answer was reached.",
}, {
  version: "2026-12-29",
  change: "Add the chat kind, small talk answered without stories, and the query call's reasoning; a file "
    + "written without it reads with null.",
  why: "A greeting is not a search, and a wrong reading of a question is diagnosed from the model's reasoning.",
}, {
  version: "2026-12-29",
  change: "Add the declined outcome: the chat says it does not know, as no story scores as answering, and no "
    + "model is asked.",
  why: "A saved file shows which answers code wrote.",
}, {
  version: "2026-12-29",
  change: "A sentence's wrote holds the numbers shown on it, which the page may move to the stories its words come "
    + "from; the turn's answer keeps the model's own.",
  why: "A saved file shows what the reader saw and what the model wrote.",
}, {
  version: "2026-12-29",
  change: "Add the query stage's intent, type and searches, and each candidate's search_rerank; a file written "
    + "without them reads with null or none.",
  why: "A saved file shows what the model thought the reader wanted and what it searched.",
}, {
  version: "2026-12-29",
  change: "Add the trace's follow_ups: the model's reply, the questions offered and those left out; a file written "
    + "without it reads with null.",
  why: "A saved file shows why a next question was or was not offered.",
}, {
  version: "2026-12-30",
  change: "Add app_commit and device.gpu; each trace's retrieval splits, check, queued and helper-load times and "
    + "thrown-away first_try; the relevancy and next-question calls' timings and every timing's token gaps; each "
    + "sentence's evidence passages and disputing stories; the stopped outcome; older files read the fields as null "
    + "or empty.",
  why: "A saved file names the code and GPU that wrote it, shows where the time went, and why each verdict fell.",
}, {
  version: "2026-12-31",
  change: "Add each trace's hidden_ms; older files read it as null.",
  why: "A turn that took hours while the screen was locked reads apart from one that was slow to compute.",
}, {
  version: "2026-12-31",
  change: "Add the processor threads of the answering model and of each trace's helper models; older files read "
    + "them as null.",
  why: "A saved file shows how many cores a slow step used.",
}] as const;

const Ms = z.number().nonnegative();
const Count = z.int().nonnegative();
const Day = z.iso.date();

export const ExportedModelSchema = z.strictObject({
  id: z.string().describe("The ladder step that loaded."),
  repo: z.string(),
  revision: z.string().regex(/^[0-9a-f]{40}$/).nullable()
    .describe("The model commit whose files were downloaded; null when the host did not name it."),
  dtype: z.string(),
  device: z.enum(["webgpu", "wasm"]),
  threads: z.int().positive().nullable().default(null)
    .describe("Processor threads its runtime started; null in an older file."),
});
export type ExportedModel = z.infer<typeof ExportedModelSchema>;

export const DeviceReportSchema = z.strictObject({
  user_agent: z.string(),
  mobile: z.boolean().describe("A phone or tablet, which is offered only the steps marked for phones."),
  webgpu: z.boolean(),
  shader_f16: z.boolean(),
  max_binding_bytes: Count.describe("The largest buffer the GPU binds at once; 0 without WebGPU."),
  gpu: z.strictObject({ vendor: z.string(), architecture: z.string() }).nullable().default(null)
    .describe("The GPU adapter as the browser names it, empty where it says nothing; null without WebGPU."),
});
export type DeviceReport = z.infer<typeof DeviceReportSchema>;

export const LoadAttemptSchema = z.strictObject({
  step_id: z.string(),
  outcome: z.enum(["ready", "skipped", "failed", "tab_died"]),
  reason: z.string().nullable().describe("Why the step was passed over or failed; null when it loaded."),
  ms: Ms.nullable().describe("Time to download, load and warm up; null when nothing ran."),
});
export type LoadAttempt = z.infer<typeof LoadAttemptSchema>;

export const ExportedTurnSchema = z.strictObject({
  question: z.string(),
  kind: z.enum(["question", "overview", "follow_up", "count", "chat"] satisfies QuestionKind[]),
  window: z.strictObject({ from: Day, to: Day }).nullable().describe("UTC days searched, both included."),
  stories: z.array(z.strictObject({ date: Day, item_id: z.string(), score: z.number(), cited: z.boolean() })),
  prompt: z.string(),
  answer: z.string(),
  reasoning: z.string().nullable().default(null)
    .describe("What the model reasoned before answering; null when it did not reason."),
  memory_answer: z.string().nullable().describe("A model-memory answer kept by older files; always null now."),
  flags: z.array(z.enum(SENTENCE_FLAGS)),
  timings: TimingsSchema.describe("What the answer's call cost; the rewrite's is in the trace."),
  total_ms: Ms.nullable().default(null).describe(
    "From the question to its shown answer, the wait for the previous answer's check and the helper models' load "
    + "included, the chat model's download and load apart; null without one."),
  feedback: z.strictObject({
    thumb: z.enum(["up", "down"]),
    reason: z.enum(["wrong", "not_in_stories", "missed_something", "too_slow"]).nullable(),
  }).nullable(),
  error: z.string().nullable(),
  model: ExportedModelSchema.nullable().default(null)
    .describe("The model that wrote this answer; null when code wrote it."),
  trace: TurnTraceSchema.nullable().default(null).describe("What each stage did; null until the turn finishes."),
});
export type ExportedTurn = z.infer<typeof ExportedTurnSchema>;

export const ChatExportSchema = z.strictObject({
  // Every version the changelog names stays readable.
  version: z.literal(CHAT_EXPORT_CHANGELOG.map(entry => entry.version)),
  app_build: z.string(),
  app_commit: z.string().regex(/^[0-9a-f]{40}$/).nullable().default(null)
    .describe("The commit the site was built from; null when unknown."),
  model: ExportedModelSchema.nullable().describe("The model held when the file was saved; null when none was."),
  device: DeviceReportSchema,
  load_attempts: z.array(LoadAttemptSchema),
  turns: z.array(ExportedTurnSchema),
});
export type ChatExport = z.infer<typeof ChatExportSchema>;
