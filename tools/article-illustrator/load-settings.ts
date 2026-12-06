/** Load only explicitly named local profiles, assets, and prompts for the comparison. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { dateSchema, IllustratorError, promptIdSchema, sha256 } from "./declare-batch";

export const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const settingsRoot = join(repoRoot, "config", "article-illustrator");
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const localFile = z.string().regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const positiveInteger = z.number().int().positive().safe();
const filePin = z.object({ file: localFile, sha256: digest }).strict();
const httpsUrl = z.string().url().refine(text => {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
});
const assetDownload = filePin.extend({ url: httpsUrl, bytes: positiveInteger });
const weights = assetDownload.extend({ revision }).refine(pin =>
  URL.canParse(pin.url) && new URL(pin.url).pathname.includes(`/resolve/${pin.revision}/`));
const baseUrl = z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/)
  .refine(url => Number(url.split(":").at(-1)) <= 65535);
const sampling = z.object({
  method: z.enum(["euler", "euler_a"]),
  steps: positiveInteger.max(1000),
  cfg: z.number().finite().positive(),
  scheduler: z.literal("discrete"),
}).strict();
const model = z.object({
  name: z.string().min(1),
  quantization: z.string().min(1),
  base_url: baseUrl,
  weights,
  sampling,
}).strict();
const dimension = positiveInteger.min(64).max(1024).multipleOf(64);

export const settingsSchema = z.object({
  version: z.literal("2026-12-06"),
  changelog: z.array(z.object({ version: dateSchema, change: z.string().min(1) }).strict()).min(1).max(5),
  batch: z.object({
    default_count: positiveInteger,
    max_count: positiveInteger.max(10),
    max_digest_bytes: positiveInteger,
    max_summary_words: positiveInteger,
    max_prompt_words: positiveInteger,
    max_prompt_bytes: positiveInteger,
  }).strict(),
  default_prompt: promptIdSchema,
  prompts: z.record(promptIdSchema, z.object({
    file: z.string().regex(/^prompts\/[a-z][a-z0-9-]*\.txt$/),
    treatment: z.enum(["illustration", "policy-satire"]),
  }).strict()),
  limits: z.object({
    width: dimension,
    height: dimension,
    max_png_bytes: positiveInteger.max(4 * 1024 * 1024),
    startup_ms: positiveInteger,
    image_ms: positiveInteger,
    shutdown_ms: positiveInteger,
    poll_ms: positiveInteger,
    reserve_bytes: positiveInteger,
  }).strict(),
  report: z.object({
    measure_rem: positiveInteger,
    panel_min_rem: positiveInteger,
    space_rem: z.number().finite().positive(),
  }).strict(),
  asset_download_seconds: positiveInteger,
  workflow: z.object({
    worker_timeout_minutes: positiveInteger.max(359),
    handoff_retention_days: positiveInteger,
    report_retention_days: positiveInteger,
  }).strict(),
  runtime: z.object({
    revision,
    binaries: z.record(z.enum(["win32-x64", "linux-x64"]), filePin.extend({ archive: assetDownload.optional() })),
  }).strict(),
  models: z.object({ A1: model.extend({ encoder: weights, decoder: weights }), A3: model }).strict(),
}).strict().refine(value => (
  value.changelog[0]?.version === value.version &&
  value.batch.default_count <= value.batch.max_count &&
  value.prompts[value.default_prompt]?.treatment === "illustration" &&
  value.models.A1.base_url !== value.models.A3.base_url &&
  value.limits.poll_ms < Math.min(value.limits.startup_ms, value.limits.image_ms) &&
  Object.keys(value.runtime.binaries).length > 0
), "Inconsistent pilot settings");

export type Settings = z.infer<typeof settingsSchema>;
export type ModelProfile = Settings["models"][keyof Settings["models"]];
export type PromptProfile = Readonly<{
  template: string;
  sha256: string;
  treatment: "illustration" | "policy-satire";
}>;
export type LoadedSettings = Settings & { readonly templates: ReadonlyMap<string, PromptProfile> };

export function parsePromptTemplate(
  text: string, treatment: PromptProfile["treatment"], maxBytes: number,
): PromptProfile {
  const template = text.trim();
  const allowed = treatment === "illustration" ? new Set(["title", "excerpt"]) : new Set(["scene"]);
  const slots = [...template.matchAll(/\{\{([a-z]+)\}\}/g)].map(match => match[1] ?? "");
  const prose = template.replace(/\{\{[a-z]+\}\}/g, "");
  if (!template || Buffer.byteLength(template) > maxBytes || /[{}<>]|\p{Cc}/u.test(prose) ||
      slots.length === 0 || new Set(slots).size !== slots.length || slots.some(slot => !allowed.has(slot))) {
    throw new IllustratorError("Prompt template must be one line of plain text using the allowed placeholders once each.");
  }
  return { template, treatment, sha256: sha256(text) };
}

export async function loadSettings(root = settingsRoot): Promise<LoadedSettings> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(root, "settings.json"), "utf8"));
  } catch (error) {
    throw new IllustratorError("Cannot read article-illustrator settings.json.", { cause: error });
  }
  const loaded = settingsSchema.safeParse(raw);
  if (!loaded.success) {
    throw new IllustratorError(`Invalid article-illustrator settings: ${loaded.error.issues.map(issue => issue.path.join(".") || "settings").join(", ")}.`);
  }
  const templates = new Map<string, PromptProfile>();
  for (const [id, profile] of Object.entries(loaded.data.prompts)) {
    try {
      const text = await readFile(join(root, profile.file), "utf8");
      templates.set(id, parsePromptTemplate(text, profile.treatment, loaded.data.batch.max_prompt_bytes));
    } catch (error) {
      throw new IllustratorError(`Cannot use prompt profile ${id}; check its file and placeholders.`, { cause: error });
    }
  }
  return { ...loaded.data, templates };
}
