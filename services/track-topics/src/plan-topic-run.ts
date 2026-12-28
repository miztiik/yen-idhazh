/** Should this run fit the topics again, or keep the saved ones and only place new stories? */
import type { BuildTopicMapRequest, FitReason, PreviousTopicMap, Recipe } from "./declare-topic-contracts";

const DAY_MS = 86_400_000;

const sameRecipe = (saved: Recipe, current: Recipe) =>
  (Object.keys(current) as (keyof Recipe)[]).every(key => saved[key] === current[key]);

/** As the stored tree decides it: embedded anew or never fitted, it is fitted; its own last fit dates the saved map. */
export function planTreeFit(input: {
  lastFit: string | null;
  /** The link stage embedded the tree with a new recipe. */
  recipeChanged: boolean;
  previous: PreviousTopicMap | null;
  mode: BuildTopicMapRequest["mode"];
  recipe: Recipe;
  day: string;
  fitEveryDays: number;
}): FitReason | null {
  const { lastFit, recipeChanged, previous, ...rest } = input;
  if (recipeChanged) return "recipe_changed";
  if (lastFit === null) return "first_run";
  return planTopicRun({ ...rest, previous: previous && { ...previous, fitted_on: lastFit } });
}

/** Why to fit, or null to keep the saved topics. Days are UTC days. */
export function planTopicRun(input: {
  previous: PreviousTopicMap | null;
  mode: BuildTopicMapRequest["mode"];
  recipe: Recipe;
  day: string;
  fitEveryDays: number;
}): FitReason | null {
  const { previous, mode } = input;
  if (mode === "fit") return "requested";
  if (previous === null || previous.topics.length === 0) return "first_run";
  if (!sameRecipe(previous.recipe, input.recipe)) return "recipe_changed";
  if (mode === "update") return null;
  if (previous.refit_due) return "drift";
  const age = (Date.parse(`${input.day}T00:00:00Z`) - Date.parse(`${previous.fitted_on}T00:00:00Z`)) / DAY_MS;
  return age >= input.fitEveryDays ? "scheduled" : null;
}
