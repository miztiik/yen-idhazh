/** Known-answer declarations, read identically by preparation, review and shards. */
import { SlugSchema } from "../schemas/primitives";
import { SameEventVerdictSchema as VerdictSchema } from "../schemas/similarity-judge-evaluation.schema";
import { MAX_PLANTED_TREE_CASES, PlantedTreeCaseSchema } from "../tree-judge/declare-planted-tree-cases";
import { z } from "zod";
import { UtcDay } from "./preparation";

export const MAX_CANARY_PAIRS = 14;
const CanarySide = z.strictObject({
  summary: z.string().regex(/^[\x21-\x7e]+(?: [\x21-\x7e]+)*(?:\n\n[\x21-\x7e]+(?: [\x21-\x7e]+)*)*$/)
    .refine(text => !text.endsWith("\n")),
  date: UtcDay.nullable().default(null),
  item_id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/).nullable().default(null),
}).refine(side => (side.date === null) === (side.item_id === null));
const answers = { same: "YES", different: "NO", unclear: "UNCLEAR" } as const;
const ReviewNote = z.string().regex(/^[\x20-\x7e]+$/).nullish();
const Canary = z.strictObject({
  id: SlugSchema, kind: z.enum(["same", "different", "unclear"]), expected: VerdictSchema,
  date: UtcDay.nullish(), origin: z.enum(["published", "synthetic"]).nullish(),
  labelled_by: z.enum(["agent", "person"]).nullish(), failure_mode: ReviewNote, basis: ReviewNote,
  left: CanarySide, right: CanarySide,
}).refine(pair => pair.expected === answers[pair.kind] && (pair.origin == null
  || (pair.origin === "synthetic") === pair.id.startsWith("synthetic-")
  && [pair.left, pair.right].every(side => (side.item_id !== null) === (pair.origin === "published"))))
  .refine(pair => pair.id.replace(/^synthetic-/, "").startsWith(`${pair.expected.toLowerCase()}-`),
    { message: "A canary id names its expected answer first" });
export const SimilarityCanariesSchema = z.strictObject({
  version: UtcDay, pairs: z.array(Canary).min(3).max(MAX_CANARY_PAIRS),
  tree_cases: z.array(PlantedTreeCaseSchema).max(MAX_PLANTED_TREE_CASES).default([]),
}).refine(config => new Set(config.pairs.map(pair => pair.id)).size === config.pairs.length
  && new Set(config.tree_cases.map(planted => planted.id)).size === config.tree_cases.length
  // The prompt answers only YES or NO, so a set must test both; an unclear pair stays declarable for older sets.
  && (["same", "different"] as const).every(kind => config.pairs.some(pair => pair.kind === kind))).meta({
  $id: "content-similarity-canaries.schema.json",
});
