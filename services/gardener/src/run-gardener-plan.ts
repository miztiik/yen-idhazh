/** Run the plan job's one owned Gardener call and print the four step outputs its workflow reads. */
import { realpath } from "node:fs/promises";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { GardenerTaskError } from "./capture-gardener-failure";
import { PlanGardenerShardsResultSchema } from "./declare-plan-gardener-shards";
import { formatGardenerPlanOutputs } from "./format-gardener-plan-outputs";
import { readControlMeasurementTailMs } from "./read-control-measurement-tail";
import { readGardenerPlanEnvironment } from "./read-gardener-plan-environment";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { reportGardenerFailure, reportGardenerRefusal } from "./report-gardener-failure";
import { superviseGardenerTask } from "./supervise-gardener-task";

// Where this run's server evidence and log go: under the ignored scratch root, one folder for each role so a job
// that starts two roles keeps both. It is a place in the repository's layout, not a tunable.
const EVIDENCE_DIRECTORY = "backend/var/gardener/plan";
// What an Actions runner shows as a warning when its machine runtime was not prepared. It goes to stderr: stdout is
// the step's outputs file.
const UNPREPARED_WARNING = "::warning title=Task Performance::Machine API runtime was not prepared";

async function runGardenerPlan(root: string, signal: AbortSignal): Promise<number> {
  // The one clock read of the run: the instant it started, and the UTC day that instant falls on.
  const started_at = new Date().toISOString();
  const { server, settings, environment, tailMs } = await (async () => {
    try {
      const [server, settings] = await Promise.all([loadHonoSettings(root, "gardener"), readGardenerServiceSettings(root)]);
      const environment = await readGardenerPlanEnvironment(process.env, settings.max_event_bytes);
      // A measured plan also starts, and waits for, the machine listener.
      const tailMs = environment.control === null ? 0 : await readControlMeasurementTailMs(root);
      return { server, settings, environment, tailMs };
    } catch (error) {
      throw error instanceof GardenerTaskError ? error : new GardenerTaskError("INPUT", error);
    }
  })();
  if (environment.unprepared) process.stderr.write(`${UNPREPARED_WARNING}\n`);
  const reply = await superviseGardenerTask({
    root, settings, signal,
    startup: {
      group: "gardener", role: "plan", server, directory: EVIDENCE_DIRECTORY, revision: environment.revision,
      today: started_at.slice(0, 10), writesAllowed: false, control: environment.control,
      run: { run_id: environment.run_id, attempt: environment.attempt, started_at, context: createRootContext() },
    },
    route: "plan-gardener-shards", body: environment.command, result: PlanGardenerShardsResultSchema,
    timeoutMs: settings.plan_timeout_ms + tailMs,
  });
  if (reply.status === "refused") {
    const report = reportGardenerRefusal(reply);
    process.stderr.write(`${report.line}\n`);
    return report.exitCode;
  }
  // The workflow appends stdout to its step outputs, so nothing but these four lines goes there.
  process.stdout.write(`${formatGardenerPlanOutputs(reply.plan, reply.history_allowed).join("\n")}\n`);
  return 0;
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const root = await realpath(process.cwd());
  try {
    process.exitCode = await runGardenerPlan(root, controller.signal);
  } catch (error) {
    const report = reportGardenerFailure(error, root, controller.signal.aborted);
    process.stderr.write(`${report.line}\n`);
    process.exitCode = report.exitCode;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
