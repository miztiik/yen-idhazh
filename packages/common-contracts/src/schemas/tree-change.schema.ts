/** What one decision changed in the topic tree, as the graph store records it and files it by month? */
import { z } from "zod";

export const TREE_CHANGE_VERSION = "2026-12-27" as const;

/** Lowest level first: a parent is the next level up. */
export const TREE_LEVELS = ["story", "story_cluster", "event", "topic"] as const;
export const TreeLevelSchema = z.enum(TREE_LEVELS);
export type TreeLevel = z.infer<typeof TreeLevelSchema>;

export const TREE_CHANGE_OPS = [
  "create", "join", "follow", "relate", "retract", "merge", "split", "reassign", "rename", "dormant", "recover",
] as const;
export type TreeChangeOp = (typeof TREE_CHANGE_OPS)[number];

export const TreeIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
// One spelling in the database, so instants compare as text.
export const TreeInstantSchema = z.iso.datetime().overwrite(value => new Date(value).toISOString());
export const TreeJsonObjectSchema = z.record(z.string().max(128), z.json());
/** Names the rule or scorer that produced a weight or a change. */
export const TreeVersionTagSchema = z.string().min(1).max(64);

export const TreeChangeSchema = z.strictObject({
  change_id: TreeIdSchema,
  op: z.enum(TREE_CHANGE_OPS),
  level: TreeLevelSchema,
  subject_id: TreeIdSchema,
  from_ids: z.array(TreeIdSchema).max(10_000),
  to_ids: z.array(TreeIdSchema).max(10_000),
  weight: z.number().finite().nullable(),
  evidence: TreeJsonObjectSchema,
  reason: z.string().min(1).max(1024),
  rule_version: TreeVersionTagSchema,
  decided_at: TreeInstantSchema,
}).meta({
  version: TREE_CHANGE_VERSION,
  readCompatibility: "current_only; a later shape change ships a reader or a migration for this one in the same commit",
  changelog: [{
    version: TREE_CHANGE_VERSION,
    change: "Declare one change to the topic tree.",
    why: "The topic job writes changes and the graph store records and files them, so both read one declaration.",
  }],
});
export type TreeChange = z.infer<typeof TreeChangeSchema>;
