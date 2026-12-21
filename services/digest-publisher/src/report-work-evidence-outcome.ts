/** How does the Assemble step learn whether Work evidence landed? */
import { appendFile } from "node:fs/promises";
import type { WorkEvidenceOutcome } from "./land-work-evidence";

/** Logs one registered diagnostic for a problem outcome and sets the step output the workflow reads; best effort. */
export async function reportWorkEvidenceOutcome(outcome: WorkEvidenceOutcome): Promise<void> {
  if (outcome === "refused") console.error(JSON.stringify({ code: "PUBLISHER_WORK_EVIDENCE_REFUSED" }));
  if (outcome === "not-landed") console.error(JSON.stringify({ code: "PUBLISHER_WORK_EVIDENCE_NOT_LANDED" }));
  const file = process.env.GITHUB_OUTPUT;
  if (file === undefined || file === "") return;
  try {
    await appendFile(file, `work_evidence=${outcome}\n`);
  } catch {
    // The workflow cannot see this outcome; the diagnostic above still names it.
  }
}
