import fs from "node:fs";
import { execSync } from "node:child_process";
import { readOwnedModelMemory } from "./read-owned-model-memory.js";
import type { SwapActivityMetrics } from "./contracts/system-telemetry.schema.js";
import type { ModelRuntime } from "../../services/summary-generator/src/config/load-model-runtime.js";

export function getVmstatSwap(): { pswpin: number; pswpout: number } {
  try {
    const vmstat = fs.readFileSync("/proc/vmstat", "utf8");
    let pswpin = 0;
    let pswpout = 0;
    for (const line of vmstat.split("\n")) {
      if (line.startsWith("pswpin ")) pswpin = parseInt(line.split(/\s+/)[1], 10);
      if (line.startsWith("pswpout ")) pswpout = parseInt(line.split(/\s+/)[1], 10);
    }
    return { pswpin, pswpout };
  } catch {
    return { pswpin: 0, pswpout: 0 };
  }
}

export function getMemorySnapshot(pin: ModelRuntime["model_process"]) {
  let swappiness = -1;
  try {
    swappiness = parseInt(fs.readFileSync("/proc/sys/vm/swappiness", "utf8").trim(), 10);
  } catch {}

  let swapTotal = 0;
  let swapFree = 0;
  try {
    const meminfo = fs.readFileSync("/proc/meminfo", "utf8");
    for (const line of meminfo.split("\n")) {
      if (line.startsWith("SwapTotal:")) swapTotal = parseInt(line.split(/\s+/)[1], 10) / 1024;
      if (line.startsWith("SwapFree:")) swapFree = parseInt(line.split(/\s+/)[1], 10) / 1024;
    }
  } catch {}

  return {
    swappiness,
    process: readOwnedModelMemory(pin),
    systemSwapUsedMb: Math.round(swapTotal - swapFree),
    systemSwapTotalMb: Math.round(swapTotal),
  };
}

export function detectL3Cache(): string {
  try {
    const cacheDir = "/sys/devices/system/cpu/cpu0/cache";
    if (fs.existsSync(cacheDir)) {
      for (const idx of fs.readdirSync(cacheDir)) {
        const levelPath = `${cacheDir}/${idx}/level`;
        if (fs.existsSync(levelPath) && fs.readFileSync(levelPath, "utf8").trim() === "3") {
          const raw = fs.readFileSync(`${cacheDir}/${idx}/size`, "utf8").trim();
          let bytes = 0;
          if (raw.endsWith("K")) bytes = parseInt(raw, 10) * 1024;
          else if (raw.endsWith("M")) bytes = parseInt(raw, 10) * 1024 * 1024;
          else bytes = parseInt(raw, 10);
          return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} bytes)`;
        }
      }
    }
  } catch {}

  try {
    const out = execSync("lscpu", { encoding: "utf8" });
    const match = out.match(/L3 cache:\s*(.+)$/m);
    if (match) return match[1].trim();
  } catch {}

  return "Unknown";
}

export function finalizeSwapMetrics(
  pin: ModelRuntime["model_process"],
  initialPeakSwap: number | null,
  vmstatStart: { pswpin: number; pswpout: number },
): SwapActivityMetrics {
  const finalSnap = getMemorySnapshot(pin);
  const memory = finalSnap.process;
  const peakServerSwap = memory === null ? 0 : Math.max(initialPeakSwap ?? memory.vmSwapMb, memory.vmSwapMb);
  const vmstatEnd = getVmstatSwap();

  const swapOutPages = Math.max(0, vmstatEnd.pswpout - vmstatStart.pswpout);
  const swapInPages = Math.max(0, vmstatEnd.pswpin - vmstatStart.pswpin);

  return {
    swappiness: finalSnap.swappiness,
    server_pid: memory?.pid ?? null,
    server_vm_rss_mb: memory?.vmRssMb ?? 0,
    peak_server_swap_mb: peakServerSwap,
    final_server_swap_mb: memory?.vmSwapMb ?? 0,
    system_swap_used_mb: finalSnap.systemSwapUsedMb,
    system_swap_total_mb: finalSnap.systemSwapTotalMb,
    swap_bytes_written_mb: Number(((swapOutPages * 4) / 1024).toFixed(2)),
    swap_bytes_read_mb: Number(((swapInPages * 4) / 1024).toFixed(2)),
  };
}