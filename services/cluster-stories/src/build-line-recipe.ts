/** What whole recipe does each replay arm use at one fold line? */
import { Recipe } from "./declare-cluster-settings";
import type { LineReplayArm } from "./declare-line-replay";

/** The variant passes the same checks as the committed recipe, or this throws. */
export function buildLineRecipe(recipe: Recipe, arm: LineReplayArm, line: number): Recipe {
  const { policy } = recipe;
  if (arm === "rules") {
    return Recipe.parse({ ...recipe, policy: {
      ...policy, floor_min: line, veto_full_ceiling: Math.max(policy.veto_full_ceiling, line),
    } });
  }
  // Every pair in a card clears the line on plain similarity: no rescaling and no name, number, date or title check.
  return Recipe.parse({ ...recipe, group_identical_titles: false, policy: {
    ...policy,
    hubness_weight: 0, anchor_override_ceiling: 0, uncorroborated_merge_ceiling: 0, same_outlet_floor_delta: 0,
    use_title_vectors: false, veto_title_below: 0, min_all_title_pairs_cosine: 0, guard_title_pair_min: 0,
    veto_full_ceiling: 1, floor_min: line, match_member_median_min: line, guard_member_min: line,
    relax_member_min: line, min_all_pairs_cosine: line, relax_all_pairs_cosine: line,
  } });
}
