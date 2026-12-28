/** Which saved score parts add up to the planner's base and selection scores? */
import { z } from "zod";
import { roundScore, SELECTION_SCORE_PARTS, toSelectionScore } from "../scale-selection-score";

const finiteScore = z.number().finite();
export const SelectedArticleAdjustmentSchema = z.strictObject({
  term: z.enum([...SELECTION_SCORE_PARTS, "score_ceiling"]),
  value: finiteScore,
});
/** With `score_ceiling`, `marginal_score` runs from 0 to 1 and every value has four decimals. Rows without it hold raw points. */
export const SelectedArticleRatingsSchema = z.strictObject({
  base_article_score: finiteScore, marginal_score: finiteScore,
  adjustments: z.array(SelectedArticleAdjustmentSchema)
    .min(SELECTION_SCORE_PARTS.length).max(SELECTION_SCORE_PARTS.length + 1),
  recency_score: finiteScore, feed_authority_score: finiteScore,
}).superRefine((value, ctx) => {
  const terms = SelectedArticleAdjustmentSchema.shape.term.options;
  if (value.adjustments.length < SELECTION_SCORE_PARTS.length
    || value.adjustments.some((entry, index) => entry.term !== terms[index])) {
    ctx.addIssue({ code: "custom", message: "ratings require their adjustments in the declared order", path: ["adjustments"] });
    return;
  }
  const [pass, substance, domain, feed, novelty, ceiling] = value.adjustments;
  if (ceiling !== undefined && !(ceiling.value > 0)) {
    ctx.addIssue({ code: "custom", message: "score ceiling must be positive", path: ["adjustments"] });
    return;
  }
  if (ceiling !== undefined && [value.feed_authority_score, value.recency_score, value.base_article_score,
    ...value.adjustments.map(entry => entry.value)].some(score => score !== roundScore(score))) {
    ctx.addIssue({ code: "custom", message: "saved scores carry four decimals", path: ["adjustments"] });
    return;
  }
  const sum = ((value.feed_authority_score + value.recency_score) + pass!.value) + substance!.value;
  const base = ceiling === undefined ? sum : roundScore(sum);
  const points = ((value.base_article_score + domain!.value) + feed!.value) + novelty!.value;
  const marginal = ceiling === undefined ? points : toSelectionScore(points, ceiling.value);
  if (base !== value.base_article_score) ctx.addIssue({ code: "custom", message: "base score must match its cached components", path: ["base_article_score"] });
  if (marginal !== value.marginal_score) ctx.addIssue({ code: "custom", message: "marginal score must match its ordered adjustments", path: ["marginal_score"] });
});

export type SelectedArticleRatings = z.infer<typeof SelectedArticleRatingsSchema>;
