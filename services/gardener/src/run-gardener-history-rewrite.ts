/** Run the history job's rewrite as one owned Gardener call, once its gates pass, and print the one line that says how it ended. */
import { realpath } from "node:fs/promises";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { GardenerTaskError } from "./capture-gardener-failure";
import { SquashMainHistoryResultSchema } from "./declare-squash-main-history";
import { readControlMeasurementTailMs } from "./read-control-measurement-tail";
import { UNPREPARED_WARNING } from "./read-gardener-control-run";
import { readGardenerHistoryRewriteEnvironment } from "./read-gardener-history-environment";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";
import { reportMainHistorySquashOutcome } from "./report-main-history-squash-outcome";
import { readHistoryRootArgument, resolveHistoryRoot } from "./resolve-history-root";
import { superviseGardenerTask } from "./supervise-gardener-task";

// Where this run's server evidence, log and git diagnostics go: under the ignored scratch root of the code root, never
// inside the data root whose history is rewritten. It is a place in the repository's layout, not a tunable.
const EVIDENCE_DIRECTORY = "backend/var/gardener/history/rewrite";

async function runGardenerHistoryRewrite(root: string, args: readonly string[], signal: AbortSignal): Promise<number> {
  // The one clock read of the run. The cut uses `TODAY`, which the gates hold within a day of this day.
  const started_at = new Date().toISOString();
  const { historyRoot, environment, server, settings, tailMs } = await (async () => {
    try {
      const historyRoot = readHistoryRootArgument(args);
      const environment = readGardenerHistoryRewriteEnvironment(process.env, started_at.slice(0, 10));
      const [server, settings] = await Promise.all([loadHonoSettings(root, "gardener"), readGardenerServiceSettings(root)]);
      // Refused before a child starts; the child judges it again, in the process that rewrites it.
      await resolveHistoryRoot(root, historyRoot);
      // A measured rewrite also starts, and waits for, the machine listener.
      const tailMs = environment.control === null ? 0 : await readControlMeasurementTailMs(root);
      return { historyRoot, environment, server, settings, tailMs };
    } catch (error) {
      throw error instanceof GardenerTaskError ? error : new GardenerTaskError("INPUT", error);
    }
  })();
  if (environment.unprepared) writeLogLine(UNPREPARED_WARNING);
  const reply = await superviseGardenerTask({
    root, settings, signal,
    startup: {
      group: "gardener", role: "history-rewrite", server, directory: EVIDENCE_DIRECTORY, revision: environment.revision,
      today: environment.today, writesAllowed: true, history_root: historyRoot, run_id: environment.wake_run_id, control: environment.control,
      run: { run_id: environment.run_id, attempt: environment.attempt, started_at, context: createRootContext() },
    },
    route: "squash-main-history", body: {}, result: SquashMainHistoryResultSchema,
    // A rewrite is minutes of git. When the owner stops waiting, the child starts no further pass or push.
    timeoutMs: settings.history_rewrite_timeout_ms + tailMs, timedOutCode: "CANCELLED",
  });
  if (reply.status === "refused") {
    const report = reportGardenerRefusal(reply);
    writeLogLine(report.line);
    return report.exitCode;
  }
  const report = reportMainHistorySquashOutcome(reply.result);
  if (report.warning !== null) writeLogLine(report.warning);
  process.stdout.write(`${report.line}\n`);
  return report.exitCode;
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const root = await realpath(process.cwd());
  try {
    process.exitCode = await runGardenerHistoryRewrite(root, Bun.argv.slice(2), controller.signal);
  } catch (error) {
    const report = reportGardenerFailure(error, root, controller.signal.aborted);
    writeLogLine(report.line);
    process.exitCode = report.exitCode;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
