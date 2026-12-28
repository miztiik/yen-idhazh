/** Whether the page may download a voice, which voices, and how it reads with them. */
import { z } from "zod";
import { SchemaVersionSchema } from "../primitives";

export const BROWSER_SPEECH_CONFIG_VERSION = "2026-12-28";

const HttpsDirectorySchema = z.url().refine(
  (value) => new URL(value).protocol === "https:" && value.endsWith("/"),
  "must use https and end with /",
);
// A script the browser runs, so only its exact https address may name it.
const HttpsModuleSchema = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && url.pathname.endsWith(".js") && !url.search && !url.hash;
}, "must be the https address of one .js file");
const HttpsOriginSchema = z.url().refine(
  (value) => new URL(value).protocol === "https:" && new URL(value).origin === value,
  "must be an https origin with no path",
);
const LocalRootSchema = z.string()
  .regex(/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/, "must be a site-relative path with no traversal");
const RateSchema = z.number().min(0.5).max(3);
// A share of the screen above the player, from its top.
const ShareSchema = z.number().min(0).max(1);
export const VoiceIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const VoiceSchema = z.strictObject({
  id: VoiceIdSchema,
  label: z.string().min(1).max(20),
  hint: z.string().min(1).max(40),
});

export const BrowserSpeechConfigSchema = z.strictObject({
  version: z.literal(BROWSER_SPEECH_CONFIG_VERSION),
  changelog: z.array(z.strictObject({
    version: SchemaVersionSchema,
    change: z.string().min(1),
  })).min(1),
  enabled: z.boolean(),
  license: z.string().min(1).max(40),
  voice_base_url: HttpsDirectorySchema,
  voice_cdn_origins: z.array(HttpsOriginSchema).max(12),
  espeak_module_url: HttpsModuleSchema,
  voices: z.array(VoiceSchema).min(1).max(8),
  default_voice: VoiceIdSchema,
  mix: z.strictObject({
    on_by_default: z.boolean(),
    min_stories: z.int().min(1).max(20),
    max_stories: z.int().min(1).max(20),
  }),
  // The offline worker clears every `idhazh-` cache on a new build, which would drop the voices.
  cache_name: z.string().regex(/^(?!idhazh-)[a-z0-9][a-z0-9-]{0,95}$/, "must be a cache name not starting with idhazh-"),
  digest_base_url: LocalRootSchema,
  sample_rate: z.int().min(8_000).max(96_000),
  max_phonemes: z.int().min(16).max(500),
  rates: z.array(RateSchema).min(2).max(12),
  default_rate: RateSchema,
  sentences_ahead: z.int().min(0).max(5),
  story_gap_ms: z.int().min(0).max(5_000),
  auto_advance: z.boolean(),
  highlight_words: z.boolean(),
  pause_weight: z.number().min(0).max(20),
  restart_after_seconds: z.number().min(0).max(10),
  follow_band: z.strictObject({ top: ShareSchema, bottom: ShareSchema, aim: ShareSchema }),
}).superRefine((config, context) => {
  const { top, bottom, aim } = config.follow_band;
  if (aim < top || aim > bottom) {
    context.addIssue({ code: "custom", path: ["follow_band", "aim"], message: "must lie between top and bottom" });
  }
  const ids = config.voices.map((voice) => voice.id);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["voices"], message: "must name each voice once" });
  }
  if (!ids.includes(config.default_voice)) {
    context.addIssue({ code: "custom", path: ["default_voice"], message: "must be one of voices" });
  }
  if (config.mix.min_stories > config.mix.max_stories) {
    context.addIssue({ code: "custom", path: ["mix", "max_stories"], message: "must not be below min_stories" });
  }
  if (!config.rates.every((rate, index) => index === 0 || rate > config.rates[index - 1]!)) {
    context.addIssue({ code: "custom", path: ["rates"], message: "must rise from slowest to fastest" });
  }
  if (!config.rates.includes(config.default_rate)) {
    context.addIssue({ code: "custom", path: ["default_rate"], message: "must be one of rates" });
  }
}).meta({
  version: BROWSER_SPEECH_CONFIG_VERSION,
  readCompatibility: "A missing file removes the listening control; all present fields use the current shape.",
  changelog: [
    { version: BROWSER_SPEECH_CONFIG_VERSION, change: "Name the eSpeak NG module that reads words the dictionaries lack." },
    { version: "2026-12-27T22:00", change: "Let the published page use the voices: download hosts for its security policy, and a cache the offline worker keeps." },
    { version: "2026-12-27T20:00", change: "Add the read-along scroll band and the say-again restart delay." },
    { version: "2026-12-27T19:00", change: "Four selectable voices on a self-hosted runtime, voice mixing and the reading player's knobs." },
    { version: "2026-12-27", change: "Declare the local browser speech runtime and cache." },
  ],
});

export type BrowserSpeechConfig = z.infer<typeof BrowserSpeechConfigSchema>;
