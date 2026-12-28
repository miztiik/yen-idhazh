/** Identify what moves a pair's score, and the encoder, on the existing scorer slug. */
import { SlugSchema } from "@idhazh/common-contracts";
import type { RecipeIdentity } from "./declare-cluster-draw";

const recipeSuffix = /-recipe-[0-9a-f]{64}$/;
export const isRecipeScorer = (id: string) => recipeSuffix.test(id);

export function recipeScorer({ score_sha256, encoder }: RecipeIdentity) {
  const encoderSlug = encoder.model_id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${SlugSchema.parse(encoderSlug)}-recipe-${score_sha256}`;
}

export function sameScoreRecipe(current: string, saved: unknown): boolean {
  if (typeof saved !== "string") return !isRecipeScorer(current);
  return current === saved || (!isRecipeScorer(current) && !isRecipeScorer(saved));
}
