/** What may select a llama model, and what did one invocation observe? */
import { z } from "zod";
import { CommitShaSchema, Sha256Schema, SlugSchema } from "./primitives";

export const LLAMA_SERVING_CONTRACT_VERSION = "2026-12-22";

export const LlamaModelsFileSchema = z.string().regex(/^models\/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$/u);
const ModelRepo = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/u);
const FileSegment = "[A-Za-z0-9][A-Za-z0-9._-]*";
const ModelFile = z.string().regex(new RegExp(`^${FileSegment}(?:/${FileSegment})*$`, "u"));
const WeightsFile = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/u);
const NativeFlag = z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9-]*$/u);
const Source = z.strictObject({ repo: ModelRepo, file: ModelFile });
export const LlamaCompanionSourceSchema = Source.extend({ flag: NativeFlag.nullish() });

function pathsDoNotCollide(files: readonly { file: string }[]) {
  const paths = new Set(files.map(({ file }) => file.toLowerCase()));
  return paths.size === files.length && files.every(({ file }) => {
    const segments = file.toLowerCase().split("/");
    segments.pop();
    return segments.every((_, index) => !paths.has(segments.slice(0, index + 1).join("/")));
  });
}

const PresetEntry = Source.extend({
  file: WeightsFile,
  id: SlugSchema,
  arch: z.string().min(1),
  quantisation: z.string().regex(/^[A-Za-z0-9._-]+$/u),
  hf_base_repo: ModelRepo.optional(),
  status: z.enum(["active", "retired"]).default("active"),
  companion_files: z.array(LlamaCompanionSourceSchema).default([]),
  server: z.record(NativeFlag, z.union([z.string(), z.number(), z.boolean(), z.null()])),
  sampling: z.record(z.string(), z.unknown()),
  request_timeout_minutes: z.number().positive(),
  thinking_close: z.string().min(1).nullable().default(null),
  reasoning_delimiters: z.tuple([z.string().min(1), z.string().min(1)]).nullable().default(null),
  chat_template_kwargs: z.record(z.string(), z.unknown()).default({}).refine(
    values => !Object.hasOwn(values, "enable_thinking"), "The caller selects enable_thinking",
  ),
}).refine(entry => pathsDoNotCollide([entry, ...entry.companion_files]), {
  message: "Model asset paths must be distinct and cannot contain one another",
  path: ["companion_files"],
});

export const LlamaModelPresetSchema = z.strictObject({
  version: z.literal(LLAMA_SERVING_CONTRACT_VERSION),
  summarizer: PresetEntry,
}).meta({
  version: LLAMA_SERVING_CONTRACT_VERSION,
  readCompatibility: "Live serving presets select mutable sources. Historical recorded model references are separate.",
  changelog: [{ version: LLAMA_SERVING_CONTRACT_VERSION, change: "Declare source and settings without selecting immutable model bytes." }],
});

const LargeFileIdentity = z.strictObject({ kind: z.literal("sha256"), digest: Sha256Schema });
const BlobIdentity = z.strictObject({ kind: z.literal("git-blob"), digest: CommitShaSchema });
export const ObservedModelFileSchema = Source.extend({
  revision: CommitShaSchema,
  byte_count: z.int().positive(),
  content_id: z.discriminatedUnion("kind", [LargeFileIdentity, BlobIdentity]),
});
const ObservedWeights = ObservedModelFileSchema.extend({ file: WeightsFile, content_id: LargeFileIdentity });

export const ModelObservationSchema = z.strictObject({
  version: z.literal(LLAMA_SERVING_CONTRACT_VERSION),
  models_file: LlamaModelsFileSchema,
  preset_sha256: Sha256Schema,
  model_id: SlugSchema,
  files: z.tuple([ObservedWeights], ObservedModelFileSchema),
}).superRefine(({ files }, context) => {
  const revisions = new Map<string, string>();
  for (const [index, file] of files.entries()) {
    const revision = revisions.get(file.repo);
    if (revision !== undefined && revision !== file.revision) {
      context.addIssue({ code: "custom", path: ["files", index, "revision"], message: "One source repository moved during observation" });
    }
    revisions.set(file.repo, file.revision);
  }
  if (!pathsDoNotCollide(files)) {
    context.addIssue({ code: "custom", path: ["files"], message: "Observed model asset paths collide" });
  }
}).meta({
  version: LLAMA_SERVING_CONTRACT_VERSION,
  readCompatibility: "Read a complete observation from the same invocation; never infer or reuse one as model selection.",
  changelog: [{ version: LLAMA_SERVING_CONTRACT_VERSION, change: "Record the ordered file identities and the preset that selected them." }],
});

export const LlamaRuntimeReleaseSchema = z.strictObject({
  build: z.string().regex(/^b\d+$/u),
  asset: z.string(),
  sha256: Sha256Schema.nullable(),
}).refine(release => release.asset === `llama-${release.build}-bin-ubuntu-x64.tar.gz`);

export type LlamaModelPreset = z.infer<typeof LlamaModelPresetSchema>;
export type ModelObservation = z.infer<typeof ModelObservationSchema>;
export type LlamaRuntimeRelease = z.infer<typeof LlamaRuntimeReleaseSchema>;
