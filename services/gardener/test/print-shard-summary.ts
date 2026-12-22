/** What does the TypeScript summary renderer print for each shard a Python test describes, for the Python parity test to compare with the Python summary's? */
import { ShardPublishedDataSchema, TaskFinishedDataSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { renderShardSummary } from "../src/render-shard-summary";
import { summarizeFinishedTask } from "../src/summarize-finished-task";

// Run by backend/tests/gardener/test_run_summary_typescript_parity.py, and deleted with it when the Python summary is.
// A case is the JSON the Python models dump for a shard's last event and for each task's finished event.
const Cases = z.array(z.strictObject({ shard: z.record(z.string(), z.unknown()), finished: z.array(z.record(z.string(), z.unknown())) }));

const pages = Cases.parse(JSON.parse(await Bun.stdin.text())).map(({ shard, finished }) => renderShardSummary(
  ShardPublishedDataSchema.parse({ severity: "info", ...shard }),
  finished.map(each => summarizeFinishedTask(TaskFinishedDataSchema.parse({ severity: "info", ...each }))),
));
process.stdout.write(JSON.stringify(pages));
