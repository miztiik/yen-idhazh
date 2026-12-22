/** Run the history job's due check as one owned Gardener call and print the six step-output lines its workflow reads. */
import { realpath } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { GardenerTaskError } from "./capture-gardener-failure";
import { GetCorpusSquashDueResultSchema } from "./declare-get-corpus-squash-due";
import { formatCorpusSquashDueOutputs } from "./format-corpus-squash-due-outputs";
import { readControlMeasurementTailMs } from "./read-control-measurement-tail";
import { UNPREPARED_WARNING } from "./read-gardener-control-run";
import { readGardenerHistoryCheckEnvironment } from "./read-gardener-history-environment";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";
import { HistoryRootSchema, resolveHistoryRoot } from "./resolve-history-root";
import { superviseGardenerTask } from "./supervise-gardener-task";

// Where this run's server evidence and log go: under the ignored scratch root, one folder for each role so a job
// that starts two roles keeps both. It is a place in the repository's layout, not a tunable.
const EVIDENCE_DIRECTORY = "backend/var/gardener/history/check";

// The data root comes from the step's own command line, never from the environment or a request.
function readHistoryRootArgument(args: readonly string[]): string {
  const { values } = parseArgs({ args: [...args], options: { "history-root": { type: "string" } } });
  return HistoryRootSchema.parse(values["history-root"]);
}

async function runGardenerHistoryCheck(root: string, args: readonly string[], signal: AbortSignal): Promise<number> {
  // The one clock read of the run: the instant it started, and the UTC day that instant falls on.
  const started_at = new Date().toISOString();
  const { historyRoot, server, settings, environment, tailMs } = await (async () => {
    try {
      const historyRoot = readHistoryRootArgument(args);
      const [server, settings] = await Promise.all([loadHonoSettings(root, "gardener"), readGardenerServiceSettings(root)]);
      const environment = readGardenerHistoryCheckEnvironment(process.env);
      // Refused before a child starts; the child judges it again, in the process that reads it.
      await resolveHistoryRoot(root, historyRoot);
      // A measured check also starts, and waits for, the machine listener.
      const tailMs = environment.control === null ? 0 : await readControlMeasurementTailMs(root);
      return { historyRoot, server, settings, environment, tailMs };
    } catch (error) {
      throw error instanceof GardenerTaskError ? error : new GardenerTaskError("INPUT", error);
    }
  })();
  if (environment.unprepared) process.stderr.write(`${UNPREPARED_WARNING}\n`);
  const reply = await superviseGardenerTask({
    root, settings, signal,
    startup: {
      group: "gardener", role: "history-check", server, directory: EVIDENCE_DIRECTORY, revision: environment.revision,
      today: started_at.slice(0, 10), writesAllowed: false, history_root: historyRoot, force: environment.force,
      control: environment.control,
      run: { run_id: environment.run_id, attempt: environment.attempt, started_at, context: createRootContext() },
    },
    route: "get-corpus-squash-due", result: GetCorpusSquashDueResultSchema,
    // The check reads a few small files, so a reply that does not come in time means the run is stopped.
    timeoutMs: settings.history_check_timeout_ms + tailMs, timedOutCode: "CANCELLED",
  });
  if (reply.status === "refused") {
    const report = reportGardenerRefusal(reply);
    process.stderr.write(`${report.line}\n`);
    return report.exitCode;
  }
  // The workflow appends stdout to its step outputs, so nothing but these six lines goes there.
  process.stdout.write(`${formatCorpusSquashDueOutputs(reply).join("\n")}\n`);
  return 0;
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const root = await realpath(process.cwd());
  try {
    process.exitCode = await runGardenerHistoryCheck(root, Bun.argv.slice(2), controller.signal);
  } catch (error) {
    const report = reportGardenerFailure(error, root, controller.signal.aborted);
    process.stderr.write(`${report.line}\n`);
    process.exitCode = report.exitCode;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
