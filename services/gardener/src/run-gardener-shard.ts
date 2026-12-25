/** Run the shard job's one owned Gardener call: run one planned shard, land it, and leave the events, the job summary and the exit status its workflow reads. */
import { realpath } from "node:fs/promises";
import { createRootContext } from "@idhazh/common-contracts";
import type { CloudEvent } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { EventAnnotation } from "@idhazh/serve-pipeline-apis/events";
import { annotateGardenerEvent } from "./annotate-gardener-event";
import { GardenerTaskError } from "./capture-gardener-failure";
import { RunGardenerShardResultSchema } from "./declare-run-gardener-shard";
import { finishGardenerShard } from "./finish-gardener-shard";
import { readGardenerEvent } from "./read-gardener-event";
import { UNPREPARED_WARNING } from "./read-gardener-control-run";
import { readGardenerRunEnvironment } from "./read-gardener-run-environment";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";
import { superviseGardenerTask } from "./supervise-gardener-task";

// Where this run's server evidence and log go: under the ignored scratch root, one folder for each role so a job
// that starts two roles keeps both. It is a place in the repository's layout, not a tunable.
const EVIDENCE_DIRECTORY = "backend/var/gardener/run-tasks";
// What the owner's run fails with when the shard outlived `shard_timeout_ms`: the child is closed and no reply was heard.
const SHARD_TIMED_OUT = "SHARD_TIMED_OUT";

// The command lines GitHub reads beside a task event the child relays: the same as for an event read from the log, and
// none for a line the reader does not recognise as one.
function annotateRelayedEvent(event: CloudEvent<unknown>): EventAnnotation {
  const read = readGardenerEvent(event);
  return read.kind === "event" ? annotateGardenerEvent(read.event) : { before: [], after: [] };
}

async function runGardenerShard(root: string, signal: AbortSignal): Promise<number> {
  // The one clock read of the run: the instant it started, and the UTC day that instant falls on.
  const started_at = new Date().toISOString();
  const { server, settings, environment } = await (async () => {
    try {
      const [server, settings] = await Promise.all([loadHonoSettings(root, "gardener"), readGardenerServiceSettings(root)]);
      const environment = await readGardenerRunEnvironment(process.env, settings.max_event_bytes);
      return { server, settings, environment };
    } catch (error) {
      throw error instanceof GardenerTaskError ? error : new GardenerTaskError("INPUT", error);
    }
  })();
  if (environment.unprepared) writeLogLine(UNPREPARED_WARNING);
  const context = createRootContext();
  const reply = await superviseGardenerTask({
    root, settings, signal,
    startup: {
      group: "gardener", role: "run-tasks", server, directory: EVIDENCE_DIRECTORY, revision: environment.revision,
      today: started_at.slice(0, 10), writesAllowed: true, run_id: environment.run_id, measure: environment.measure,
      run: { run_id: environment.workflow_run_id, attempt: environment.attempt, started_at, context },
    },
    route: "run-gardener-shard", body: environment.command, result: RunGardenerShardResultSchema,
    timeoutMs: settings.shard_timeout_ms, timedOutCode: SHARD_TIMED_OUT,
    ...(environment.annotate ? { annotateEvent: annotateRelayedEvent } : {}),
  });
  if (reply.status === "refused") {
    const report = reportGardenerRefusal(reply);
    writeLogLine(report.line);
    return report.exitCode;
  }
  return finishGardenerShard(reply, {
    wake: { run_id: environment.run_id, attempt: environment.attempt }, context, annotate: environment.annotate, summaryPath: environment.summary_path,
  });
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const root = await realpath(process.cwd());
  try {
    process.exitCode = await runGardenerShard(root, controller.signal);
  } catch (error) {
    const report = reportGardenerFailure(error, root, controller.signal.aborted);
    writeLogLine(report.line);
    process.exitCode = report.exitCode;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
