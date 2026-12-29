/** Which payloads cross the track-topics API for the stages that grow the stored topic tree? */
import {
  Sha256Schema, StoryFactsSchema, TreeFeatureSchema, TreeIdSchema, TreeInstantSchema,
} from "@idhazh/common-contracts";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { z } from "zod";
import {
  BuildTopicMapRequestSchema, describePostRoute, describeSchema, PreviousTopicMapSchema, StorySchema,
  TRACK_TOPICS_VERSION,
} from "./declare-topic-contracts";

const meta = {
  version: TRACK_TOPICS_VERSION,
  readCompatibility: "current_only; the API and its callers change together",
  changelog: [
    { version: TRACK_TOPICS_VERSION, change: "Apply a proposed event merge only to a pair the judge confirmed." },
    { version: TRACK_TOPICS_VERSION, change: "Carry the digest runs' story facts into a link, and name those it took." },
    { version: TRACK_TOPICS_VERSION, change: "Declare the stages that merge and split events and topics." },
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
/** The workflow run's id, the same on every attempt, so a proposal counts a run once. */
const RunId = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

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
  /** What the digest runs read in the full articles of some of those stories. */
  facts: z.array(StoryFactsSchema).default([]),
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
  /** Stories of the tree whose facts the run took. */
  facts_taken: z.array(TreeIdSchema),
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

/** One published report that shows the judge a story cluster. */
const RevisionReportSchema = z.strictObject({ cluster_id: TreeIdSchema, story_id: z.string().min(1), day: z.iso.date() });

/**
 * One merge or split a run applied, or one merge it proposes and the judge has yet to confirm, kept for the score
 * stage's counts and judge questions.
 */
export const TreeRevisionSchema = z.strictObject({
  kind: z.enum(["merge", "split", "proposal"]),
  /** The event that kept its ID; for a proposal, the event founded first. */
  event_id: TreeIdSchema,
  /** The event merged into it, or the new event split from it; for a proposal, the event founded later. */
  other_event_id: TreeIdSchema,
  /** The story clusters that moved, or would. */
  cluster_ids: z.array(TreeIdSchema).min(1),
  /** A split that moved out story clusters a recent merge had moved in. */
  reverses_merge: z.boolean(),
  /** The moved part's founding report. */
  report: RevisionReportSchema,
  /** The kept event's founding report, then up to three of its newest; a proposal shows the founding report alone. */
  members: z.array(RevisionReportSchema).min(1).max(4),
});
export type TreeRevision = z.infer<typeof TreeRevisionSchema>;

export const ReviseEventTreeRequestSchema = z.strictObject({
  version,
  base_snapshot_id: BaseSnapshot,
  window: Window,
  run_id: RunId,
  /** Pairs of events the judge said tell one happening; a proposed merge applies only to such a pair. */
  confirmed_merges: z.array(z.tuple([TreeIdSchema, TreeIdSchema])).default([]),
}).meta(meta);
export type ReviseEventTreeRequest = z.infer<typeof ReviseEventTreeRequestSchema>;

export const ReviseEventTreeResponseSchema = z.strictObject({
  version,
  checked_events: Count,
  proposed_merges: Count,
  proposed_splits: Count,
  /** Events whose split waits because a leaving part holds more stories than the founder's. */
  held_splits: Count,
  revisions: z.array(TreeRevisionSchema),
  /** Merges enough runs agreed on that wait for the judge. */
  merge_questions: z.array(TreeRevisionSchema),
}).meta(meta);
export type ReviseEventTreeResponse = z.infer<typeof ReviseEventTreeResponseSchema>;

/** One judged odd-one-out question about a topic's events. */
export const IntruderResultSchema = z.strictObject({
  member_event_ids: z.array(TreeIdSchema).min(1).max(10),
  readings: z.int().positive(),
  found: Count,
});
export type IntruderResult = z.infer<typeof IntruderResultSchema>;

export const ReviseTopicTreeRequestSchema = z.strictObject({
  version,
  base_snapshot_id: BaseSnapshot,
  window: Window,
  run_id: RunId,
  /** As build-topic-map reads them: a run about to fit every topic again revises none first. */
  mode: BuildTopicMapRequestSchema.shape.mode,
  previous: PreviousTopicMapSchema.nullable(),
  recipe_changed: z.boolean(),
  intruder_results: z.array(IntruderResultSchema),
}).meta(meta);
export type ReviseTopicTreeRequest = z.infer<typeof ReviseTopicTreeRequestSchema>;

export const ReviseTopicTreeResponseSchema = z.strictObject({
  version,
  /** A full fit follows, so no topic was revised. */
  fit_due: z.boolean(),
  checked_topics: Count,
  proposed_merges: Count,
  proposed_splits: Count,
  merged_topics: Count,
  new_topics: Count,
  /** Topics that kept too few of their named events, so the saved map's words for them no longer apply. */
  renamed_topic_ids: z.array(TreeIdSchema),
}).meta(meta);
export type ReviseTopicTreeResponse = z.infer<typeof ReviseTopicTreeResponseSchema>;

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
export const REVISE_EVENT_TREE_PATH = `${route}/revise-event-tree` as const;
export const REVISE_TOPIC_TREE_PATH = `${route}/revise-topic-tree` as const;
export const PLACE_NEW_STORIES_PATH = `${route}/place-new-stories` as const;

export function describeTreeStageRoutes() {
  return {
    paths: {
      [LINK_STORY_EVENTS_PATH]: describePostRoute("LinkStoryEventsRequest", "LinkStoryEventsResponse"),
      [ASSIGN_EVENT_TOPICS_PATH]: describePostRoute("AssignEventTopicsRequest", "AssignEventTopicsResponse"),
      [REVISE_EVENT_TREE_PATH]: describePostRoute("ReviseEventTreeRequest", "ReviseEventTreeResponse"),
      [REVISE_TOPIC_TREE_PATH]: describePostRoute("ReviseTopicTreeRequest", "ReviseTopicTreeResponse"),
      [PLACE_NEW_STORIES_PATH]: describePostRoute("LinkStoryEventsRequest", "PlaceNewStoriesResponse"),
    },
    schemas: {
      LinkStoryEventsRequest: describeSchema(LinkStoryEventsRequestSchema),
      LinkStoryEventsResponse: describeSchema(LinkStoryEventsResponseSchema),
      AssignEventTopicsRequest: describeSchema(AssignEventTopicsRequestSchema),
      AssignEventTopicsResponse: describeSchema(AssignEventTopicsResponseSchema),
      ReviseEventTreeRequest: describeSchema(ReviseEventTreeRequestSchema),
      ReviseEventTreeResponse: describeSchema(ReviseEventTreeResponseSchema),
      ReviseTopicTreeRequest: describeSchema(ReviseTopicTreeRequestSchema),
      ReviseTopicTreeResponse: describeSchema(ReviseTopicTreeResponseSchema),
      PlaceNewStoriesResponse: describeSchema(PlaceNewStoriesResponseSchema),
    },
  };
}
