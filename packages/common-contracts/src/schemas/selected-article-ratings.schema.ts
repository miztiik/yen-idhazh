/** Which saved score parts add up to the planner's base and selection scores? */
import { z } from "zod";

const finiteScore = z.number().finite();
export const SelectedArticleAdjustmentSchema = z.strictObject({
  term: z.enum(["article_pass_rate", "substance_quality_score", "domain_diversity_penalty", "feed_diversity_penalty", "novelty_bonus"]),
  value: finiteScore,
});
export const SelectedArticleRatingsSchema = z.strictObject({
  base_article_score: finiteScore, marginal_score: finiteScore,
  adjustments: z.array(SelectedArticleAdjustmentSchema).length(SelectedArticleAdjustmentSchema.shape.term.options.length),
  recency_score: finiteScore, feed_authority_score: finiteScore,
}).superRefine((value, ctx) => {
  const terms = SelectedArticleAdjustmentSchema.shape.term.options;
  if (value.adjustments.length !== terms.length
    || value.adjustments.some((entry, index) => entry.term !== terms[index])) {
    ctx.addIssue({ code: "custom", message: "ratings require all five adjustments in their declared order", path: ["adjustments"] });
    return;
  }
  const [pass, substance, domain, feed, novelty] = value.adjustments;
  const base = ((value.feed_authority_score + value.recency_score) + pass!.value) + substance!.value;
  const marginal = ((value.base_article_score + domain!.value) + feed!.value) + novelty!.value;
  if (base !== value.base_article_score) ctx.addIssue({ code: "custom", message: "base score must match its cached components", path: ["base_article_score"] });
  if (marginal !== value.marginal_score) ctx.addIssue({ code: "custom", message: "marginal score must match its ordered adjustments", path: ["marginal_score"] });
});

export type SelectedArticleRatings = z.infer<typeof SelectedArticleRatingsSchema>;
