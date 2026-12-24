/** Which pass does a committed compaction declaration make over the checkout a Python test names on standard input? */
import { z } from "zod";
import { plantCommittedConfig, runCommittedTask } from "./build-committed-task-run";

const CaseSchema = z.strictObject({
  root: z.string(),
  task: z.string(),
  today: z.string(),
  period_range: z.tuple([z.string(), z.string()]).nullable(),
  changes: z.record(z.string(), z.unknown()),
});

const item = CaseSchema.parse(JSON.parse(await Bun.stdin.text()));
await plantCommittedConfig(item.root);
const { pass } = await runCommittedTask(item.task, item.root, {
  today: item.today,
  changes: item.changes,
  ...(item.period_range === null ? {} : { periodRange: item.period_range }),
});
process.stdout.write(JSON.stringify(pass));
