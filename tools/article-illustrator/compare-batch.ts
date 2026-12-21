/** Run the frozen inputs on the configured workers and account for every planned output. */
import { availableParallelism, cpus, freemem, totalmem } from "node:os";
import { IllustratorError, noGeneration, sha256 } from "./declare-batch";
import type { FrozenBatch, IssueCode, ModelId, SlotReceipt, StoryTask, WorkerHost } from "./declare-batch";
import { GenerationError, InvalidImageError, startImageWorker } from "./call-image-runtime";
import type { ImageWorker } from "./call-image-runtime";
import { getModel } from "./load-settings";
import type { Settings } from "./load-settings";
import { newWorkerEvidence } from "./observe-runtime";
import { verifyAssets } from "./verify-assets";

export type BatchResult = {
  receipts: SlotReceipt[];
  host: WorkerHost;
  notes: string[];
};

function resultIdentity(batch: FrozenBatch, task: StoryTask, model: ModelId) {
  return {
    runId: batch.runId, ordinal: task.ordinal, itemId: task.itemId, model, promptHash: null, ...noGeneration,
  };
}

function notRun(batch: FrozenBatch, task: StoryTask, model: ModelId, reason: IssueCode): SlotReceipt {
  return { ...resultIdentity(batch, task, model), state: "not-run", reason: task.treatment === "held" ? "editorial-hold" : reason };
}

export function collectPairs(batch: FrozenBatch, receipts: readonly SlotReceipt[], modelIds: readonly ModelId[]) {
  const byOrdinal = new Map(batch.tasks.map(task => [task.ordinal, task]));
  const slots = new Map<string, SlotReceipt>();
  for (const receipt of receipts) {
    const task = byOrdinal.get(receipt.ordinal);
    const key = `${receipt.ordinal}:${receipt.model}`;
    if (!task || task.itemId !== receipt.itemId || !modelIds.includes(receipt.model) || batch.runId !== receipt.runId || slots.has(key) ||
        (receipt.promptHash !== null && receipt.promptHash !== task.prompt?.sha256) ||
        (receipt.state === "generated" && (receipt.promptHash === null || task.prompt === null ||
          receipt.image.sha256 !== sha256(receipt.image.png)))) {
      throw new IllustratorError("Image receipt does not match its planned story/model slot.");
    }
    slots.set(key, receipt);
  }
  return batch.tasks.map(task => ({
    task,
    slots: modelIds.map(model => slots.get(`${task.ordinal}:${model}`) ?? notRun(batch, task, model, "worker-unavailable")),
  }));
}

export function hasSamplingOverlap(pairs: ReturnType<typeof collectPairs>, resolutionMs: number): boolean {
  return pairs.some(({ slots }) => {
    const windows = slots.flatMap(slot => slot.sampling === null ? [] : [slot.sampling]);
    return windows.length === slots.length && windows.length >= 2 &&
      Math.min(...windows.map(window => window.last)) - Math.max(...windows.map(window => window.first)) >= resolutionMs;
  });
}

export async function compareBatch(
  batch: FrozenBatch, settings: Settings,
  options: { assetsRoot: string; runDir: string; signal?: AbortSignal; model?: ModelId },
): Promise<BatchResult> {
  const activeModels = options.model === undefined ? Object.keys(settings.models) : [options.model];
  const observed = freemem();
  const host: WorkerHost = {
    cpu: cpus()[0]?.model ?? "Not reported",
    totalBytes: totalmem(),
    initialFreeBytes: observed,
    minimumFreeBytes: observed,
    threads: Math.max(1, Math.floor(availableParallelism() / activeModels.length)),
    runtime: null,
  };
  const notes: string[] = [];
  const refused = (reason: IssueCode): BatchResult => ({
    receipts: batch.tasks.flatMap(task => activeModels.map(model => notRun(batch, task, model, reason))),
    host, notes,
  });
  if (batch.tasks.every(task => task.prompt === null)) return refused("editorial-hold");
  if (options.signal?.aborted) return refused("interrupted");
  let files;
  try {
    files = await verifyAssets(options.assetsRoot, settings, activeModels);
  } catch (error) {
    if (!(error instanceof IllustratorError)) throw error;
    notes.push(error.message);
    return refused("assets-unavailable");
  }
  const signal = options.signal ?? new AbortController().signal;
  const observeMemory = () => {
    host.minimumFreeBytes = Math.min(host.minimumFreeBytes, freemem());
  };
  observeMemory();
  const monitor = setInterval(observeMemory, settings.limits.poll_ms);
  const workers = new Map<ModelId, ImageWorker>();
  const receipts: SlotReceipt[] = [];
  try {
    await Promise.all(activeModels.map(async id => {
      try {
        const args = files.workers.get(id);
        if (!args) throw new IllustratorError(`No local model arguments for ${id}.`);
        const evidence = newWorkerEvidence();
        if (options.model !== undefined) host.runtime = evidence;
        workers.set(id, await startImageWorker({
          id, server: files.server, args, profile: getModel(settings, id),
          limits: settings.limits, threads: host.threads, runDir: options.runDir, signal,
          logLevel: settings.runtime.log_level, evidence,
        }));
      } catch (error) {
        notes.push(error instanceof IllustratorError ? error.message : `Image worker ${id} could not start.`);
      }
    }));
    if (workers.size !== activeModels.length) {
      return refused(signal.aborted ? "interrupted" : "worker-unavailable");
    }
    for (const task of batch.tasks) {
      const pair = await Promise.all(activeModels.map(async (id): Promise<SlotReceipt> => {
        const worker = workers.get(id);
        if (signal.aborted) return notRun(batch, task, id, "interrupted");
        if (!task.prompt || !worker) return notRun(batch, task, id, "worker-unavailable");
        const identity = resultIdentity(batch, task, id);
        const deadline = AbortSignal.timeout(settings.limits.image_ms);
        try {
          const result = await worker.generate(task, AbortSignal.any([signal, deadline]));
          return { ...identity, ...result, state: "generated", promptHash: task.prompt.sha256 };
        } catch (error) {
          const reason = signal.aborted ? "interrupted" : deadline.aborted ? "deadline"
            : error instanceof GenerationError && error.cause instanceof InvalidImageError ? "invalid-image" : "worker-failed";
          return {
            ...identity, ...(error instanceof GenerationError ? error.evidence : noGeneration),
            promptHash: error instanceof GenerationError && error.accepted ? task.prompt.sha256 : null,
            reason, state: "failed",
          };
        }
      }));
      receipts.push(...pair);
    }
    return { receipts, host, notes };
  } finally {
    clearInterval(monitor);
    await Promise.all([...workers].map(async ([id, worker]) => {
      try {
        await worker.close();
      } catch {
        notes.push(`Could not confirm cleanup of image worker ${id}.`);
      }
    }));
  }
}
