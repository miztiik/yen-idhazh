/** What may one ONNX model build under config/models/onnx/ say? */
import { z } from "zod";

export const ONNX_MODEL_VERSION = "2026-12-30";
const ONNX_MODEL_DIRECTORY = "models/onnx";
/** A model build's path under config/; its id is the file's name. */
export const onnxModelFile = (id: string) => `${ONNX_MODEL_DIRECTORY}/${id}.json`;

export const OnnxModelIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const OnnxRepoSchema = z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/).describe(
  "The model repository on the model host.");
export const OnnxDtypeSchema = z.enum(
  ["fp32", "fp16", "q8", "int8", "uint8", "q4", "bnb4", "q4f16", "q2", "q2f16", "q1", "q1f16"]);
export const DownloadMegabytesSchema = z.int().positive().describe(
  "Model files a first load downloads, in decimal megabytes.");
export const LicenceUrlSchema = z.url({ protocol: /^https$/ });

const Build = {
  version: z.literal(ONNX_MODEL_VERSION),
  name: z.string().min(1).max(24).describe("The model's name as readers see it; builds of one model share it."),
  repo: OnnxRepoSchema,
  dtype: OnnxDtypeSchema.describe(
    "The weight format, which names the files read; on a GPU, one ending in f16 needs shader-f16."),
  external_data: z.boolean().describe("Whether the weights sit in .onnx_data files beside each graph."),
  download_mb: DownloadMegabytesSchema,
  licence_url: LicenceUrlSchema,
  chat_template_kwargs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({})
    .describe("Values the model's chat template reads."),
  reasoning: z.strictObject({
    open: z.string().min(1).describe("What the model writes before its reasoning."),
    close: z.string().min(1).describe("What the model writes after its reasoning."),
    tokens: z.int().positive().describe("Tokens for reasoning, added to a chat answer's limit."),
  }).optional().describe("Set for a model whose template switches reasoning with enable_thinking."),
  repetition_penalty: z.number().min(1).max(2).optional().describe(
    "Above 1, a token already in the prompt or the answer is less likely; without it, the model repo's default."),
  system_suffix: z.string().min(1).max(40).optional()
    .describe("Text added at the end of every system message, such as a chat template's own switch."),
  note: z.string().min(1).max(60).optional().describe("A measured weakness the model picker shows with the model."),
};

export const BrowserOnnxModelSchema = z.strictObject({
  ...Build,
  device: z.enum(["webgpu", "wasm"]),
  on_phones: z.boolean().describe("Whether a phone or tablet is offered this build."),
  gpu_block_bytes: z.int().nonnegative().default(0)
    .describe("The largest buffer the build binds at once; a GPU that binds less skips it. 0 skips no GPU."),
}).refine(model => model.device === "webgpu" || model.gpu_block_bytes === 0, "a CPU build cannot ask anything of a GPU");
export type BrowserOnnxModel = z.infer<typeof BrowserOnnxModelSchema>;

export const ServerOnnxModelSchema = z.strictObject({
  ...Build,
  device: z.literal("cpu").describe("Native ONNX Runtime on a server's processor."),
  context_tokens: z.int().positive().describe("Prompt and reply together."),
  cpu_threads: z.int().positive(),
  reply_start: z.string().min(1).optional().describe(
    "Where a reply begins in the prompt, for an export that ships no reply template."),
});
export type ServerOnnxModel = z.infer<typeof ServerOnnxModelSchema>;

export const OnnxModelSchema = z.discriminatedUnion("device", [BrowserOnnxModelSchema, ServerOnnxModelSchema]).meta({
  version: ONNX_MODEL_VERSION,
  readCompatibility: "current_only; committed model files change with the schema",
  changelog: [{
    version: ONNX_MODEL_VERSION,
    change: "Add server builds: device cpu with context_tokens, cpu_threads and reply_start.",
    why: "A server runs ONNX builds on native ONNX Runtime, which needs its context, threads and reply template.",
  }, {
    version: "2026-12-29",
    change: "Declare the ONNX model build file, moved from the chat's model files to config/models/onnx/.",
    why: "ONNX models are not the chat's alone; other services load the same builds.",
  }],
});
export type OnnxModel = z.infer<typeof OnnxModelSchema>;
