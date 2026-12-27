/** Which identity, costs and output bytes may the prepared Similarity API return? */
import { z } from "zod";
import {
  FileBytesSchema, JudgeCostsSchema, JudgeWorkRatesSchema, PreparedCellIdentitySchema, PreparedCellStartupSchema, PreparedOutcomeSchema,
} from "@idhazh/common-contracts";

export const SIMILARITY_JUDGE_ID = "content-similarity-judge";
export const SimilarityIdentitySchema = PreparedCellIdentitySchema.safeExtend({
  judge_id: z.literal(SIMILARITY_JUDGE_ID),
});
export const SimilarityStartupSchema = PreparedCellStartupSchema.extend({
  identity: SimilarityIdentitySchema,
});
export const SimilarityRequestSchema = SimilarityIdentitySchema.safeExtend({
  remaining_ms: z.int().nonnegative().optional(),
});
export const SimilarityResultSchema = SimilarityIdentitySchema.safeExtend({
  ...JudgeCostsSchema.shape,
  ...JudgeWorkRatesSchema.shape,
  outcome: PreparedOutcomeSchema,
  verdict_file: FileBytesSchema.extend({ size_bytes: z.int().positive() }),
  runner_file: FileBytesSchema.extend({ size_bytes: z.int().positive() }),
  /** The shard's topic-tree answers, added by the second request; null when it judged none. */
  tree_file: FileBytesSchema.extend({ size_bytes: z.int().positive() }).nullable().default(null),
}).refine(value => JudgeWorkRatesSchema.safeParse({
  drawn_pairs_per_minute: value.drawn_pairs_per_minute,
  cgroup_nr_throttled: value.cgroup_nr_throttled,
  cgroup_throttled_usec: value.cgroup_throttled_usec,
}).success);
export const SimilarityTreeResultSchema = SimilarityIdentitySchema.safeExtend({
  ...JudgeCostsSchema.shape,
  outcome: PreparedOutcomeSchema,
  tree_file: FileBytesSchema.extend({ size_bytes: z.int().positive() }).nullable(),
});
export type SimilarityStartup = z.infer<typeof SimilarityStartupSchema>;
export type SimilarityResult = z.infer<typeof SimilarityResultSchema>;
export type SimilarityTreeResult = z.infer<typeof SimilarityTreeResultSchema>;
