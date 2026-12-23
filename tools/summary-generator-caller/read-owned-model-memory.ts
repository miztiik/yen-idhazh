/** Read private model memory only while the owner-supplied Linux process identity still matches. */
import { readFileSync } from "node:fs";
import { ProbeConfigSchema } from "../../services/host-probes/src/config";
import { readProcFile } from "../../services/host-probes/src/probe/proc-reader";
import { readPinnedProcess } from "../../services/host-probes/src/task-profile/process-stat";
import type { ModelRuntime } from "../../services/summary-generator/src/config/load-model-runtime.js";

let scratch: Buffer | undefined;

export function readOwnedModelMemory(pin?: ModelRuntime["model_process"]) {
  if (pin === undefined || process.platform !== "linux") return null;
  scratch ??= Buffer.alloc(1 + ProbeConfigSchema.shape.max_proc_bytes.parse(
    JSON.parse(readFileSync(new URL("../../config/host-probes.json", import.meta.url), "utf8")).max_proc_bytes,
  ));
  const maxProcBytes = scratch.length - 1;
  try {
    if (readPinnedProcess(pin, maxProcBytes, {}, scratch).value === null) return null;
    const status = readProcFile(`${pin.pid}/status`, maxProcBytes, {}, scratch).value;
    if (status === null || readPinnedProcess(pin, maxProcBytes, {}, scratch).value === null) return null;
    const rss = /^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1];
    const swap = /^VmSwap:\s+(\d+) kB$/mu.exec(status)?.[1];
    if (rss === undefined || swap === undefined) return null;
    return { pid: pin.pid, vmRssMb: Math.round(Number(rss) / 1024), vmSwapMb: Math.round(Number(swap) / 1024) };
  } catch {
    return null;
  }
}
