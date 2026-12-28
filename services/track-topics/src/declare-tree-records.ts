/** What do the topic tree's graph node props and vector rows hold? */
import { MonthStampSchema, Sha256Schema, TreeIdSchema, TreeInstantSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { LabelReasonSchema } from "./declare-topic-contracts";
import { KeptStoryFactsSchema } from "./keep-story-facts";

export const TREE_RECORD_VERSION = "2026-12-27" as const;

const meta = (change: string) => ({
  version: TREE_RECORD_VERSION,
  readCompatibility: "current_only; a later shape change ships a reader for this one in the same commit",
  changelog: [{ version: TREE_RECORD_VERSION, change }],
});

const Name = z.string().min(1).max(200);
/** Each name as the ways it is written, the full phrase first. */
const Names = z.array(z.array(Name).min(1).max(20)).max(40);
const Vector = z.array(z.number().finite()).min(1);

export const StoryPropsSchema = z.strictObject({
  /** The published UTC day, so its text can be read again by name. */
  day: z.iso.date(),
  /** SHA-256 of the source URL, the key story clusters know it by. */
  url_key: Sha256Schema,
  /** SHA-256 of the embedded headline and summary. */
  text_sha: Sha256Schema,
  /** False when another story of its event already counted this text. */
  contributes: z.boolean(),
  names: Names,
}).meta(meta("Declare the props of a story node."));

export const ClusterPropsSchema = z.strictObject({
  /** Distinct texts among its stories. */
  contributions: z.int().nonnegative(),
}).meta(meta("Declare the props of a story cluster node."));

export const RecentContributionSchema = z.strictObject({
  story_id: TreeIdSchema, at: TreeInstantSchema, names: Names,
});
export type RecentContribution = z.infer<typeof RecentContributionSchema>;

/** A longer list is cut, or a link between two large clusters could not be read back. */
export const MAX_SHARED_NAMES = 40;

export const RelationEvidenceSchema = z.strictObject({
  similarity: z.number().finite(),
  event_similarity: z.number().finite(),
  shared_names: z.array(Name).max(MAX_SHARED_NAMES),
  gap_hours: z.number().finite().nonnegative(),
  basis: z.enum(["reference", "none"]),
  linked_by: TreeIdSchema,
}).meta(meta("Declare the evidence of a follows or related edge."));

export const EventPropsSchema = z.strictObject({
  founder_story_id: TreeIdSchema,
  founder_cluster_id: TreeIdSchema,
  /** The founding story's published day, kept once an event comes back without the story itself. */
  founder_day: z.iso.date().optional(),
  /** The newest contributions, oldest first, in the order of the events table's `recent` vectors. */
  recent: z.array(RecentContributionSchema).max(20),
  /** The most frequent names among its contributions, for its signature. */
  names: z.array(z.tuple([Name, z.int().positive()])).max(100),
  /** The stories its name was given for; it keeps the name while enough of them stay. */
  named_after: z.array(TreeIdSchema).max(10_000),
  /** True once a digest headline named it; until then its name is a story cluster's headline. */
  digest_named: z.boolean(),
  /** True once a topic fit or a nightly pass has clustered it. */
  weighed: z.boolean(),
  /** A second topic the event also clearly belongs to; absent when it has none. */
  also_in: TreeIdSchema.optional(),
}).meta({
  ...meta("Declare the props of an event node."),
  version: "2026-12-28",
  readCompatibility: "A 2026-12-27 node holds no also_in and reads as an event with one topic.",
  changelog: [
    { version: "2026-12-28", change: "Keep an event's second topic, when it clearly fits one." },
    { version: TREE_RECORD_VERSION, change: "Keep the founding story's day for an event that comes back from dormancy." },
    { version: TREE_RECORD_VERSION, change: "Declare the props of an event node." },
  ],
});

export const TopicPropsSchema = z.strictObject({
  centroid: Vector,
  assign_threshold: z.number().min(-1).max(1),
  first_seen: z.iso.date(),
  keywords: z.array(z.strictObject({ term: z.string().max(200), score: z.number().finite() })).max(100),
  summary: z.string().max(2000).nullable(),
  label_reason: LabelReasonSchema.nullable(),
  /** The events its name was given for. */
  named_after: z.array(TreeIdSchema).max(10_000),
  runs_seen: z.int().nonnegative(),
  /** The UTC day of the full fit that made or last kept it; a nightly pass inherits the last one. */
  fitted_on: z.iso.date(),
}).meta({
  ...meta("Declare the props of a topic node."),
  changelog: [
    { version: TREE_RECORD_VERSION, change: "Allow the unsupported_word and duplicate_name label reasons." },
    { version: TREE_RECORD_VERSION, change: "Declare the props of a topic node." },
  ],
});

export const StoryRowSchema = z.strictObject({
  story_id: TreeIdSchema,
  revision: Sha256Schema,
  text: z.string(),
  meaning: Vector,
  /** The names and dates the digest run read in the article; null when no facts came for the story. */
  facts: KeptStoryFactsSchema.nullable(),
  observed_at: TreeInstantSchema,
}).meta({
  ...meta("Declare a row of the weekly stories tables."),
  version: "2026-12-28",
  readCompatibility: "A 2026-12-27 row, whose facts are null, reads as it is; a later facts shape keeps a reader "
    + "for this one while its weeks are kept.",
  changelog: [
    { version: "2026-12-28", change: "Keep the entity names, verb and dates of each story's facts." },
    { version: TREE_RECORD_VERSION, change: "Declare a row of the weekly stories tables." },
  ],
});
export type StoryRow = z.infer<typeof StoryRowSchema>;

export const EventRowSchema = z.strictObject({
  event_id: TreeIdSchema,
  /** The plain mean of its contributions' topic vectors. */
  topic: Vector,
  founder: Vector,
  recent: z.array(Vector).max(20),
  /** The sum of its contributions' meaning vectors, and how many. */
  sum: Vector,
  count: z.int().nonnegative(),
  signature: z.string(),
}).meta(meta("Declare a row of the events table."));
export type EventRow = z.infer<typeof EventRowSchema>;

export const ClusterRowSchema = z.strictObject({
  story_cluster_id: TreeIdSchema,
  event_id: TreeIdSchema,
  /** The plain mean of its contributions' meaning vectors. */
  meaning: Vector,
  first_seen_at: TreeInstantSchema,
}).meta(meta("Declare a row of the clusters table."));
export type ClusterRow = z.infer<typeof ClusterRowSchema>;

export const AnchorRowSchema = z.strictObject({
  event_id: TreeIdSchema,
  founder: Vector,
  /** The plain mean of its newest contributions' meaning directions, so a dot product reads their mean cosine. */
  recent_centroid: Vector,
  retired_at: TreeInstantSchema,
}).meta(meta("Declare a row of the cold anchor months."));
export type AnchorRow = z.infer<typeof AnchorRowSchema>;

export const SignatureRowSchema = z.strictObject({
  event_id: TreeIdSchema,
  cold_month: MonthStampSchema,
  founder_story_id: TreeIdSchema,
  founder_day: z.iso.date(),
  /** Entity names and the most frequent words, never a sentence: the snapshot is public. */
  text: z.string(),
}).meta(meta("Declare a row of the signatures table."));
export type SignatureRow = z.infer<typeof SignatureRowSchema>;
