/** Which distinct HTTP status and fetch failure groups describe dispatched article requests? */
import { z } from "zod";
import { FetchFailureSchema } from "./fetch-failure.schema";

export const ArticleRequestOutcomeSchema = z.strictObject({
  http_status: z.int().min(100).max(599).nullable(),
  failure_code: FetchFailureSchema.nullable(),
  count: z.int().positive(),
});
export const ArticleRequestOutcomesSchema = z.array(ArticleRequestOutcomeSchema).superRefine((groups, ctx) => {
  const keys = new Set<string>();
  for (const group of groups) {
    const key = JSON.stringify([group.http_status, group.failure_code]);
    if (keys.has(key)) ctx.addIssue({
      code: "custom", message: "article request outcomes must have distinct status and failure groups", path: [],
    });
    keys.add(key);
  }
});
export type ArticleRequestOutcome = z.infer<typeof ArticleRequestOutcomeSchema>;
export type ArticleRequestOutcomes = z.infer<typeof ArticleRequestOutcomesSchema>;
