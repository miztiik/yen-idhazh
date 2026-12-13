/** What the retired whole-digest grouping pass recorded per accepted UTC digest revision. */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, DateStampSchema, PositiveCountSchema, SchemaVersionSchema,
  Sha256Schema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const STORY_GROUPING_ROW_VERSION = "2026-12-04" as const;
export const GroupingAlgorithmSchema = z.literal("guarded-centroid");
export const TitleVectorStatusSchema = z.enum(["disabled", "empty", "built"]);

const storyGroupingCells = z.strictObject({
  version: SchemaVersionSchema.default(STORY_GROUPING_ROW_VERSION),
  date: AccountingDaySchema,
  observation_revision: PositiveCountSchema,
  digest_revision: PositiveCountSchema,
  digest_sha256: Sha256Schema,
  assembly_git_sha: CommitShaSchema,
  algorithm: GroupingAlgorithmSchema,
  algorithm_version: DateStampSchema,
  grouping_config_sha256: Sha256Schema,
  title_vector_status: TitleVectorStatusSchema,
  items_published: CountSchema,
  items_grouping_eligible: CountSchema,
  items_folded: CountSchema,
  groups_with_folds: CountSchema,
  largest_group_size: CountSchema,
});

export type StoryGroupingRow = z.infer<typeof storyGroupingCells>;

function isCalendarDay(value: string): boolean {
  if (value.startsWith("0000-")) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day!));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === day;
}

function checkStoryGroupingRow(row: StoryGroupingRow, ctx: z.RefinementCtx): void {
  if (!isCalendarDay(row.algorithm_version)) {
    return reject(ctx, "algorithm_version must be a valid calendar day", ["algorithm_version"]);
  }
  const { items_folded: folded, groups_with_folds: groups, largest_group_size: largest } = row;
  if (!(folded + groups <= row.items_grouping_eligible && row.items_grouping_eligible <= row.items_published)) {
    return reject(ctx, "folded and kept articles must fit the assessed and published totals");
  }
  if (folded === 0) {
    if (groups !== 0 || largest !== 0) {
      reject(ctx, "no folds means no group or largest group");
    }
    return;
  }
  const minLargest = 1 + Math.floor((folded + groups - 1) / groups);
  const maxLargest = folded - groups + 2;
  if (!(groups >= 1 && groups <= folded && largest >= minLargest && largest <= maxLargest)) {
    reject(ctx, "the number and size of groups must fit the folded articles");
  }
}

export const StoryGroupingRowSchema = storyGroupingCells.superRefine(checkStoryGroupingRow);
export const StoryGroupingRowContract = {
  schema: StoryGroupingRowSchema,
  schemaVersion: STORY_GROUPING_ROW_VERSION,
} as const;
