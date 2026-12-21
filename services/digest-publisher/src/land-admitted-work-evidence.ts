/** Which of one admitted run's Work evidence lands on main before the digest candidate is built? */
import { join } from "node:path";
import type { WorkEvidenceSource } from "./admit-work-receipts";
import { landWorkEvidence } from "./land-work-evidence";
import type { WorkEvidenceFile } from "./land-work-evidence";
import type { PublisherBaseControl } from "./publisher-base-git";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import type { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { reportWorkEvidenceOutcome } from "./report-work-evidence-outcome";

/**
 * Returns the landed files' sizes by state-relative path and the admitted files the console band may read.
 * A private check admits and reports but lands nothing, and a problem is reported without stopping publication.
 */
export async function landAdmittedWorkEvidence(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  evidence: WorkEvidenceSource;
  mode: "publish" | "check-only";
  settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>;
  intake: Awaited<ReturnType<typeof readDigestIntakeSettings>>;
  control: PublisherBaseControl & { signal: AbortSignal };
}): Promise<{ landed: Readonly<Record<string, number>>; files: readonly WorkEvidenceFile[] }> {
  const { prepared, settings } = input;
  const result = await landWorkEvidence({
    repository: prepared.authority.repository, executionRevision: prepared.authority.revision,
    scratchParent: join(prepared.authority.repository, "backend", "var"),
    control: input.control, limits: settings.limits, retry: settings.retry, intake: input.intake.retained,
    evidence: input.evidence, land: input.mode === "publish",
  });
  await reportWorkEvidenceOutcome(result.outcome);
  return { landed: result.landed, files: result.files };
}
