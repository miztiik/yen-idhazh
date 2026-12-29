/** Which models can the chat load, and which of them does Automatic try? */
import { z } from "zod";

export const CHAT_MODELS_VERSION = "2026-12-29";
export const CHAT_MODELS_CHANGELOG = [{
  version: "2026-12-27",
  change: "Declare one file per model build under config/curious-chat/models/, and a strategy naming the files "
    + "Automatic tries and the files a reader can also choose.",
  why: "A model is added, removed or reordered by editing JSON, not code.",
}, {
  version: "2026-12-27",
  change: "Add each model's chat_template_kwargs and max_output_tokens.",
  why: "A model that reasons before it answers needs its template switches and more room than the others.",
}, {
  version: "2026-12-27",
  change: "Add each model's repetition_penalty.",
  why: "A small model can write one sentence over and over until its limit.",
}, {
  version: "2026-12-27",
  change: "Add each model's note, shown in the picker, and system_suffix, added to the system message.",
  why: "A reader choosing a model needs its measured weakness, and SmolLM3's template closes the system turn "
    + "only when the system message carries its override switch.",
}, {
  version: "2026-12-28",
  change: "Add each model's may_refuse, and the strategy's helper models: the reranker, the verifier and the "
    + "verifier a phone takes.",
  why: "Small models write the refusal sentence and then answer anyway, so only a model that refuses well may; "
    + "and the helpers rank what the model reads and check what it writes.",
}, {
  version: "2026-12-28",
  change: "Drop may_refuse and the phone_verifier: one smaller verifier serves every device.",
  why: "Every model is told how to say what the stories do not cover, and the verifier now only scores an answer "
    + "after it is shown.",
}, {
  version: "2026-12-29",
  change: "Add each model's reasoning: the markers it writes around its reasoning and the tokens it gets for it. "
    + "Drop max_output_tokens: the settings' answer limit and the reasoning tokens decide.",
  why: "A model that reasons over what it read answers better, and each family marks its reasoning differently.",
}, {
  version: "2026-12-29",
  change: "Add each model's planning: whether it reads the question's intent and plans the searches itself.",
  why: "A capable model finds what the reader is after; a small one does better when code decides.",
}, {
  version: "2026-12-29",
  change: "Remove planning: every model plans its searches and reasons over what it reads; one that can reason "
    + "reads the longer instructions.",
  why: "Readers want reasoning over the news on every device, not a search that code decides.",
}] as const;

export const ModelIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const Repo = z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/).describe(
  "The model repository on the model host.");
const Dtype = z.enum(["fp32", "fp16", "q8", "int8", "uint8", "q4", "bnb4", "q4f16", "q2", "q2f16", "q1", "q1f16"]);
const Megabytes = z.int().positive().describe("Model files a first load downloads, in decimal megabytes.");
const LicenceUrl = z.url({ protocol: /^https$/ });

export const ChatModelSchema = z.strictObject({
  version: z.literal(CHAT_MODELS_VERSION),
  name: z.string().min(1).max(24).describe("The model's name as readers see it; builds of one model share it."),
  repo: Repo,
  device: z.enum(["webgpu", "wasm"]),
  dtype: Dtype.describe("The weight format, which names the files read; on a GPU, one ending in f16 needs shader-f16."),
  external_data: z.boolean().describe("Whether the weights sit in .onnx_data files beside each graph."),
  on_phones: z.boolean().describe("Whether a phone or tablet is offered this build."),
  gpu_block_bytes: z.int().nonnegative().default(0)
    .describe("The largest buffer the build binds at once; a GPU that binds less skips it. 0 skips no GPU."),
  download_mb: Megabytes,
  licence_url: LicenceUrl,
  chat_template_kwargs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({})
    .describe("Values the model's chat template reads."),
  reasoning: z.strictObject({
    open: z.string().min(1).describe("What the model writes before its reasoning."),
    close: z.string().min(1).describe("What the model writes after its reasoning."),
    tokens: z.int().positive().describe("Tokens added to an answer's limit, for reasoning before it."),
  }).optional().describe("Set for a model whose template switches reasoning with enable_thinking."),
  repetition_penalty: z.number().min(1).max(2).optional().describe(
    "Above 1, a token already in the prompt or the answer is less likely; without it, the model repo's default."),
  system_suffix: z.string().min(1).max(40).optional()
    .describe("Text added at the end of every system message, such as a chat template's own switch."),
  note: z.string().min(1).max(60).optional().describe("A measured weakness the model picker shows with the model."),
}).refine(model => model.device === "webgpu" || model.gpu_block_bytes === 0, "a CPU build cannot ask anything of a GPU");
export type ChatModel = z.infer<typeof ChatModelSchema>;

const HelperSchema = z.strictObject({ repo: Repo, dtype: Dtype, download_mb: Megabytes, licence_url: LicenceUrl });
export type Helper = z.infer<typeof HelperSchema>;

export const ModelStrategySchema = z.strictObject({
  version: z.literal(CHAT_MODELS_VERSION),
  automatic: z.array(ModelIdSchema).min(1).describe("Model files Automatic tries, in order, until one loads."),
  also_offered: z.array(ModelIdSchema).describe("Further model files a reader can choose; Automatic never loads them."),
  helpers: z.strictObject({
    reranker: HelperSchema.describe("Scores how well a story answers a question."),
    verifier: HelperSchema.describe("Says whether a story entails or contradicts a sentence, to score an answer."),
  }),
}).refine(strategy => new Set([...strategy.automatic, ...strategy.also_offered]).size
  === strategy.automatic.length + strategy.also_offered.length, "a model is named once");
export type ModelStrategy = z.infer<typeof ModelStrategySchema>;

/** One model file as the ladder holds it; its id is the file's name. */
export type LadderStep = Omit<ChatModel, "version"> & { id: string; automatic: boolean; needs_shader_f16: boolean };
