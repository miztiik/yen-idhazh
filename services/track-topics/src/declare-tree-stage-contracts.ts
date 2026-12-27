/** Which payloads cross the track-topics API for the stages that grow the stored topic tree? */
import { Sha256Schema, TreeFeatureSchema, TreeIdSchema, TreeInstantSchema } from "@idhazh/common-contracts";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { z } from "zod";
import { describePostRoute, describeSchema, StorySchema, TRACK_TOPICS_VERSION } from "./declare-topic-contracts";

const meta = {
  version: TRACK_TOPICS_VERSION,
  readCompatibility: "current_only; the API and its callers change together",
  changelog: [
    { version: TRACK_TOPICS_VERSION, change: "Return each decision's join measures and the story cluster links a run made." },
    {
      version: TRACK_TOPICS_VERSION,
      change: "Declare place-new-stories, which links a run's new stories and places them into saved topics in one call.",
    },
    { version: TRACK_TOPICS_VERSION, change: "Count the events a link run brings back from dormancy or retires." },
    {
      version: TRACK_TOPICS_VERSION,
      change: "Declare the stages that link stories into the stored tree and place events into saved topics.",
    },
  ],
};

const version = z.literal(TRACK_TOPICS_VERSION);
const Count = z.int().nonnegative();
const Window = z.strictObject({ from: z.iso.date(), to: z.iso.date() });
/** The snapshot the run loaded, part of every ID it mints; null for an empty start. */
const BaseSnapshot = z.string().max(200).nullable();

/** Which story cluster holds each story URL key, and when the story-cluster service first accepted it. */
export const MembershipSchema = z.strictObject({
  keys: z.array(z.strictObject({ url_key: Sha256Schema, cluster_id: TreeIdSchema, accepted_at: TreeInstantSchema })),
  merged: z.array(z.strictObject({ cluster_id: TreeIdSchema, survivor_id: TreeIdSchema })),
});
export type MembershipPayload = z.infer<typeof MembershipSchema>;

export const LinkStoryEventsRequestSchema = z.strictObject({
  version,
  /** The loaded snapshot's directory, which the stores read and write. */
  directory: PrivatePathSchema,
  base_snapshot_id: BaseSnapshot,
  /** The recipe of the snapshot's stored vectors; null for an empty start. */
  stored_recipe: EncoderRecipeSchema.nullable(),
  window: Window,
  stories: z.array(StorySchema).min(1),
  membership: MembershipSchema,
}).meta(meta);
export type LinkStoryEventsRequest = z.infer<typeof LinkStoryEventsRequestSchema>;

/** A story cluster with one published story to show the judge. */
const ShownMemberSchema = z.strictObject({ cluster_id: TreeIdSchema, story_id: z.string().min(1), day: z.iso.date() });

/** What the linker weighed for one new story cluster, so the judge can be asked about the join it made or refused. */
export const TreeDecisionSchema = z.strictObject({
  cluster_id: TreeIdSchema,
  joined: z.boolean(),
  /** The event it joined, or the closest one refused; null when none was found. */
  candidate: z.strictObject({
    event_id: TreeIdSchema,
    founder_cluster_id: TreeIdSchema,
    /** How many clusters the event held before this one. */
    clusters: Count,
    similarity: z.number(),
    founder_similarity: z.number(),
    recent_passed: Count,
    recent_members: Count,
    shared_names: Count,
    last_report_at: TreeInstantSchema,
    rank: z.int().positive(),
    margin: z.number(),
    /** The join scorer's measures of the pair, and what the fixed rule decided; none in a list an earlier run made. */
    features: z.array(TreeFeatureSchema).default([]),
    /** The founding cluster, then its newest, each with one published story to show. */
    members: z.array(ShownMemberSchema).min(1).max(4),
  }).nullable(),
});
export type TreeDecision = z.infer<typeof TreeDecisionSchema>;

