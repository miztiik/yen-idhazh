/** What does the telemetry-aggregate task report over each census the Python parity test built, as one JSON object a case? */
import { z } from "zod";
import { plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";

// Run by backend/tests/gardener/test_telemetry_aggregate_typescript_parity.py, and deleted with it when the Python task is.
const CasesSchema = z.array(z.strictObject({
  name: z.string(),
  root: z.string(),
  today: z.string(),
  wake: z.boolean(),
  period_range: z.tuple([z.string(), z.string()]).nullable(),
  changes: z.record(z.string(), z.json()),
  // How many passes run one after the other over the same tree: a second pass must find the first one's summaries.
  passes: z.int().min(1),
}));

const TASK = "telemetry-aggregate";
const cases = CasesSchema.parse(JSON.parse(await Bun.stdin.text()));
const results = [];
for (const item of cases) {
  // The task reads the ledger registry and the writer settings from the checkout's own config.
  await plantCommittedConfig(item.root);
  const passes = [];
  try {
    for (let count = 0; count < item.passes; count += 1) {
      const { pass } = await runCommittedTask(TASK, item.root, {
        today: item.today, wake: item.wake, changes: item.changes, ...(item.period_range === null ? {} : { periodRange: item.period_range }),
      });
      passes.push(pass);
    }
    results.push({ name: item.name, passes });
  } catch (error) {
    results.push({ name: item.name, error: error instanceof Error ? error.name : "unknown" });
  }
}
process.stdout.write(JSON.stringify(results));
