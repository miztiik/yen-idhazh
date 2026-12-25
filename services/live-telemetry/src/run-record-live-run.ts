/** How does a workflow step file the finished Live telemetry run and hand on what the final pass needs? */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { RECORD_LIVE_RUN_PATH } from "./declare-api-paths";
import {
  LIVE_CONTRACT_VERSION, LiveSnapshotReportSchema, RecordLiveRunRequestSchema, RecordLiveRunResultSchema,
} from "./declare-live-contracts";
import type { LiveSnapshotReport, RecordLiveRunResult } from "./declare-live-contracts";
import { reportTaskFailure, requestLiveOperation } from "./request-live-operation";
import type { StepEnvironment } from "./request-live-operation";

const count = (raw: string | undefined): number | null => {
  const value = raw?.trim() ?? "";
  return /^\d+$/.test(value) ? Number(value) : null;
};

/** A missing or unreadable report means the publication step left none. */
async function readReport(path: string | undefined): Promise<LiveSnapshotReport | null> {
  if (path === undefined) return null;
  try {
    return LiveSnapshotReportSchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

export async function readRecordRequest(env: StepEnvironment, resultFile: string | undefined) {
  return RecordLiveRunRequestSchema.parse({
    version: LIVE_CONTRACT_VERSION,
    workflow_run_id: count(env.LIVE_WORKFLOW_RUN_ID) ?? 0,
    workflow_run_attempt: Math.max(1, count(env.LIVE_WORKFLOW_RUN_ATTEMPT) ?? 1),
    trigger_event: env.LIVE_TRIGGER_EVENT ?? "",
    publish_outcome: env.LIVE_PUBLISH_OUTCOME ?? "",
    snapshot: await readReport(resultFile),
  });
}

export async function runRecordLiveRun(
  root: string, env: StepEnvironment, options: Readonly<{ resultFile?: string; stateRoot: string; deliver: boolean }>,
): Promise<RecordLiveRunResult> {
  const report = options.resultFile === undefined ? undefined : resolve(root, options.resultFile);
  return requestLiveOperation({
    root, env, record: options, path: RECORD_LIVE_RUN_PATH, body: await readRecordRequest(env, report),
    result: RecordLiveRunResultSchema,
  });
}

/** 0 when the record is on main, 2 for an integrity refusal, 1 for every other undelivered outcome. */
export function exitCodeFor(result: RecordLiveRunResult): number {
  const status = result.delivery?.status;
  if (status === undefined || status === "landed" || status === "already-on-main" || status === "no-changes") return 0;
  return status === "integrity-refused" ? 2 : 1;
}

/** The final pass reads the record file always, and certifies only a landed record. */
export function stepOutputs(result: RecordLiveRunResult): string {
  const lines = [`record_file=${result.file}`];
  const delivery = result.delivery;
  if (delivery?.status === "landed" && delivery.base !== null && delivery.commit !== null) {
    lines.push(`record_base=${delivery.base}`, `record_commit=${delivery.commit}`);
  }
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { "result-file": { type: "string" } } });
    const result = await runRecordLiveRun(process.cwd(), process.env, {
      ...(values["result-file"] === undefined ? {} : { resultFile: values["result-file"] }),
      stateRoot: "state", deliver: true,
    });
    process.stdout.write(stepOutputs(result));
    process.exitCode = exitCodeFor(result);
    if (process.exitCode !== 0) {
      writeLogLine(`::error title=Live telemetry record::${result.delivery?.status}`);
    }
  } catch (error) {
    reportTaskFailure(error);
    process.exitCode = 1;
  }
}
