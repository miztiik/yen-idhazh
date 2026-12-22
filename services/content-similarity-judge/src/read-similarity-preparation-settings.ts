/** Read the named settings that control the similarity draw and its nightly review. */
import { DrawKnobs as StoryDrawKnobs, GRID_NOISE } from "@idhazh/common-contracts/story-draw/contract";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { decodeUtf8, readSimilaritySystemPrompt, SimilarityAppSchema } from "./read-similarity-config";
import { similarityBoundedReading, similarityReadingStamp } from "./derive-similarity-reading";
import { ReviewJudgeSchema, SimilarityJudgeSchema, boundedReasoningBudget } from "./declare-similarity-settings";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";

export const JUDGE_FILE = "judges/content-similarity-judge.json";
export const CANARY_FILE = "judges/content-similarity-canaries.json";
export { GRID_NOISE };
export {
  MAX_FIT_PAIRS, MAX_SCORE_BASELINE_DAYS, ProbabilityBins, maxEvidenceDays,
  type ReviewJudgeKnobs, type ReviewThresholdKnobs, type ReviewDiagnosticKnobs, type ThresholdKnobs,
} from "./declare-similarity-settings";
export const DrawKnobs = StoryDrawKnobs.strip();
export type DrawKnobs = z.infer<typeof DrawKnobs>;
const ClusterPointer = z.object({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
});
const ClusterRecipeDraw = z.object({ draw: DrawKnobs });

async function namedConfig(configRoot: string, path: string): Promise<unknown> {
  return JSON.parse(decodeUtf8(await readCouncilFile(configRoot, path)));
}
function checkVersions(...versions: string[]) {
  const today = new Date().toISOString().slice(0, 10);
  if (versions.some(version => version > today)) throw new Error("Similarity configuration revision is in the future");
}
async function readSelectedRecipeDraw(configRoot: string): Promise<DrawKnobs> {
  const pointer = ClusterPointer.parse(await namedConfig(configRoot, "cluster-stories/settings.json"));
  const recipeRel = pointer.recipe_file.slice("config/".length);
  return ClusterRecipeDraw.parse(await namedConfig(configRoot, recipeRel)).draw;
}
export async function readSimilarityReviewSettings(configRoot: string) {
  const [judgeFile, draw] = await Promise.all([
    namedConfig(configRoot, JUDGE_FILE).then(raw => SimilarityJudgeSchema.parse(raw)),
    readSelectedRecipeDraw(configRoot),
  ]);
  const judge = ReviewJudgeSchema.parse({ ...judgeFile, draw });
  checkVersions(judge.version);
  return {
    judge,
    async readCanaries() {
      const canaries = SimilarityCanariesSchema.parse(await namedConfig(configRoot, CANARY_FILE));
      checkVersions(canaries.version);
      return canaries;
    },
  };
}
export async function readSimilarityPreparationSettings(configRoot: string) {
  const [judgeRaw, draw, canariesRaw, appRaw] = await Promise.all([
    namedConfig(configRoot, JUDGE_FILE), readSelectedRecipeDraw(configRoot),
    namedConfig(configRoot, CANARY_FILE), namedConfig(configRoot, "idhazh.json"),
  ]);
  const judge = ReviewJudgeSchema.parse({ ...SimilarityJudgeSchema.parse(judgeRaw), draw });
  const canaries = SimilarityCanariesSchema.parse(canariesRaw);
  checkVersions(judge.version, canaries.version);
  return {
    judge, canaries,
    async readJudgeStamp() {
      const { compare_articles } = z.object({ prompt_files: SimilarityAppSchema.shape.prompt_files }).parse(appRaw).prompt_files;
      const [system, preset] = await Promise.all([
        readSimilaritySystemPrompt(configRoot, compare_articles, judge.explanation), namedConfig(configRoot, judge.models_file),
      ]);
      const model = GuardrailsModelFileSchema.parse(preset).summarizer;
      const budget = boundedReasoningBudget(judge.reasoning);
      const grammar = budget === null ? undefined
        : similarityBoundedReading(model, budget, judge.explanation).grammar;
      return similarityReadingStamp(system, model.id, judge.judge_temperature, grammar, judge.explanation);
    },
  };
}
