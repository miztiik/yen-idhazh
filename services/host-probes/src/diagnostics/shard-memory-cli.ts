/** Which trusted launcher inputs own the private shard memory command? */
import { join } from "node:path";
import { z } from "zod";
import type { ProbeConfig } from "../config";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { readLinuxFile } from "../probe/proc-reader";
import { finishShardMemory, recordShardMemory } from "./shard-memory";

// Private counterpart of ModelServerPin, not an operator-supplied PID or path.
const ModelServerPinSchema = z.strictObject({
  version: z.literal("2026-11-26"), pid: z.int().positive(), start_ticks: z.int().nonnegative(), started_at: z.iso.datetime(),
});
export function readModelServerPin(root: string, maxBytes: number) {
  const pin = readLinuxFile(join(root, "llama-server.pin.json"), maxBytes);
  if (pin.value === null) throw new Error("Model server launch pin unavailable");
  const { pid, start_ticks, started_at } = ModelServerPinSchema.parse(JSON.parse(pin.value));
  return { pid, start_ticks: String(start_ticks), started_at };
}

export async function runShardMemory(
  command: "sample" | "finish", config: ProbeConfig, root = process.cwd(), environment = process.env,
  signal?: AbortSignal,
): Promise<void> {
  const settings = await loadTaskPerformanceSettings(new URL("../../../../config/idhazh.json", import.meta.url));
  if (!resolveTaskMemory(environment.MEMORY_PROFILING, settings)) {
    console.error("Shard memory diagnostics configured off");
    return;
  }
  if (command === "sample") {
    const { pid, start_ticks } = readModelServerPin(root, config.max_proc_bytes);
    await recordShardMemory(config, { root, ...(signal === undefined ? {} : { signal }) }, { pid, start_ticks });
  } else {
    const receipt = await finishShardMemory(config, { root });
    // Keep individual process readings in the named private artifact, not the job log.
    if (receipt === null) console.error("Shard memory sampler unavailable");
    else console.error(JSON.stringify({ event: "shard_memory_completed", ...receipt }));
  }
}
