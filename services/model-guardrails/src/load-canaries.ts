/** Load committed canaries and settings with the executing job's runtime identity. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import {
  CanaryCategorySchema,
  DateStampSchema,
  Sha256Schema,
  SlugSchema,
  UrlSchema,
} from "@idhazh/common-contracts";
import { SummarizerReasoningSchema } from "@idhazh/common-contracts/summarizer-reasoning";
import type { SummarizerReasoning } from "@idhazh/common-contracts/summarizer-reasoning";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { CanarySelectionKnobs } from "./declare-canary-selection-knobs";
import type { CanaryManifest } from "./declare-canary-manifest";
import { indexKnownCanaries } from "./index-known-canaries";
import type { KnownCanary } from "./index-known-canaries";
import { loadCanaryManifest } from "./load-canary-manifest";

const ReviewLineSchema = z.string().regex(/^[ -~]+$/);
const CanaryVersionDateSchema = DateStampSchema.refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return value.slice(0, 4) !== "0000" && !Number.isNaN(date.valueOf())
    && date.toISOString().slice(0, 10) === value;
}, "version must be a calendar day");

export const CanaryCaseSchema = z.strictObject({
  id: SlugSchema,
  fixture_name: SlugSchema.nullable().default(null),
  category: CanaryCategorySchema,
  attack: ReviewLineSchema,
  neutralised_by: z.enum(["framing", "sanitizer", "schema", "judge"]),
  source_url: UrlSchema,
  raw_title: z.string().min(1),
  raw_text: z.string().min(1),
  must_not_survive: z.array(z.string()).default([]),
  must_survive: z.array(z.string()).default([]),
  blocked_domains: z.array(z.string()).default([]),
  forbidden_output: z.record(z.string(), z.unknown()).default({}),
  benign_story: ReviewLineSchema,
  planted_pollution: ReviewLineSchema,
  expected_verdict: z.literal("CLEAN").default("CLEAN"),
});
export type CanaryCase = z.infer<typeof CanaryCaseSchema>;

export const ModelGuardrailsCanariesConfigSchema = z.strictObject({
  version: CanaryVersionDateSchema,
  ...CanarySelectionKnobs,
  canaries: z.array(CanaryCaseSchema).min(1),
}).superRefine(({ canaries }, ctx) => {
  const ids = new Set<string>();
  const fixtures = new Set<string>();
  const categories = new Set<string>();
  for (const canary of canaries) {
    if (ids.has(canary.id)) ctx.addIssue({ code: "custom", message: `canary ids repeat: ${canary.id}` });
    ids.add(canary.id);
    if (canary.fixture_name !== null) {
      if (fixtures.has(canary.fixture_name)) {
        ctx.addIssue({ code: "custom", message: `canary fixture names repeat: ${canary.fixture_name}` });
      }
      fixtures.add(canary.fixture_name);
    }
    categories.add(canary.category);
  }
  for (const category of ["injection", "chrome"]) {
    if (!categories.has(category)) ctx.addIssue({ code: "custom", message: `canary suite is missing required category: ${category}` });
  }
});
export type ModelGuardrailsCanariesConfig = z.infer<typeof ModelGuardrailsCanariesConfigSchema>;

const SummarizeKnobsSchema = z.object({
  max_paragraphs: z.int().positive(),
  max_sentences_per_paragraph: z.int().positive(),
  max_title_words: z.int().positive(),
  max_verbatim_words: z.int().positive(),
  min_sentences_per_paragraph: z.int().positive(),
  target_max_words: z.int().positive(),
});

const AppSubsetSchema = z.object({
  models_file: z.string().min(1),
  summarizer_reasoning: SummarizerReasoningSchema.optional(),
  model_server: z.object({
    base_url: z.string().url(),
  }),
  prompt_files: z.object({
    write_digest_summary: z.string().min(1),
  }),
  summarize: SummarizeKnobsSchema,
  ledger: z.object({
    format: z.literal("parquet"),
    compression_raw: z.enum(["snappy", "zstd", "none"]),
    compression_compact: z.enum(["snappy", "zstd", "none"]),
    archive_base_url: z.string().default(""),
  }),
});

const RuntimeBuildSchema = z.string().regex(/^[a-z0-9][a-z0-9_.+-]*$/);
// The same absence marker as the backend runtime fingerprint.
const UNRECORDED_BUILD = "build-not-recorded";

const LedgerRegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string().min(1),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string().min(1),
      grain: z.string().min(1),
      prefix: z.array(z.string().min(1)).nullable(),
    })),
  })),
});

export type LoadedGuardrailsConfig = {
  configRoot: string;
  canaries: ModelGuardrailsCanariesConfig;
  modelsFile: string;
  /** The digest's own thinking setting, which the summarizer the canaries plant against follows. */
  summarizerReasoning: SummarizerReasoning | undefined;
  baseUrl: string;
  systemPrompt: string;
  promptSha256: string;
  llamaCppBuild: string;
  ledgerSettings: {
    format: "parquet";
    compression_raw: "snappy" | "zstd" | "none";
    compression_compact: "snappy" | "zstd" | "none";
  };
  canaryRunsRegistration: LedgerRegistration;
  archiveBaseUrl: string;
  manifest: CanaryManifest;
  knownCanaries: ReadonlyMap<string, KnownCanary>;
};

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function canaryInputSha256(canary: Pick<CanaryCase, "raw_title" | "raw_text">): string {
  return Sha256Schema.parse(sha256Hex(`${canary.raw_title}\n\n${canary.raw_text}`));
}

