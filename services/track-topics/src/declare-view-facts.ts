/** What does the build stage keep of the grown tree for the run's later view and score stages? */
import { TreeChangeSchema, TreeIdSchema, TreeInstantSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const VIEW_FACTS_VERSION = "2026-12-28" as const;
/** Kept beside the run's topic map, which its later stages read. */
export const VIEW_FACTS_FILE = "tree-view-facts.json";

const Name = z.string().max(1024).nullable();
const Count = z.int().nonnegative();
const Day = z.iso.date();

export const ViewFactsSchema = z.strictObject({
  version: z.literal(VIEW_FACTS_VERSION),
  window: z.strictObject({ from: Day, to: Day }),
  /** The run's clock when the tree was read. */
  read_at: TreeInstantSchema,
  topics: z.array(z.strictObject({ topic_id: TreeIdSchema, name: Name })),
  events: z.array(z.strictObject({
    event_id: TreeIdSchema,
    topic_id: TreeIdSchema.nullable(),
    also_topic_id: TreeIdSchema.nullable(),
    name: Name,
    state: z.enum(["emerging", "active", "fading", "dormant"]).nullable(),
    tau_days: z.number().positive(),
  })),
  clusters: z.array(z.strictObject({ cluster_id: TreeIdSchema, event_id: TreeIdSchema, name: Name })),
  stories: z.array(z.strictObject({
    story_id: TreeIdSchema,
    cluster_id: TreeIdSchema,
    url_key: z.string(),
    day: Day,
    created_at: TreeInstantSchema,
    published_at: TreeInstantSchema,
    contributes: z.boolean(),
  })),
  /** Active follows and related edges between story clusters. */
  relations: z.array(z.strictObject({
    kind: z.enum(["follows", "related"]),
    source_id: TreeIdSchema,
    target_id: TreeIdSchema,
    weight: z.number().finite().nullable(),
    weight_version: z.string().nullable(),
    created_at: TreeInstantSchema,
  })),
  /** Merges, splits and dormancies of events and topics decided within the view's days. */
  changes: z.array(TreeChangeSchema),
  lifecycle: z.strictObject({
    hot: Count, emerging: Count, active: Count, fading: Count, recovered: Count, retired: Count,
  }),
});
export type ViewFacts = z.infer<typeof ViewFactsSchema>;
