/** Measure throttling over this process's drawn-pair interval, excluding canaries. */
import { open } from "node:fs/promises";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";

const MAX_KERNEL_BYTES = 4096;
async function kernelText(path: string) {
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(MAX_KERNEL_BYTES + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead > MAX_KERNEL_BYTES) throw new Error("Kernel CPU evidence exceeded its byte bound");
    return { stat: await file.stat(), text: bytes.subarray(0, bytesRead).toString("utf8") };
  } finally { await file.close(); }
}

async function observe() {
  if (process.platform !== "linux") return null;
  try {
    const { text: membership } = await kernelText("/proc/self/cgroup");
    const group = membership.split("\n").find(line => line.startsWith("0::"))?.slice(3);
    if (group === undefined || !group.startsWith("/") || group.split("/").includes("..")) return null;
    const { stat, text } = await kernelText(`/sys/fs/cgroup${group.replace(/\/$/, "")}/cpu.stat`);
    const one = (field: string) => {
      const lines = text.split("\n").filter(line => line.startsWith(`${field} `));
      if (lines.length === 0) return null;
      const value = lines[0]!.slice(field.length + 1);
      if (lines.length !== 1 || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error("Kernel CPU evidence counter is not a single integer");
      }
      return Number(value);
    };
    const count = one("nr_throttled");
    const usec = one("throttled_usec");
    return count === null || usec === null ? null : { dev: stat.dev, ino: stat.ino, count, usec };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      writeEventLine({ event: "similarity_throttle_unavailable" });
    }
    return null;
  }
}

export async function beginDrawReading() {
  const opening = await observe();
  const started = performance.now();
  return async (judged: number) => {
    const seconds = (performance.now() - started) / 1000;
    const closing = opening === null ? null : await observe();
    const usable = opening !== null && closing !== null && opening.dev === closing.dev && opening.ino === closing.ino
      && opening.count <= closing.count && opening.usec <= closing.usec;
    return {
      drawn_pairs_per_minute: seconds > 0 ? judged * 60 / seconds : null,
      cgroup_nr_throttled: usable ? closing.count - opening.count : null,
      cgroup_throttled_usec: usable ? closing.usec - opening.usec : null,
    };
  };
}
