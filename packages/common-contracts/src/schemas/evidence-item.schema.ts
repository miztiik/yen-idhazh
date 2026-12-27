/** What text was one scored item judged on, so a person can read what the scorer read? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { Sha256Schema } from "./primitives";

export const EVIDENCE_ITEM_VERSION = "2026-09-13T22:00";

export const EvidenceItemSchema = z.strictObject({
  version: z.literal(EVIDENCE_ITEM_VERSION),
  url_key: Sha256Schema,
  output_digest: Sha256Schema,
  scorer_version: z.string().min(1),
  date: z.string().min(1),
  run_id: z.string().min(1),
  item_id: z.string().min(1),
  source_url: z.string().min(1),
  title: z.string().nullable(),
  source_digest: Sha256Schema,
  // Untrusted article text: printed to a person, never a prompt, a path or a URL.
  premise: z.string(),
  summary: z.string(),
}).superRefine((item, context) => {
  if (item.source_digest !== createHash("sha256").update(item.premise, "utf8").digest("hex")) {
    context.addIssue({ code: "custom", path: ["source_digest"], message: "source_digest must match premise" });
  }
}).meta({
  version: EVIDENCE_ITEM_VERSION,
  changelog: [
    { version: EVIDENCE_ITEM_VERSION, change: "Removed pipeline_fingerprint.", why: "The stamp gated nothing." },
    { version: "2026-09-12T21:00", change: "Earlier changes are in git history.", why: "A changelog says what moved lately." },
  ],
  readCompatibility: "a package outlives its run by days only, so a changed shape asks for a re-run",
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

/** The file name of one measurement's evidence: the scored address, words and instrument. */
export function evidenceName(row: { url_key: string; output_digest: string; scorer_version: string }): string {
  const identity = [row.url_key, row.output_digest, row.scorer_version].join("|");
  return `${createHash("sha256").update(identity, "utf8").digest("hex")}.json`;
}
