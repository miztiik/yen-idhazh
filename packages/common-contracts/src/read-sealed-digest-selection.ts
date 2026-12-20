/** Verify the original selection bytes without substituting a later execution's identity. */
import { createHash } from "node:crypto";
import { DigestSelectionEvidenceSchema } from "./schemas/digest-stage-evidence.schema";
import { readDigestSelection } from "./schemas/selected-article.schema";

export function readSealedDigestSelection(bytes: Uint8Array, evidence: unknown) {
  const seal = DigestSelectionEvidenceSchema.parse(evidence);
  if (createHash("sha256").update(bytes).digest("hex") !== seal.selection_sha256) {
    throw new Error("Selection bytes differ from the Plan seal");
  }
  const selection = readDigestSelection(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    seal.dispatch_count);
  if (selection.date !== seal.date || selection.run_id !== seal.writer.run_id
    || selection.attempt !== seal.writer.attempt || selection.producer_sha !== seal.writer.git_sha) {
    throw new Error("Selection identity differs from the Plan writer");
  }
  return { seal, selection };
}
