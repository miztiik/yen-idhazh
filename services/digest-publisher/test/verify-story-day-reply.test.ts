/** Does story reply validation reject missing, reordered, and foreign items? */
import { expect, test } from "bun:test";
import { deriveDigestItemId } from "@idhazh/common-contracts";
import { AssembleStoryDayRequest } from "../../cluster-stories/src/declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "../../cluster-stories/src/declare-cluster-paths";
import { TopStoriesPolicySchema } from "../../top-stories/src/declare-selection-contracts";
import { selectTopStories } from "../../top-stories/src/select-top-stories";
import { verifyStoryDayReply } from "../src/verify-story-day-reply";

test("accepts a complete projection and rejects replies that lose or misattribute items", () => {
  const first = deriveDigestItemId("a".repeat(64));
  const second = deriveDigestItemId("b".repeat(64));
  const day = "2026-12-18";
  const identity = {
    recipe_sha256: "c".repeat(64),
    score_sha256: "f".repeat(64),
    encoder: {
      model_id: "owner/encoder", revision: "d".repeat(40),
      runtime: "transformers-js-onnx-fp32" as const, dimensions: 768 as const,
      max_tokens: 2048, preset_sha256: "e".repeat(64),
    },
  };
  const item = (id: string) => ({
    item_id: id, section_id: "world", vertical: null,
    source_url: `https://example.test/${id}`, source_id: "example", source_name: "Example",
    title: "Headline", summary: "Story", published_at: `${day}T08:00:00Z`, time_source: "feed",
    band: "high", truncated: false, rank_score: 1, introduced_by_run: 1,
  });
  const request = AssembleStoryDayRequest.parse({
    version: ASSEMBLE_STORY_DAY_VERSION, date: day, now: `${day}T09:00:00Z`, prepared_cutoff: null,
    publish: true, accepted_base: "a".repeat(40), source_delivery: `${day}-17`,
    base_dir: "backend/var/story-base", published_window_days: 2,
    items: [item(first), item(second)], fresh_item_ids: [first, second], top_stories: null,
  });
  const projection = (item_id: string) => ({
    item_id, same_story_as: null, also_covered_by: null, also_ran_earlier: [], newsrooms_previous_day: null,
    story_newsrooms: null,
  });
  const reply = {
    version: ASSEMBLE_STORY_DAY_VERSION, date: day, recipe: identity, same_story_floor_applied: 0.9,
    projected_items: [projection(first), projection(second)],
    leads: [],
    candidate_cluster_state: null, top_stories_observations: null,
  };
  const result = verifyStoryDayReply(request, identity, reply);
  expect(Object.keys(result.projectedStoryFields)).toEqual([first, second]);
  expect(result.leads).toEqual(reply.leads);
  expect(() => verifyStoryDayReply(request, identity, {
    ...reply, projected_items: [projection(first)],
  })).toThrow("cover the admitted edition");
  expect(() => verifyStoryDayReply(request, identity, {
    ...reply, projected_items: [projection(second), projection(first)],
  })).toThrow("cover the admitted edition");
  expect(() => verifyStoryDayReply(request, identity, {
    ...reply,
    leads: [{
      item_id: deriveDigestItemId("f".repeat(64)), reason: "Foreign",
      reason_kind: "carried-by", reason_subject: null,
    }],
  })).toThrow("lead coverage");
  const selection = selectTopStories({
    date: day, now: `${day}T09:00:00Z`, story_clusters: [], desk_names: { world: "World" },
    watchlist: [{ id: "headline", display_name: "Headline watch", terms: ["Headline"] }],
    policy: TopStoriesPolicySchema.parse({ leading_min: 1 }),
    items: [{
      item_id: first, section_id: "world", title: "Headline", summary_has_readable_text: true,
      source_id: "example", source_name: "Example", published_at: `${day}T08:00:00Z`, time_source: "feed",
      band: "high", truncated: false, rank_score: 1, carried_by: null, same_story_as: null,
    }],
  });
  const selecting = AssembleStoryDayRequest.parse({
    ...request,
    top_stories: {
      generated_at: `${day}T09:00:00Z`, watchlist: [], desk_names: {}, policy: {},
      request_timeout_ms: 1_000, max_response_bytes: 65_536,
    },
  });
  const lead = {
    item_id: first, reason: "Headline watch is on our watchlist.",
    reason_kind: "watchlist", reason_subject: "Headline watch",
  } as const;
  const selected = { ...reply, leads: [lead], top_stories_observations: selection };
  expect(verifyStoryDayReply(selecting, identity, selected).leads).toEqual([lead]);
  expect(() => verifyStoryDayReply(selecting, identity, {
    ...selected, leads: [{ ...lead, reason_subject: "Another subject" }],
  })).toThrow("lead coverage");
  const cutoff = `${day}T09:00:00Z`;
  const candidate = {
    accepted_base: request.accepted_base, source_delivery: request.source_delivery, cutoff,
    admitted_fresh_keys: [], groups: [], active: { cutoff, clusters: [] }, lifecycle: [],
  };
  const state = {
    accepted_base: request.accepted_base, source_delivery: request.source_delivery,
    recipe_sha256: identity.recipe_sha256, max_lifecycle_entries: 1, observation_revision: 1,
    previous: null, candidate, grouping_eligible_item_ids: [], settled_lifecycle: [], rollup: null,
  };
  expect(verifyStoryDayReply(request, identity, { ...reply, candidate_cluster_state: state })
    .candidateClusterState?.accepted_base).toBe(request.accepted_base);
  expect(() => verifyStoryDayReply(request, identity, {
    ...reply, candidate_cluster_state: { ...state, accepted_base: "f".repeat(40) },
  })).toThrow("admitted base and run");
});
