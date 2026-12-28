/** Does a native story reply cover the requested edition and retain its identity? */
import { isDeepStrictEqual } from "node:util";
import { deriveUrlKey } from "@idhazh/common-contracts";
import {
  PreparedStoryDay,
} from "../../cluster-stories/src/declare-cluster-contracts";
import type {
  AssembleStoryDayRequest, RecipeIdentity,
} from "../../cluster-stories/src/declare-cluster-contracts";

export function verifyStoryDayReply(
  request: AssembleStoryDayRequest, identity: RecipeIdentity, value: unknown,
) {
  const result = PreparedStoryDay.parse(value);
  if (result.date !== request.date || !isDeepStrictEqual(result.recipe, identity)
    || result.projected_items.length !== request.items.length
    || result.projected_items.some((item, index) => item.item_id !== request.items[index]?.item_id)) {
    throw new Error("Story service reply does not cover the admitted edition in order");
  }
  const itemIds = new Set(request.items.map(item => item.item_id));
  const observations = result.top_stories_observations;
  if (new Set(result.leads.map(lead => lead.item_id)).size !== result.leads.length
    || result.leads.some(lead => !itemIds.has(lead.item_id))
    || (request.top_stories === null && (observations !== null || result.leads.length !== 0))
    || (request.top_stories !== null && (observations === null
      || observations.date !== request.date
      || !isDeepStrictEqual(result.leads, observations.leads.map(({ item_id, reason, reason_kind, reason_subject }) =>
        ({ item_id, reason, reason_kind, reason_subject })))))) {
    throw new Error("Story service returned invalid lead coverage");
  }
  const state = result.candidate_cluster_state;
  const freshIds = new Set(request.fresh_item_ids);
  const freshKeys = new Set(request.items.filter(item => freshIds.has(item.item_id))
    .map(item => deriveUrlKey(item.source_url)));
  if (state !== null && (state.accepted_base !== request.accepted_base
    || state.source_delivery !== request.source_delivery
    || state.recipe_sha256 !== identity.recipe_sha256
    || state.candidate.accepted_base !== request.accepted_base
    || state.candidate.source_delivery !== request.source_delivery
    || new Set(state.grouping_eligible_item_ids).size !== state.grouping_eligible_item_ids.length
    || state.grouping_eligible_item_ids.some(id => !itemIds.has(id))
    || state.candidate.admitted_fresh_keys.some(key => !freshKeys.has(key)))) {
    throw new Error("Story cluster state differs from the admitted base and run");
  }
  return {
    projectedStoryFields: Object.fromEntries(result.projected_items.map(({ item_id, ...fields }) => [item_id, fields])),
    leads: result.leads,
    candidateClusterState: state,
    topStoriesObservations: result.top_stories_observations,
    sameStoryFloorApplied: result.same_story_floor_applied,
    diagnostics: result.diagnostics,
  };
}
