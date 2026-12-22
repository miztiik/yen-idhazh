/** What does each retention task take over a tree the Python parity test built, as one JSON object a case? */
import { z } from "zod";
import { plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";

// Run by backend/tests/gardener/test_retention_tasks_typescript_parity.py, and deleted with it when the Python tasks are.
const CasesSchema = z.array(z.strictObject({
  name: z.string(),
  task: z.string(),
  root: z.string(),
  today: z.string(),
  wake: z.boolean(),
  period_range: z.tuple([z.string(), z.string()]).nullable(),
  changes: z.record(z.string(), z.json()),
}));

const cases = CasesSchema.parse(JSON.parse(await Bun.stdin.text()));
const results = [];
for (const item of cases) {
  // The visual-prune task reads the ledger registry and writer settings from the checkout's own config.
  await plantCommittedConfig(item.root);
  try {
    const { pass } = await runCommittedTask(item.task, item.root, {
      today: item.today, wake: item.wake, changes: item.changes, ...(item.period_range === null ? {} : { periodRange: item.period_range }),
    });
    results.push({ name: item.name, pass });
  } catch (error) {
    results.push({ name: item.name, error: error instanceof Error ? error.name : "unknown" });
  }
}
process.stdout.write(JSON.stringify(results));