/** A follows or related edge the run linked for the first time. */
export const TreeRelationSchema = z.strictObject({
  kind: z.enum(["follows", "related"]),
  weight: z.number().min(0).max(1),
  /** The source's cluster, then the target's. */
  ends: z.array(ShownMemberSchema).length(2),
});
export type TreeRelation = z.infer<typeof TreeRelationSchema>;

export const LinkStoryEventsResponseSchema = z.strictObject({
  version,
  /** The recipe of every vector the run holds now. */
  recipe: EncoderRecipeSchema,
  recipe_changed: z.boolean(),
  unresolved_count: Count,
  joined_clusters: Count,
  new_events: Count,
  /** Dormant events a new story cluster brought back, and hot events that went dormant. */
  recovered_events: Count,
  retired_events: Count,
  changes: Count,
  /** One per new story cluster, in the order they were linked. */
  decisions: z.array(TreeDecisionSchema),
  relations: z.array(TreeRelationSchema),
}).meta(meta);
export type LinkStoryEventsResponse = z.infer<typeof LinkStoryEventsResponseSchema>;

export const AssignEventTopicsRequestSchema = z.strictObject({
  version,
  base_snapshot_id: BaseSnapshot,
  window: Window,
  /** Saved topic centres come from the old recipe, so no event is placed until the next fit. */
  recipe_changed: z.boolean(),
}).meta(meta);
export type AssignEventTopicsRequest = z.infer<typeof AssignEventTopicsRequestSchema>;

export const AssignEventTopicsResponseSchema = z.strictObject({
  version,
  placed: Count,
  /** Window events still without a topic. */
  unplaced: Count,
}).meta(meta);
export type AssignEventTopicsResponse = z.infer<typeof AssignEventTopicsResponseSchema>;

/** place-new-stories takes a link-story-events request and answers with both stages' results. */
export const PlaceNewStoriesResponseSchema = z.strictObject({
  ...LinkStoryEventsResponseSchema.shape,
  /** Window events newly in a saved topic, and those still in none. */
  placed: Count,
  unplaced: Count,
  /**
   * Of the new story clusters the tree still holds, those whose event is in no topic; null when there was no saved
   * topic to try.
   */
  topic_coverage: z.strictObject({ new_clusters: Count, uncovered: Count }).nullable(),
  /** Digest of the grouping settings used, for the run's metric rows. */
  setting_digest: Sha256Schema,
}).meta(meta);
export type PlaceNewStoriesResponse = z.infer<typeof PlaceNewStoriesResponseSchema>;

const route = `/api/${TRACK_TOPICS_VERSION}`;
export const LINK_STORY_EVENTS_PATH = `${route}/link-story-events` as const;
export const ASSIGN_EVENT_TOPICS_PATH = `${route}/assign-event-topics` as const;
export const PLACE_NEW_STORIES_PATH = `${route}/place-new-stories` as const;

export function describeTreeStageRoutes() {
  return {
    paths: {
      [LINK_STORY_EVENTS_PATH]: describePostRoute("LinkStoryEventsRequest", "LinkStoryEventsResponse"),
      [ASSIGN_EVENT_TOPICS_PATH]: describePostRoute("AssignEventTopicsRequest", "AssignEventTopicsResponse"),
      [PLACE_NEW_STORIES_PATH]: describePostRoute("LinkStoryEventsRequest", "PlaceNewStoriesResponse"),
    },
    schemas: {
      LinkStoryEventsRequest: describeSchema(LinkStoryEventsRequestSchema),
      LinkStoryEventsResponse: describeSchema(LinkStoryEventsResponseSchema),
      AssignEventTopicsRequest: describeSchema(AssignEventTopicsRequestSchema),
      AssignEventTopicsResponse: describeSchema(AssignEventTopicsResponseSchema),
      PlaceNewStoriesResponse: describeSchema(PlaceNewStoriesResponseSchema),
    },
  };
}
