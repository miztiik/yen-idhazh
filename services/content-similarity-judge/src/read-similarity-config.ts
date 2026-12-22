/** Read the pinned model and Content Similarity's bounded chat request policy. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { measureBytes, PreparedWorkRefused, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import type { SimilarityStartup } from "./declare-similarity-shard";
import { SimilarityJudgeSchema, boundedReasoningBudget } from "./declare-similarity-settings";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";
import type { ExplanationKnobs } from "./declare-similarity-settings";
export { SimilarityJudgeSchema } from "./declare-similarity-settings";

export const VerdictSchema = z.enum(["YES", "NO", "UNCLEAR"]);
const judgeFile = `config/judges/${SIMILARITY_JUDGE_ID}.json`;
const ClusterSettingsFileSchema = z.object({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
});
const ClusterRecipeWindowAndDrawSchema = z.object({
  window_hours: z.number().nonnegative(),
  draw: z.object({ pair_budget: z.int().positive() }),
});
export const SimilarityAppSchema = z.object({
  model_server: z.object({ base_url: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
      && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
  }) }),
  prompt_files: z.object({
    compare_articles: z.string().regex(/^prompts\/[a-z0-9][a-z0-9._-]*\.txt$/),
  }),
});
export const decodeUtf8 = (bytes: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

export async function loadSimilarityConfig(root: string, startup: SimilarityStartup) {
  const json = async (path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(root, path)));
  const [judgeBase, clusterSettings, canaries, app, roster] = await Promise.all([
    json(judgeFile).then(value => SimilarityJudgeSchema.parse(value)),
    json("config/cluster-stories/settings.json").then(value => ClusterSettingsFileSchema.parse(value)),
    json("config/judges/content-similarity-canaries.json").then(value => SimilarityCanariesSchema.parse(value)),
    json("config/idhazh.json").then(value => SimilarityAppSchema.parse(value)),
    json("config/llm_council.json").then(value => z.object({ shards: z.int().positive() }).parse(value)),
  ]);
  const clusterRecipe = ClusterRecipeWindowAndDrawSchema.parse(await json(clusterSettings.recipe_file));
  const budget = boundedReasoningBudget(judgeBase.reasoning);
  if (budget === null) {
    throw new PreparedWorkRefused("Similarity shard requires bounded reasoning");
  }
  const judge = {
    ...judgeBase, reasoning: { mode: "on" as const, budget_tokens: budget }, draw: clusterRecipe.draw,
  };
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
  const system = await readSimilaritySystemPrompt(root, `config/${app.prompt_files.compare_articles}`, judge.explanation);
  return {
    judge, model, canaries: canaries.pairs,
    system,
    origin: new URL(app.model_server.base_url).origin,
    windowHours: clusterRecipe.window_hours,
  };
}

export async function readSimilaritySystemPrompt(root: string, path: string, explanation?: ExplanationKnobs): Promise<string> {
  const source = decodeUtf8(await readCouncilFile(root, path))
    .replace(/\r\n?/g, "\n").replace(/\$\$|\$/g, match => {
      if (match === "$$") return "$";
      throw new PreparedWorkRefused("Similarity system prompt references an unset substitution");
    });
  const sections = source.split("[verdict-only]\n");
  let system = source;
  if (sections.length === 2) {
    const instructions = sections[1]!.split("[explanation]\n");
    if (instructions.length !== 2 || !instructions.every(text => text.trim())) {
      throw new PreparedWorkRefused("Similarity prompt output sections differ");
    }
    system = sections[0]! + (explanation?.enabled
      ? instructions[1]!.replaceAll("{max_chars}", String(explanation.max_chars)) : instructions[0]!);
  } else if (sections.length !== 1 || explanation?.enabled) {
    throw new PreparedWorkRefused("Similarity prompt requires named output sections");
  }
  if (!system.trim()) throw new PreparedWorkRefused("Similarity system prompt is empty");
  return system;
}
export type LoadedSimilarityConfig = Awaited<ReturnType<typeof loadSimilarityConfig>>;
export type SimilarityConfig = Omit<LoadedSimilarityConfig, "judge"> & {
  judge: Omit<LoadedSimilarityConfig["judge"], "draw" | "thresholds" | "diagnostics"> & {
    draw?: { pair_budget: number };
  };
};
