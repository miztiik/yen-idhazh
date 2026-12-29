/** What does the runner's environment tell the history job's owners? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { GardenerTaskError } from "./capture-gardener-failure";
import { readGardenerControlRun } from "./read-gardener-control-run";
import type { GardenerControlRun } from "./read-gardener-control-run";
import { MANUAL_DISPATCH_EVENT } from "./read-gardener-dispatch";
import { readGardenerWakeRunId } from "./read-gardener-wake-run-id";
import { readRepository } from "./read-repository-slug";
import { readRunAttempt } from "./read-run-attempt";
import { daysBetween, formatUtcDay, readUtcDay } from "./read-utc-day";

// The manual force input as a workflow passes it, empty on a schedule. Anything else is refused, not read as no.
const ForceSchema = z.enum(["", "true", "false"]);

// The one place a rewrite may run: the history job of the committed Gardener workflow on main, woken by its schedule
// or by hand. Named here and not configured, so that no config edit can widen what may force-push main.
const HISTORY_JOB = "history";
const HISTORY_EVENTS: ReadonlySet<string> = new Set(["schedule", MANUAL_DISPATCH_EVENT]);
const HISTORY_GIT_REF = "refs/heads/main";
const HISTORY_WORKFLOW = ".github/workflows/idhazh-gardener.yml";

type GardenerHistoryRun = {
  readonly revision: string;
  readonly run_id: string;
  readonly attempt: number;
} & GardenerControlRun;

export type GardenerHistoryCheckEnvironment = GardenerHistoryRun & { readonly force: boolean };

export type GardenerHistoryRewriteEnvironment = GardenerHistoryRun & {
  readonly today: string;
  // The wake's run id, which the squash's row is filed under.
  readonly wake_run_id: string;
};

// What both owners read the same way. A local run has no run identity and takes `local` and attempt 1; the revision
// is always required.
function readHistoryRun(env: Readonly<Record<string, string | undefined>>): GardenerHistoryRun {
  const run_id = ServerRunSchema.shape.run_id.parse(env.GITHUB_RUN_ID ?? "local");
  return {
    revision: CommitShaSchema.parse(env.GITHUB_SHA),
    run_id,
    attempt: readRunAttempt(env.GITHUB_RUN_ATTEMPT),
    ...readGardenerControlRun(env, run_id),
  };
}

/**
 * Read the runner's variables once, for the due check. The check writes nothing, so any job may run it, a person's
 * machine included. Anything wrong is INPUT, with the reason left out so no variable's text reaches a log.
 */
export function readGardenerHistoryCheckEnvironment(env: Readonly<Record<string, string | undefined>>): GardenerHistoryCheckEnvironment {
  try {
    return { ...readHistoryRun(env), force: ForceSchema.parse(env.FORCE ?? "") === "true" };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}

// A guard against running the rewrite somewhere by accident, not a security boundary: every variable is the
// runner's own, and each is compared as the exact text Actions writes.
function requireHistoryJob(env: Readonly<Record<string, string | undefined>>): void {
  const workflow = `${readRepository(env)}/${HISTORY_WORKFLOW}@${HISTORY_GIT_REF}`;
  if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_JOB !== HISTORY_JOB || !HISTORY_EVENTS.has(env.GITHUB_EVENT_NAME ?? "")
    || env.GITHUB_REF !== HISTORY_GIT_REF || env.GITHUB_WORKFLOW_REF !== workflow) {
    throw new Error("A rewrite runs only in the history job of the committed Gardener workflow on main");
  }
}

// TODAY is the day the due check printed, and it sets the cut: a day far from this clock's would collapse more
// history than the declaration asked for. One day either side covers a job that crosses midnight.
function readCutDay(text: string | undefined, clockDay: string): string {
  const day = readUtcDay(text ?? "");
  const clock = readUtcDay(clockDay);
  if (day === null || clock === null || Math.abs(daysBetween(clock, day)) > 1) throw new Error("TODAY is not a UTC day within a day of this clock");
  return formatUtcDay(day);
}

/**
 * Read the runner's variables once, for the rewrite, the one run that force-pushes: it must be the history job of the
 * committed workflow, and `TODAY` must be within a day of `clockDay`, the day this process started. Anything wrong is
 * INPUT before a child starts, with the reason left out so no variable's text reaches a log.
 */
export function readGardenerHistoryRewriteEnvironment(env: Readonly<Record<string, string | undefined>>, clockDay: string): GardenerHistoryRewriteEnvironment {
  try {
    requireHistoryJob(env);
    const run = readHistoryRun(env);
    const today = readCutDay(env.TODAY, clockDay);
    const wake_run_id = readGardenerWakeRunId(env.RUN_ID || `${today}-${run.run_id}`, run.run_id);
    return { ...run, today, wake_run_id };
  } catch (error) {
    throw new GardenerTaskError("INPUT", error);
  }
}