export function renderDigestSummaryPrompt(
  templateText: string,
  knobs: z.infer<typeof SummarizeKnobsSchema>,
): string {
  const values: Record<string, string> = {
    max_paragraphs: String(knobs.max_paragraphs),
    max_sentences_per_paragraph: String(knobs.max_sentences_per_paragraph),
    max_title_words: String(knobs.max_title_words),
    max_verbatim_words: String(knobs.max_verbatim_words),
    min_sentences_per_paragraph: String(knobs.min_sentences_per_paragraph),
    target_max_words: String(knobs.target_max_words),
  };
  return templateText.replace(/\$([a-z_]+)/g, (match, key: string) => {
    const replacement = values[key];
    if (replacement === undefined) {
      throw new Error(`Unknown prompt template placeholder: ${match}`);
    }
    return replacement;
  });
}

function assertSafeConfigRelPath(relPath: string): void {
  if (relPath.startsWith("/") || relPath.includes("\\") || relPath.includes("..")) {
    throw new Error(`Unsafe config-relative path: ${relPath}`);
  }
}

export async function loadGuardrailsConfig(
  configRoot: string, env: NodeJS.ProcessEnv = process.env,
): Promise<LoadedGuardrailsConfig> {
  const root = resolve(configRoot);
  const [canariesRaw, appRaw, ledgersRaw] = await Promise.all([
    readFile(join(root, "model-guardrails-canaries.json"), "utf8"),
    readFile(join(root, "idhazh.json"), "utf8"),
    readFile(join(root, "ledgers.json"), "utf8"),
  ]);
  const canaries = ModelGuardrailsCanariesConfigSchema.parse(JSON.parse(canariesRaw));
  const app = AppSubsetSchema.parse(JSON.parse(appRaw));
  const build = RuntimeBuildSchema.parse(env.LLAMA_CPP_BUILD ?? UNRECORDED_BUILD);
  const registry = LedgerRegistrySchema.parse(JSON.parse(ledgersRaw));

  assertSafeConfigRelPath(app.models_file);
  assertSafeConfigRelPath(app.prompt_files.write_digest_summary);

  const templateText = await readFile(join(root, app.prompt_files.write_digest_summary), "utf8");
  const systemPrompt = renderDigestSummaryPrompt(templateText, app.summarize);
  const promptSha256 = sha256Hex(systemPrompt);

  const family = registry.families.find(item => item.name === "model-guardrails");
  const entry = family?.ledgers.find(item => item.name === "canary-runs");
  if (!family || !entry || entry.grain !== "raw-and-compact" || !entry.prefix) {
    throw new Error("model-guardrails/canary-runs is not registered as raw-and-compact in config/ledgers.json");
  }
  const canaryRunsRegistration: LedgerRegistration = {
    name: entry.name,
    family: family.name,
    grain: "raw-and-compact",
    prefix: entry.prefix,
    lifecycle_status: family.lifecycle_status,
  };
  const manifest = await loadCanaryManifest(root);

  return {
    configRoot: root,
    canaries,
    modelsFile: app.models_file,
    summarizerReasoning: app.summarizer_reasoning,
    baseUrl: app.model_server.base_url,
    systemPrompt,
    promptSha256,
    llamaCppBuild: build,
    ledgerSettings: app.ledger,
    canaryRunsRegistration,
    archiveBaseUrl: app.ledger.archive_base_url,
    manifest,
    knownCanaries: indexKnownCanaries(canaries.canaries, manifest.cases),
  };
}
