/** Declare the private launches for native Work and Record. */
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { DigestSelectionEvidenceSchema } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { z } from "zod";

const path = z.string().min(1);
const selectedShard = {
  selectedArticlesPath: path,
  itemsDirectory: path,
  dispatchCount: z.int().positive(),
  shard: z.int().nonnegative(),
  writer: WriterIdentitySchema,
  plan: DigestSelectionEvidenceSchema.optional(),
};

export const DigestShardLaunchSchema = z.strictObject({
  ...selectedShard,
  root: path,
  configDirectory: path.optional(),
  captureDirectory: path.optional(),
  evidenceDirectory: path.optional(),
  storyFactsDirectory: path.optional(),
  visualAttemptStateRoot: path.optional(),
  performanceDirectory: path,
  visualHistoryPath: path.optional(),
  faithfulness: z.boolean(),
  reportPromptBudget: z.boolean().optional(),
  resumeTrustedScope: z.boolean().optional(),
});

export const DigestRecordLaunchSchema = z.strictObject({
  ...selectedShard,
  stateRoot: path,
  configDirectory: path,
});
