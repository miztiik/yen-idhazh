/** How much resident memory belongs to the Python processes visible to this runner? */
import { opendirSync } from "node:fs";
import { readProcFile } from "../probe/proc-reader";
import type { ProbeContext } from "../probe/proc-reader";
import { readProcessMemory } from "../task-profile/process-memory";
import { readProcessIdentity } from "../task-profile/process-stat";

export function inspectPythonMemory(
  context: ProbeContext, maxBytes: number, maxEntries: number, scratch: Buffer,
): { processes: number; vmrss_kb: number; vmhwm_kb: number } | null {
  if ((context.platform ?? process.platform) !== "linux") return null;
  let directory: ReturnType<typeof opendirSync>;
  try { directory = opendirSync(context.procRoot ?? "/proc"); }
  catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" || code === "EPERM") return null;
    throw error;
  }
  const summary = { processes: 0, vmrss_kb: 0, vmhwm_kb: 0 };
  try {
    for (let seen = 0;; seen++) {
      const entry = directory.readSync();
      if (entry === null) return summary;
      if (seen >= maxEntries) return null; // No partial process count.
      if (!/^[1-9]\d*$/.test(entry.name)) continue;
      const pid = Number(entry.name);
      if (!Number.isSafeInteger(pid)) continue;
      const pin = readProcessIdentity(pid, maxBytes, context, scratch);
      if (pin.value === null) continue;
      const comm = readProcFile(`${pid}/comm`, maxBytes, context, scratch).value?.trim();
      if (comm === undefined || !comm.startsWith("python")) continue;
      const { rss, hwm_lifetime } = readProcessMemory(pin.value, maxBytes, context, scratch).memory_kb;
      if (rss === null) continue;
      summary.processes++;
      summary.vmrss_kb += rss;
      summary.vmhwm_kb += hwm_lifetime || rss;
    }
  } finally { directory.closeSync(); }
}
