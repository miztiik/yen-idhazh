/** Does the run's deterministic position fall inside the evaluation sample? */
import { createHash } from "node:crypto";

export function sampleDigestEvaluationRun(runId: string, sampleRate: number): boolean {
  if (sampleRate === 1) return true;
  const leadingBits = createHash("sha256").update(runId, "utf8").digest().readBigUInt64BE();
  return Number(leadingBits) / (2 ** 64) < sampleRate;
}
