/** Return exact native receipts to the offline workflow publisher oracles. */
import { z } from "zod";
import { RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceRequestSchema } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings, TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import { mountTaskPerformance } from "../src/api/mount-task-performance";
import { loadConfig } from "../src/config";

const batches = z.array(z.strictObject({
  state: z.string(), execution: TaskPerformanceExecutionSchema,
  requests: z.array(RecordTaskPerformanceRequestSchema),
})).parse(JSON.parse(await Bun.stdin.text()));
const settings = await loadTaskPerformanceSettings(new URL("../../../config/idhazh.json", import.meta.url));
const registryPath = new URL("../../../config/ledgers.json", import.meta.url);
const config = await loadConfig();
for (const { state, execution, requests } of batches) {
  const handler = mountTaskPerformance(config.max_request_body_bytes, {
    outputRoot: state, execution, settings, registryPath,
  });
  try {
    for (const input of requests) {
      const reply = await handler.fetch(new Request(`http://localhost${RECORD_TASK_PERFORMANCE_PATH}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      }));
      if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
      console.log(await reply.text());
    }
  } finally {
    await handler.close();
  }
}
