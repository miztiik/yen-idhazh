/** Which version stamp and fault words do the corpus contracts share? */
import { z } from "zod";

export const CORPUS_VERSION = "2026-12-06" as const;

export const CorpusFaultReasonSchema = z.enum([
  "missing_input", "invalid_input", "input_limit", "invalid_snapshot", "snapshot_limit",
  "timeout", "interrupted", "write_failed", "internal",
]);
export type CorpusFaultReason = z.infer<typeof CorpusFaultReasonSchema>;
