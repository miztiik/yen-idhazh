/** Which of the current run's Work evidence lands on main before the digest candidate is built? */
import { join } from "node:path";
import type { WorkReceiptArchives } from "./admit-work-receipts";
import { landWorkEvidence } from "./land-work-evidence";
import type { PublisherBaseControl } from "./publisher-base-git";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import type { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { reportWorkEvidenceOutcome } from "./report-work-evidence-outcome";

/** Returns the landed files' sizes by state-relative path; a problem is reported and never stops publication. */
export async function landCurrentWorkEvidence(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  receipts: WorkReceiptArchives;
  settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>;
  intake: Awaited<ReturnType<typeof readDigestIntakeSettings>>;
  control: PublisherBaseControl & { signal: AbortSignal };
}): Promise<Readonly<Record<string, number>>> {
  const { prepared, settings } = input;
  const selection = prepared.currentSelection;
  if (selection === undefined) throw new Error("Work evidence requires the current selection");
  const result = await landWorkEvidence({
    repository: prepared.authority.repository, revision: prepared.authority.revision,
    scratchParent: join(prepared.authority.repository, "backend", "var"),
    control: input.control, limits: settings.limits, retry: settings.retry, intake: input.intake.retained,
    run: { runId: selection.run_id, attempt: selection.attempt, date: selection.date },
    receipts: input.receipts,
  });
  await reportWorkEvidenceOutcome(result.outcome);
  return result.landed;
}
