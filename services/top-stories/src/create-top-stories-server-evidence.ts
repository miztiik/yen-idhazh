/** Bind shared server evidence to the Top stories assembly group without machine profile models. */
import { z } from "zod";
import { createCurrentServerEvidenceSchema, createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readServerEvidence } from "@idhazh/serve-pipeline-apis/read-evidence";

export const TopStoriesServerEvidenceSchema = createServerEvidenceSchema(z.never());
export const CurrentTopStoriesServerEvidenceSchema = createCurrentServerEvidenceSchema(z.never());
export type TopStoriesServerEvidence = z.infer<typeof TopStoriesServerEvidenceSchema>;

export function readTopStoriesServerEvidence(directory: string, expected?: { run_id: string; attempt: number }) {
  return readServerEvidence(directory, TopStoriesServerEvidenceSchema, expected);
}
