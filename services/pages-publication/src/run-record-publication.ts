/** How does a workflow step file the finished Pages run and fail when the record did not land? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { RECORD_PUBLICATION_PATH } from "./declare-api-paths";
import {
  RECORD_CONTRACT_VERSION, RecordPublicationRequestSchema, RecordPublicationResultSchema,
} from "./declare-publication-contracts";
import type { RecordPublicationResult } from "./declare-publication-contracts";
import { reportTaskFailure, requestPagesOperation } from "./request-pages-operation";
import type { StepEnvironment } from "./request-pages-operation";

const flag = (raw: string | undefined): boolean | null => {
  const value = raw?.trim().toLowerCase();
  return value === "true" ? true : value === "false" ? false : null;
};
const count = (raw: string | undefined): number | null => {
  const value = raw?.trim() ?? "";
  return /^\d+$/.test(value) ? Number(value) : null;
};

export function readRecordRequest(env: StepEnvironment) {
  return RecordPublicationRequestSchema.parse({
    version: RECORD_CONTRACT_VERSION,
    workflow_run_id: count(env.PAGES_WORKFLOW_RUN_ID) ?? 0,
    workflow_run_attempt: Math.max(1, count(env.PAGES_WORKFLOW_RUN_ATTEMPT) ?? 1),
    trigger_event: env.PAGES_TRIGGER_EVENT ?? "",
    target_sha: env.PAGES_TARGET_SHA ?? "",
    publish_decided: flag(env.PAGES_PUBLISH_DECIDED),
    reason_code: env.PAGES_DECISION_REASON ?? "",
    decide_result: env.PAGES_DECIDE_RESULT ?? "",
    build_result: env.PAGES_BUILD_RESULT ?? "",
    deploy_result: env.PAGES_DEPLOY_RESULT ?? "",
    site_bytes: count(env.PAGES_SITE_BYTES),
    site_files: count(env.PAGES_SITE_FILES),
  });
}

export function runRecordPublication(
  root: string, env: StepEnvironment, record: Readonly<{ stateRoot: string; deliver: boolean }>,
): Promise<RecordPublicationResult> {
  return requestPagesOperation({
    root, env, record, path: RECORD_PUBLICATION_PATH, body: readRecordRequest(env), result: RecordPublicationResultSchema,
  });
}

/** 0 when the record is on main, 2 for an integrity refusal, 1 for every other undelivered outcome. */
export function exitCodeFor(result: RecordPublicationResult): number {
  const status = result.delivery?.status;
  if (status === undefined || status === "landed" || status === "already-on-main" || status === "no-changes") return 0;
  return status === "integrity-refused" ? 2 : 1;
}

if (import.meta.main) {
  try {
    const result = await runRecordPublication(process.cwd(), process.env, { stateRoot: "state", deliver: true });
    process.exitCode = exitCodeFor(result);
    if (process.exitCode !== 0) {
      writeLogLine(`::error title=Pages publication record::${result.delivery?.status}`);
    }
  } catch (error) {
    reportTaskFailure(error);
    process.exitCode = 1;
  }
}
