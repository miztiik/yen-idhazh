/** What comparison evidence and decisions may cross the private worker pipe? */
import { z } from "zod";
import { DigestContentLabelsSchema } from "./digest-content-labels.schema";
import { DigestItemIdSchema, FiniteSchema, PositiveCountSchema, reject, SlugSchema } from "./primitives";

const DistinctSlugsSchema = DigestContentLabelsSchema.shape.tags;
const ScoreFloorSchema = FiniteSchema.min(-1).max(1);
const ScoresSchema = z.record(SlugSchema, FiniteSchema);
const ItemEvidenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ item_id: DigestItemIdSchema, kind: z.literal("semantic"), sections: ScoresSchema, tags: ScoresSchema }),
  z.strictObject({ item_id: DigestItemIdSchema, kind: z.literal("phrases"), matched_tags: DistinctSlugsSchema }),
]);

export const DigestLabelBatchInputSchema = z.strictObject({
  max_items: PositiveCountSchema,
  sections: z.strictObject({
    ids: DistinctSlugsSchema.min(1),
    floor: ScoreFloorSchema,
    margin: FiniteSchema.min(0).max(2),
  }),
  tags: z.strictObject({ ids: DistinctSlugsSchema.min(1), floors: z.record(SlugSchema, ScoreFloorSchema) }),
  items: z.array(ItemEvidenceSchema).min(1),
}).superRefine((batch, ctx) => {
  const exactScores = (scores: Record<string, number>, ids: string[]) =>
    Object.keys(scores).length === ids.length && ids.every(id => Object.hasOwn(scores, id));
  if (batch.items.length > batch.max_items) reject(ctx, "label batch exceeds shard bound", ["items"]);
  if (new Set(batch.items.map(item => item.item_id)).size !== batch.items.length) {
    reject(ctx, "label inputs must name distinct item IDs", ["items"]);
  }
  const tagIds = new Set(batch.tags.ids);
  if (!exactScores(batch.tags.floors, batch.tags.ids)) {
    reject(ctx, "floors must cover exactly the configured tags", ["tags", "floors"]);
  }
  for (const [index, item] of batch.items.entries()) {
    if (item.kind === "semantic") {
      if (!exactScores(item.sections, batch.sections.ids) || !exactScores(item.tags, batch.tags.ids)) {
        reject(ctx, "scores must cover exactly the configured labels", ["items", index]);
      }
    } else if (item.matched_tags.some(id => !tagIds.has(id))) {
      reject(ctx, "phrase evidence must name configured tags", ["items", index, "matched_tags"]);
    }
  }
});

export const DigestLabelBatchReplySchema = z.array(
  DigestContentLabelsSchema.extend({ item_id: DigestItemIdSchema }),
).min(1).refine(
  items => new Set(items.map(item => item.item_id)).size === items.length,
  "label decisions must name distinct item IDs",
);

export type DigestLabelBatchInput = z.infer<typeof DigestLabelBatchInputSchema>;
