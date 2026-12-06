/** Run the same frozen prompt on both workers and account for every planned output. */
import { availableParallelism, cpus, freemem, totalmem } from "node:os";
import { IllustratorError, modelIds, sha256 } from "./declare-batch";
import type { FrozenBatch, IssueCode, ModelId, SlotReceipt, StoryTask } from "./declare-batch";
import { InvalidImageError, startImageWorker } from "./call-image-runtime";
import type { ImageWorker } from "./call-image-runtime";
import type { Settings } from "./load-settings";
import { totalWeightBytes, verifyAssets } from "./verify-assets";

export type BatchResult = {
  receipts: SlotReceipt[];
  host: { cpu: string; totalBytes: number; initialFreeBytes: number; minimumFreeBytes: number; requiredBytes: number; threads: number };
  notes: string[];
};
export type WorkerHost = BatchResult["host"];

function resultIdentity(batch: FrozenBatch, task: StoryTask, model: ModelId) {
  return {
    runId: batch.runId, itemId: task.itemId, model, promptHash: null,
    started: null, ended: null, sampling: null,
  };
}

function notRun(batch: FrozenBatch, task: StoryTask, model: ModelId, reason: IssueCode): SlotReceipt {
  return { ...resultIdentity(batch, task, model), state: "not-run", reason: task.treatment === "held" ? "editorial-hold" : reason };
}

export function collectPairs(batch: FrozenBatch, receipts: readonly SlotReceipt[]) {
  const byId = new Map(batch.tasks.map(task => [task.itemId, task]));
  const slots = new Map<string, SlotReceipt>();
  for (const receipt of receipts) {
    const task = byId.get(receipt.itemId);
    const key = `${receipt.itemId}:${receipt.model}`;
    if (!task || !modelIds.includes(receipt.model) || batch.runId !== receipt.runId || slots.has(key) ||
        (receipt.promptHash !== null && receipt.promptHash !== task.prompt?.sha256) ||
        (receipt.state === "generated" && (receipt.promptHash === null || task.prompt === null ||
          receipt.image.sha256 !== sha256(receipt.image.png)))) {
      throw new IllustratorError("Image receipt does not match its planned story/model slot.");
    }
    slots.set(key, receipt);
  }
  return batch.tasks.map(task => ({
    task,
    slots: modelIds.map(model => slots.get(`${task.itemId}:${model}`) ?? notRun(batch, task, model, "worker-unavailable")),
  }));
}

export function hasSamplingOverlap(pairs: ReturnType<typeof collectPairs>, resolutionMs: number): boolean {
  return pairs.some(({ slots: [a, b] }) => (
    a?.sampling != null && b?.sampling != null &&
    Math.min(a.sampling.last, b.sampling.last) - Math.max(a.sampling.first, b.sampling.first) >= resolutionMs
  ));
}

export async function compareBatch(
  batch: FrozenBatch, settings: Settings,
  options: { assetsRoot: string; runDir: string; signal?: AbortSignal; model?: ModelId },
): Promise<BatchResult> {
  const activeModels = options.model === undefined ? modelIds : [options.model];
  const observed = freemem();
  const host = {
    cpu: cpus()[0]?.model ?? "Not reported",
    totalBytes: totalmem(),
    initialFreeBytes: observed,
    minimumFreeBytes: observed,
    requiredBytes: totalWeightBytes(settings, activeModels) + settings.limits.reserve_bytes,
    threads: Math.floor(availableParallelism() / activeModels.length),
  };
  const notes: string[] = [];
  const refused = (reason: IssueCode): BatchResult => ({
    receipts: batch.tasks.flatMap(task => activeModels.map(model => notRun(batch, task, model, reason))),
    host, notes,
  });
  if (batch.tasks.every(task => task.prompt === null)) return refused("editorial-hold");
  if (options.signal?.aborted) return refused("interrupted");
  if (observed < host.requiredBytes || host.threads === 0) {
    notes.push("Host capacity refused: the assigned checkpoint files and memory reserve must fit, with computation threads available.");
    return refused("host-capacity");
  }
  let files;
  try {
    files = await verifyAssets(options.assetsRoot, settings, activeModels);
  } catch (error) {
    if (!(error instanceof IllustratorError)) throw error;
    notes.push(error.message);
    return refused("assets-unavailable");
  }
  const capacity = new AbortController();
  const signal = options.signal ? AbortSignal.any([capacity.signal, options.signal]) : capacity.signal;
  const observeMemory = () => {
    host.minimumFreeBytes = Math.min(host.minimumFreeBytes, freemem());
    if (host.minimumFreeBytes < settings.limits.reserve_bytes && !capacity.signal.aborted) {
      notes.push("Host memory fell below the configured reserve; cancelled owned workers.");
      capacity.abort();
    }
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
        workers.set(id, await startImageWorker({
          id, server: files.server, args, profile: settings.models[id],
          limits: settings.limits, threads: host.threads, runDir: options.runDir, signal,
        }));
      } catch (error) {
        notes.push(error instanceof IllustratorError ? error.message : `Image worker ${id} could not start.`);
      }
    }));
    if (workers.size !== activeModels.length) {
      return refused(capacity.signal.aborted ? "host-capacity" : signal.aborted ? "interrupted" : "worker-unavailable");
    }
    for (const task of batch.tasks) {
      const pair = await Promise.all(activeModels.map(async (id): Promise<SlotReceipt> => {
        const worker = workers.get(id);
        if (capacity.signal.aborted) return notRun(batch, task, id, "host-capacity");
        if (signal.aborted) return notRun(batch, task, id, "interrupted");
        if (!task.prompt || !worker) return notRun(batch, task, id, "worker-unavailable");
        const identity = resultIdentity(batch, task, id);
        const deadline = AbortSignal.timeout(settings.limits.image_ms);
        try {
          const result = await worker.generate(task, AbortSignal.any([signal, deadline]));
          return { ...identity, ...result, state: "generated", promptHash: task.prompt.sha256 };
        } catch (error) {
          const reason = capacity.signal.aborted ? "host-capacity" : signal.aborted ? "interrupted"
            : deadline.aborted ? "deadline" : error instanceof InvalidImageError ? "invalid-image" : "worker-failed";
          return { ...identity, reason, state: "failed" };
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
