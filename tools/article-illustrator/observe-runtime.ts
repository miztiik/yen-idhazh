/** Reduce native diagnostics to bounded, publishable process evidence without retaining raw lines. */
import { readFile } from "node:fs/promises";
import { constants } from "node:os";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { generationProgressSchema, workerEvidenceSchema } from "./declare-batch";
import type { GenerationEvidence, WorkerEvidence } from "./declare-batch";

export function newWorkerEvidence(): WorkerEvidence {
  return { readyMs: null, tensorLoads: 0, mappedFiles: 0, peakResidentBytes: null, exit: null };
}

export function observeNativeLine(line: string, evidence: WorkerEvidence): void {
  const clean = Bun.stripANSI(line);
  if (/^\[[IVD]\]\s+mmap: mapped '[^'\r\n]+' for \S+ --- model_loader\.cpp:\d+$/.test(clean)) {
    evidence.mappedFiles++;
  }
  if (/^\[[IVD]\]\s+loading tensors completed, taking [\d.]+s \(read: [\d.]+s, memcpy: [\d.]+s, convert: [\d.]+s, copy_to_backend: [\d.]+s\) --- model_loader\.cpp:\d+$/.test(clean)) {
    evidence.tensorLoads++;
  }
}

export function watchNativeOutput(stream: AsyncIterable<Uint8Array>, evidence: WorkerEvidence) {
  return new Promise<void>((resolve, reject) => {
    const lines = createInterface({ input: Readable.from(stream), crlfDelay: Infinity });
    lines.on("line", line => observeNativeLine(line, evidence));
    lines.once("error", reject);
    lines.once("close", resolve);
  });
}

export async function observeResidentMemory(pid: number, evidence: WorkerEvidence): Promise<void> {
  if (process.platform !== "linux") return;
  const status = await readFile(`/proc/${pid}/status`, "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ESRCH")) return "";
    throw error;
  });
  const peak = /^VmHWM:\s+(\d+) kB$/m.exec(status)?.[1];
  if (peak) evidence.peakResidentBytes = Math.max(evidence.peakResidentBytes ?? 0, Number(peak) * 1024);
}

export function runtimeExit(code: number | null, signal: string | number | null, expected: boolean): WorkerEvidence["exit"] {
  const name = typeof signal === "number"
    ? Object.entries(constants.signals).find(([, number]) => number === signal)?.[0] : signal;
  const allowed = workerEvidenceSchema.shape.exit.unwrap().shape.signal.safeParse(name);
  return { code, signal: allowed.success ? allowed.data : "other", expected };
}

export function useProgress(evidence: GenerationEvidence, raw: {
  stage: string; completed?: number | null | undefined; total?: number | null | undefined; stage_elapsed_ms?: number | undefined;
}) {
  const stage = generationProgressSchema.shape.stage.safeParse(raw.stage);
  const progress = {
    stage: stage.success ? stage.data : "other" as const,
    completed: raw.completed ?? null, total: raw.total ?? null, stageMs: raw.stage_elapsed_ms ?? null,
  };
  if (progress.stage !== "other" || evidence.progress === null) evidence.progress = progress;
}
