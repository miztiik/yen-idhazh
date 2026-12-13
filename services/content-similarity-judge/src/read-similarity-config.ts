/** Read the pinned model and Content Similarity's bounded chat request policy. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { SelectedModelSchema, SlugSchema } from "@idhazh/common-contracts";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { measureBytes, PreparedWorkRefused, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import type { SimilarityStartup } from "./declare-similarity-shard";

export const VerdictSchema = z.enum(["YES", "NO", "UNCLEAR"]);
const judgeFile = `config/judges/${SIMILARITY_JUDGE_ID}.json`;
const ClusterSettingsFileSchema = z.object({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
});
const ClusterRecipeDrawBudgetSchema = z.object({
  draw: z.object({ pair_budget: z.int().positive() }),
});
export const SimilarityJudgeSchema = z.object({
  version: z.iso.date(),
  lifecycle_status: z.enum(["active", "paused"]),
  runs_model: z.literal(true),
  models_file: SelectedModelSchema.shape.models_file,
  server_overrides: SelectedModelSchema.shape.server_overrides,
  draw: z.never().optional(),
  flush_every_pairs: z.int().positive(),
  judge_temperature: z.literal(0),
  request_timeout_minutes: z.number().positive().nullable().default(null),
  bounded_thinking: z.strictObject({
    max_reasoning_tokens: z.int().positive(),
  }),
}).transform(({ draw: _draw, ...rest }) => rest);
const SourceSummary = z.object({ summary: z.string() });
const CanariesSchema = z.object({
  version: z.iso.date(),
  pairs: z.array(z.object({
    id: SlugSchema, left: SourceSummary, right: SourceSummary, expected: VerdictSchema,
  })).min(3).max(12),
}).refine(config => new Set(config.pairs.map(pair => pair.id)).size === config.pairs.length
  && new Set(config.pairs.map(pair => pair.expected)).size === VerdictSchema.options.length);
export const SimilarityAppSchema = z.object({
  model_server: z.object({ base_url: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
      && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
  }) }),
  prompt_files: z.object({
    compare_articles: z.string().regex(/^prompts\/[a-z0-9][a-z0-9._-]*\.txt$/),
    verify_story_event: z.string().regex(/^prompts\/[a-z0-9][a-z0-9._-]*\.txt$/).default("prompts/verify-story-event.txt"),
  }),
  assemble: z.object({ same_story_window_hours: z.number().nonnegative() }),
});
export const decodeUtf8 = (bytes: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

export async function loadSimilarityConfig(root: string, startup: SimilarityStartup) {
  const json = async (path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(root, path)));
  const [judgeBase, clusterSettings, canaries, app, roster] = await Promise.all([
    json(judgeFile).then(value => SimilarityJudgeSchema.parse(value)),
    json("config/cluster-stories/settings.json").then(value => ClusterSettingsFileSchema.parse(value)),
    json("config/judges/content-similarity-canaries.json").then(value => CanariesSchema.parse(value)),
    json("config/idhazh.json").then(value => SimilarityAppSchema.parse(value)),
    json("config/llm_council.json").then(value => z.object({ shards: z.int().positive() }).parse(value)),
  ]);
  const recipeDraw = ClusterRecipeDrawBudgetSchema.parse(await json(clusterSettings.recipe_file)).draw;
  const judge = { ...judgeBase, draw: recipeDraw };
  const today = new Date().toISOString().slice(0, 10);
  if (judge.version > today || canaries.version > today || startup.identity.shards !== roster.shards
    || judge.lifecycle_status !== (startup.trial ? "paused" : "active")
    || judge.models_file !== startup.model.models_file
    || !isDeepStrictEqual(judge.server_overrides, startup.model.server_overrides)) {
    throw new PreparedWorkRefused("Similarity configuration differs from the admitted cell");
  }
  const preset = await readCouncilFile(root, `config/${judge.models_file}`);
  const model = GuardrailsModelFileSchema.parse(JSON.parse(decodeUtf8(preset))).summarizer;
  if (measureBytes(preset).sha256 !== startup.model.preset_sha256 || model.id !== startup.model.model_id
    || model.sha256 !== startup.model.weights_sha256 || model.declared_for !== model.sha256) {
    throw new PreparedWorkRefused("Similarity model preset differs from the admitted pin");
  }
  const [system, verifySystem] = await Promise.all([
    readSimilaritySystemPrompt(root, `config/${app.prompt_files.compare_articles}`),
    readSimilaritySystemPrompt(root, `config/${app.prompt_files.verify_story_event}`),
  ]);
  return {
    judge, model, canaries: canaries.pairs,
    system,
    verifySystem,
    origin: new URL(app.model_server.base_url).origin,
    windowHours: app.assemble.same_story_window_hours,
  };
}

export async function readSimilaritySystemPrompt(root: string, path: string): Promise<string> {
  const system = decodeUtf8(await readCouncilFile(root, path))
    .replace(/\r\n?/g, "\n").replace(/\$\$|\$/g, match => {
      if (match === "$$") return "$";
      throw new PreparedWorkRefused("Similarity system prompt references an unset substitution");
    });
  if (!system.trim()) throw new PreparedWorkRefused("Similarity system prompt is empty");
  return system;
}
export type LoadedSimilarityConfig = Awaited<ReturnType<typeof loadSimilarityConfig>>;
export type SimilarityConfig = Omit<LoadedSimilarityConfig, "verifySystem" | "judge"> & {
  judge: Omit<LoadedSimilarityConfig["judge"], "draw"> & { draw?: { pair_budget: number } };
  verifySystem?: string;
};
