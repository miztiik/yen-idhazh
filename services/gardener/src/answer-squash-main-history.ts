/** Squash main's history on the data root once, measured when the runner can be, and say how it ended. */
import { join } from "node:path";
import { createGitDiagnosticsSink, GIT_DIAGNOSTICS_FILE } from "./create-git-diagnostics-sink";
import { createConfigRefusal, createGardenerRefusal, createUnconfirmedRefusal, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { SquashMainHistoryRequestSchema, SquashMainHistoryResultSchema } from "./declare-squash-main-history";
import type { RewriteOutcome } from "./declare-squash-main-history";
import { HISTORY_CONTROL_BUNDLE } from "./name-history-control-bundle";
import { HistoryPushUnconfirmed } from "./push-main-history";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { readHistoryPolicy } from "./read-history-policy";
import { recordSquashCheckpoint } from "./record-squash-checkpoint";
import { recordSquashRow } from "./record-squash-row";
import { HistoryRootRefused, resolveHistoryRoot } from "./resolve-history-root";
import { HistoryGitFailure } from "./run-history-git";
import { runMeasuredControlTask } from "./run-measured-control-task";
import { squashMainHistory } from "./squash-main-history";

// An ending in which the squash did not happen. It is thrown out of the measured work, so its row records an error,
// and caught outside it, so the reply still says which ending it was.
class HistoryNotCompleted extends Error {
  constructor(readonly outcome: RewriteOutcome) {
    super(`history ${outcome.status}`);
    this.name = "HistoryNotCompleted";
  }
}

const NOT_COMPLETED: ReadonlySet<RewriteOutcome["status"]> = new Set(["pushes-exhausted", "refused", "git-failed"]);

export const squashMainHistoryRoute: GardenerRouteImplementation = {
  request: SquashMainHistoryRequestSchema,
  result: SquashMainHistoryResultSchema,
  longRunning: true,
  async answer(body, { root, startup, signal, holdOpen }) {
    // Served to the history-rewrite role alone, the one startup that may force-push.
    if (startup.role !== "history-rewrite") throw new Error("The rewrite is served to the history-rewrite role only");
    if (!SquashMainHistoryRequestSchema.safeParse(body).success) return createGardenerRefusal("INPUT");
    // A rewrite sends nothing until it ends, which can be minutes past the listener's idle timeout.
    holdOpen();

    // Stopped by the request's signal and not by the measurement's: a measurement that fails never changes the answer.
    const rewrite = async (): Promise<RewriteOutcome> => {
      // The owner judged the data root before this process started; the process that rewrites it judges it again.
      const dataRoot = await resolveHistoryRoot(root, startup.history_root);
      const policy = await readHistoryPolicy(dataRoot);
      const { max_diagnostic_bytes: maxBytes } = await readGardenerServiceSettings(root);
      let outcome: RewriteOutcome;
      try {
        outcome = await squashMainHistory({
          repo: dataRoot, policy, today: startup.today, recordRun: recordSquashCheckpoint, signal,
          // The row is filed where the code root's ledger registry places it, under the wake's run id.
          recordRow: ({ repo, today, policy: live }, pass) => recordSquashRow({
            repoRoot: repo, configRoot: join(root, "config"),
            identity: { run_id: startup.run_id, attempt: startup.run.attempt, shard: 0, revision: startup.revision, today },
          }, live, pass),
          writeGitDiagnostic: createGitDiagnosticsSink(join(root, startup.directory, GIT_DIAGNOSTICS_FILE), maxBytes),
        });
      } catch (error) {
        if (!(error instanceof HistoryGitFailure)) throw error;
        outcome = { status: "git-failed", command: error.subcommand, exit_code: error.exitCode };
      }
      if (NOT_COMPLETED.has(outcome.status)) throw new HistoryNotCompleted(outcome);
      return outcome;
    };

    const reply = (result: RewriteOutcome) => SquashMainHistoryResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "ran", result });
    try {
      return reply(startup.control === null ? await rewrite() : await runMeasuredControlTask({
        root, startup, control: startup.control, job: "history", operation: "squash-main-history", signal,
        bundleRoot: join(root, HISTORY_CONTROL_BUNDLE), linkKeptOpening: true, work: rewrite,
      }));
    } catch (error) {
      if (error instanceof HistoryNotCompleted) return reply(error.outcome);
      // Whether the candidate landed is unknown, so it is named and nothing is claimed.
      if (error instanceof HistoryPushUnconfirmed) return createUnconfirmedRefusal(error.candidate);
      if (error instanceof HistoryRootRefused) return createGardenerRefusal("INPUT");
      if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
      // The owner stopped waiting, and the rewrite started no further pass or push.
      if (signal.aborted) return createGardenerRefusal("CANCELLED");
      throw error;
    }
  },
};
