/** Which models can the chat load, and which of them does Automatic try? */
import {
  DownloadMegabytesSchema, LicenceUrlSchema, OnnxDtypeSchema, OnnxModelIdSchema, OnnxRepoSchema, type BrowserOnnxModel,
} from "@idhazh/common-contracts/config-files/onnx-model";
import { z } from "zod";

export const CHAT_MODELS_VERSION = "2026-12-31";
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
}, {
  version: "2026-12-31",
  change: "Add each helper model's max_tokens: the reranker reads 256 tokens of a pair, the verifier 512.",
  why: "Ranking took a minute or more on a laptop, and no gold story was lost at 256.",
}] as const;

const HelperSchema = z.strictObject({
  repo: OnnxRepoSchema, dtype: OnnxDtypeSchema, download_mb: DownloadMegabytesSchema, licence_url: LicenceUrlSchema,
  max_tokens: z.int().positive().describe("The most tokens of one pair the model reads; the rest is cut."),
});
export type Helper = z.infer<typeof HelperSchema>;

export const ModelStrategySchema = z.strictObject({
  version: z.literal(CHAT_MODELS_VERSION),
  automatic: z.array(OnnxModelIdSchema).min(1).describe("Model files Automatic tries, in order, until one loads."),
  also_offered: z.array(OnnxModelIdSchema)
    .describe("Further model files a reader can choose; Automatic never loads them."),
  helpers: z.strictObject({
    reranker: HelperSchema.describe("Scores how well a story answers a question."),
    verifier: HelperSchema.describe("Says whether a story entails or contradicts a sentence, to score an answer."),
  }),
}).refine(strategy => new Set([...strategy.automatic, ...strategy.also_offered]).size
  === strategy.automatic.length + strategy.also_offered.length, "a model is named once");
export type ModelStrategy = z.infer<typeof ModelStrategySchema>;

/** One model file as the ladder holds it; its id is the file's name. */
export type LadderStep = Omit<BrowserOnnxModel, "version"> & { id: string; automatic: boolean; needs_shader_f16: boolean };
