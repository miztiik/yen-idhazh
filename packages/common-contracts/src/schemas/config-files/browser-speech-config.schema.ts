/** Which browser speech model a local digest page may load and where it keeps it. */
import { z } from "zod";
import { SchemaVersionSchema } from "../primitives";

export const BROWSER_SPEECH_CONFIG_VERSION = "2026-12-27";

const HttpsUrlSchema = z.url().refine(
  (value) => new URL(value).protocol === "https:",
  "must use https",
);
const LocalRootSchema = z.string()
  .regex(/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/, "must be a site-relative path with no traversal");

export const BrowserSpeechConfigSchema = z.strictObject({
  version: z.literal(BROWSER_SPEECH_CONFIG_VERSION),
  changelog: z.array(z.strictObject({
    version: SchemaVersionSchema,
    change: z.string().min(1),
  })).min(1),
  enabled: z.boolean(),
  model_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  model_label: z.string().min(1).max(80),
  license: z.string().min(1).max(40),
  runtime_base_url: HttpsUrlSchema,
  runtime_module_url: HttpsUrlSchema,
  model_url: HttpsUrlSchema,
  cache_name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,95}$/),
  digest_base_url: LocalRootSchema,
  sample_rate: z.int().min(8_000).max(96_000),
  max_text_chars: z.int().min(1).max(10_000),
  speed: z.number().min(0.5).max(2),
  first_chunk_ms: z.int().min(1).max(1_000),
  chunk_ms: z.int().min(1).max(1_000),
  playback_lead_ms: z.int().min(0).max(2_000),
}).superRefine((config, context) => {
  const base = new URL(config.runtime_base_url);
  const module = new URL(config.runtime_module_url);
  if (!config.runtime_base_url.endsWith("/")) {
    context.addIssue({
      code: "custom",
      path: ["runtime_base_url"],
      message: "must end with /",
    });
  }
  if (module.origin !== base.origin || !module.href.startsWith(base.href)) {
    context.addIssue({
      code: "custom",
      path: ["runtime_module_url"],
      message: "must be served beneath runtime_base_url",
    });
  }
}).meta({
  version: BROWSER_SPEECH_CONFIG_VERSION,
  readCompatibility: "A missing file disables the local browser speech lab; all present fields use the current shape.",
  changelog: [{ version: BROWSER_SPEECH_CONFIG_VERSION, change: "Declare the local browser speech runtime and cache." }],
});

export type BrowserSpeechConfig = z.infer<typeof BrowserSpeechConfigSchema>;
