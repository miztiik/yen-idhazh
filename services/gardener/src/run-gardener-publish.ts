/** Run the append job's one owned Gardener call, and leave the reply it printed and the exit status its landing earned. */
import { realpath } from "node:fs/promises";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { GardenerTaskError } from "./capture-gardener-failure";
import { decidePublishExitStatus } from "./decide-publish-exit-status";
import { createConfigRefusal } from "./declare-gardener-protocol";
import type { GardenerRefusal } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { PUBLISH_DIRECTORY, PublishGardenerFingerprintsResultSchema } from "./declare-publish-gardener-fingerprints";
import { APPEND_JOB } from "./name-control-evidence";
import { readControlMeasurementTailMs } from "./read-control-measurement-tail";
import { UNPREPARED_WARNING } from "./read-gardener-control-run";
import { readGardenerPublishEnvironment } from "./read-gardener-publish-environment";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { findLandingDeadlineMs, readLandingAuthority } from "./read-landing-authority";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";
import { superviseGardenerTask } from "./supervise-gardener-task";

// The code of an append whose child did not answer within the landing's deadline and the machine listener's waits. A push
// may already have landed, and a rerun of the job finds those files on main.
const APPEND_TIMED_OUT = "APPEND_TIMED_OUT";

function printRefusal(refusal: GardenerRefusal): number {
  const report = reportGardenerRefusal(refusal);
  writeLogLine(report.line);
  return report.exitCode;
}

async function runGardenerPublish(root: string, signal: AbortSignal): Promise<number> {
  // The one clock read of the run: the instant it started, and the UTC day that instant falls on.
  const started_at = new Date().toISOString();
  const today = started_at.slice(0, 10);
  const prepared = await (async () => {
    try {
      const [server, settings] = await Promise.all([loadHonoSettings(root, "gardener"), readGardenerServiceSettings(root)]);
      const environment = readGardenerPublishEnvironment(process.env, today);
      // The committed retry policy and identity are read before anything starts, so a broken one is refused without a child.
      const authority = await readLandingAuthority(root, { taskKey: APPEND_JOB });
      // The wait is the longest the landing may run, and the machine listener's own waits for the measurement around it.
      // The tail is added whether or not the append is measured: it also covers the delivery's own window to confirm a last push.
      const timeoutMs = findLandingDeadlineMs(authority) + await readControlMeasurementTailMs(root);
      return { kind: "ready", server, settings, environment, timeoutMs } as const;
    } catch (error) {
      if (error instanceof GardenerDeclarationRefusal) return { kind: "refused", refusal: createConfigRefusal({ file: error.file, rule: error.rule }) } as const;
      throw error instanceof GardenerTaskError ? error : new GardenerTaskError("INPUT", error);
    }
  })();
  if (prepared.kind === "refused") return printRefusal(prepared.refusal);
  const { server, settings, environment, timeoutMs } = prepared;
  if (environment.actions) {
    for (const job of environment.unsupplied) writeLogLine(`::warning title=Task Performance::Gardener ${job} supplied no control evidence`);
    if (environment.unprepared) writeLogLine(UNPREPARED_WARNING);
  }
  const reply = await superviseGardenerTask({
    root, settings, signal,
    startup: {
      group: "gardener", role: "publish-fingerprints", server, directory: PUBLISH_DIRECTORY, revision: environment.revision, today,
      writesAllowed: true, run_id: environment.control_run_id, measure: environment.measure,
      run: { run_id: environment.run_id, attempt: environment.attempt, started_at, context: createRootContext() },
    },
    route: "publish-gardener-fingerprints", body: environment.command, result: PublishGardenerFingerprintsResultSchema,
    timeoutMs, timedOutCode: APPEND_TIMED_OUT,
  });
  if (reply.status === "refused") return printRefusal(reply);
  process.stdout.write(`${JSON.stringify(reply)}\n`);
  return decidePublishExitStatus(reply);
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const root = await realpath(process.cwd());
  try {
    process.exitCode = await runGardenerPublish(root, controller.signal);
  } catch (error) {
    const report = reportGardenerFailure(error, root, controller.signal.aborted);
    writeLogLine(report.line);
    process.exitCode = report.exitCode;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
