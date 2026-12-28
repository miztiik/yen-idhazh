/** Should this run publish the site, and from which commit? */
import { PAGES_CONTRACT_VERSION } from "./declare-publication-contracts";
import type { DecidePublicationRequest, DecidePublicationResult, PublicationEvidence } from "./declare-publication-contracts";
import type { PagesDecisionReason } from "@idhazh/common-contracts";

export async function decidePublication(input: {
  request: DecidePublicationRequest;
  readEvidence: () => Promise<PublicationEvidence>;
  sameCode: (anchor: string, tip: string) => Promise<boolean>;
}): Promise<DecidePublicationResult> {
  const { event_name, tip, dispatched_ref, default_branch } = input.request;
  let evidence: PublicationEvidence | null = null;
  const answer = (publish: boolean, reason_code: PagesDecisionReason, reason: string): DecidePublicationResult =>
    ({ version: PAGES_CONTRACT_VERSION, publish, ref: tip, reason_code, reason, evidence });

  if (event_name === "workflow_dispatch") {
    return dispatched_ref === default_branch
      ? answer(true, "manual_dispatch", "a person asked for a publish")
      : answer(false, "non_default_branch", `a manual publish runs from ${default_branch} only`);
  }
  if (event_name !== "schedule" && event_name !== "workflow_run") {
    return answer(false, "unsupported_event", `a ${event_name} event does not publish`);
  }
  if (dispatched_ref !== default_branch) {
    return answer(false, "non_default_branch", `an automatic publish runs from ${default_branch} only`);
  }
  evidence = await input.readEvidence();
  if (evidence.conclusion === "blocked") {
    return answer(false, "ci_blocked", "a default-branch push CI is pending or failed");
  }
  if (evidence.deployed !== null && await input.sameCode(evidence.deployed, tip)) {
    return answer(true, "same_as_deployed", "the code matches the last successful deployment");
  }
  if (evidence.checked === null) {
    return answer(false, "ci_not_verified", "no successful CI verified the changed code");
  }
  return await input.sameCode(evidence.checked, tip)
    ? answer(true, "ci_verified_data_only", "CI verified the code; only data or documentation changed")
    : answer(false, "code_differs_from_ci", "the current code differs from the code CI verified");
}
