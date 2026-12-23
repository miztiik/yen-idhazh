/** Which pages-publications row describes one finished Pages run? */
import {
  CommitShaSchema, PAGES_PUBLICATION_ROW_VERSION, PagesDecisionReasonSchema, PagesJobConclusionSchema,
  PagesPublicationRowSchema, PagesTriggerSchema,
} from "@idhazh/common-contracts";
import type { PagesJobConclusion, PagesOutcome, PagesPublicationRow } from "@idhazh/common-contracts";
import type { RecordPublicationRequest } from "./declare-publication-contracts";

const spelled = (raw: string): string => raw.trim().toLowerCase();

function jobConclusion(raw: string): PagesJobConclusion {
  const value = spelled(raw);
  return value === "" ? "not_run" : PagesJobConclusionSchema.safeParse(value).data ?? "other";
}

function decisionReason(raw: string, decide: PagesJobConclusion) {
  const value = spelled(raw);
  if (value === "") return decide === "success" ? "other" : "not_evaluated";
  return PagesDecisionReasonSchema.safeParse(value).data ?? "other";
}

function runOutcome(
  decide: PagesJobConclusion, build: PagesJobConclusion, deploy: PagesJobConclusion, published: boolean | null,
): PagesOutcome {
  const failed = (conclusion: PagesJobConclusion) => conclusion === "failure" || conclusion === "timed_out";
  if (deploy === "success") return "deployed";
  if (failed(decide)) return "decide_failed";
  if (failed(build)) return "build_failed";
  if (failed(deploy)) return "deploy_failed";
  if ([decide, build, deploy].includes("cancelled")) return "cancelled";
  if (decide === "skipped") return "ignored_trigger";
  if (decide === "success" && published === false) return "skipped_by_decide";
  return "other";
}

/** `checkout` names the commit recorded when the run named no usable target. */
export function buildPublicationRow(
  request: RecordPublicationRequest, run: Readonly<{ now: Date; checkout: string }>,
): PagesPublicationRow {
  const recorded = request.recorded_at_utc ?? `${run.now.toISOString().slice(0, 19)}Z`;
  const decide = jobConclusion(request.decide_result);
  const build = jobConclusion(request.build_result);
  const deploy = jobConclusion(request.deploy_result);
  const target = spelled(request.target_sha);
  const sized = request.site_bytes !== null && request.site_files !== null;
  return PagesPublicationRowSchema.parse({
    version: PAGES_PUBLICATION_ROW_VERSION,
    date: recorded.slice(0, 10),
    workflow_run_id: request.workflow_run_id,
    workflow_run_attempt: request.workflow_run_attempt,
    trigger_event: PagesTriggerSchema.safeParse(spelled(request.trigger_event)).data ?? "other",
    target_sha: CommitShaSchema.safeParse(target).success ? target : run.checkout,
    recorded_at_utc: recorded,
    publish_decided: request.publish_decided,
    decision_reason: decisionReason(request.reason_code, decide),
    outcome: runOutcome(decide, build, deploy, request.publish_decided),
    decide_conclusion: decide,
    build_conclusion: build,
    deploy_conclusion: deploy,
    site_bytes: sized ? request.site_bytes : null,
    site_files: sized ? request.site_files : null,
  });
}
