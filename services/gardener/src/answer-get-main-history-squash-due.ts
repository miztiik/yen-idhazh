/** Is the squash of main's history due on the data root this process reads, and is the checking measured? */
import { join } from "node:path";
import { createConfigRefusal, createGardenerRefusal, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { GetMainHistorySquashDueResultSchema } from "./declare-get-main-history-squash-due";
import { getMainHistorySquashDue } from "./get-main-history-squash-due";
import { HISTORY_CONTROL_BUNDLE } from "./name-history-control-bundle";
import { readUtcDay } from "./read-utc-day";
import { HistoryRootRefused, resolveHistoryRoot } from "./resolve-history-root";
import { runMeasuredControlTask } from "./run-measured-control-task";

export const getMainHistorySquashDueRoute: GardenerRouteImplementation = {
  result: GetMainHistorySquashDueResultSchema,
  longRunning: true,
  async answer(_body, { root, startup, signal, holdOpen }) {
    // Served to the history-check role alone, which is the one startup that names a data root and a manual force.
    if (startup.role !== "history-check") throw new Error("The due check is served to the history-check role only");
    // A measured check also waits for the machine listener, which can outlast the listener's idle timeout; the client
    // would then send the command again and be refused. The owner's own clock still bounds it.
    if (startup.control !== null) holdOpen();
    // The check itself, which a refusal ends by throwing: a measured run records that as the task's own error.
    const check = async () => {
      // The owner judged the data root before this process started; the process that reads it judges it again.
      const dataRoot = await resolveHistoryRoot(root, startup.history_root);
      const today = readUtcDay(startup.today);
      if (today === null) throw new RangeError("the startup names no day this program can spell");
      return getMainHistorySquashDue({ repo: dataRoot, force: startup.force, now: () => today });
    };
    try {
      const due = startup.control === null ? await check() : await runMeasuredControlTask({
        root, startup, control: startup.control, job: "history", operation: "check-history-eligibility", signal,
        bundleRoot: join(root, HISTORY_CONTROL_BUNDLE), work: check,
      });
      return GetMainHistorySquashDueResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "checked", ...due });
    } catch (error) {
      if (error instanceof HistoryRootRefused) return createGardenerRefusal("INPUT");
      // The refusal names the file and the closed rule the reader found, and nothing else it read.
      if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
      throw error;
    }
  },
};
