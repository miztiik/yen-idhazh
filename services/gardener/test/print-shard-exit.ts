/** What exit code, meaning and log level does the TypeScript owner give each way a shard can end, for the Python parity test to compare with the Python publisher's? */
import { z } from "zod";
import { SHARD_EXIT_MEANS, exitCodeOf, severityOf } from "../src/declare-shard-exit";
import { buildFailedTaskSummary, buildTaskSummary } from "./build-shard-reply";

// Run by backend/tests/gardener/test_shard_exit_typescript_parity.py, and deleted with it when the Python publisher is.
const Cases = z.array(z.strictObject({
  landing: z.enum(["landed", "already-on-main", "stale", "lost", "refused"]).nullable(),
  stopped_because: z.enum(["listing-failed", "check-refused", "crashed"]).nullable(),
  failed: z.boolean(),
  over_budget: z.boolean(),
}));

const answers = Cases.parse(JSON.parse(await Bun.stdin.text())).map(({ landing, stopped_because, failed, over_budget }) => {
  const exit_code = exitCodeOf({
    landing, stopped_because, over_budget, finished: [buildTaskSummary("first"), failed ? buildFailedTaskSummary("second") : buildTaskSummary("second")],
  });
  return { exit_code, means: SHARD_EXIT_MEANS[exit_code], severity: severityOf({ landing }, exit_code) };
});
process.stdout.write(JSON.stringify(answers));
