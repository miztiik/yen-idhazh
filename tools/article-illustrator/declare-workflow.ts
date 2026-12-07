/** The versioned files exchanged by the prepare, model and report jobs. */
import { z } from "zod";
import { frozenBatchSchema, generationEvidenceSchema, IllustratorError, issueSchema, itemIdSchema, modelIdSchema, runIdSchema, sha256, sha256Schema, workerHostSchema } from "./declare-batch";
import type { FrozenBatch, ModelId, SlotReceipt } from "./declare-batch";
import type { BatchResult } from "./compare-batch";
import type { Settings } from "./load-settings";
import { validateImage } from "./validate-image";

const changelog = [
  { version: "2026-12-07", change: "Record headline prompt variants, configured model identities, and runtime evidence." },
  { version: "2026-12-06", change: "Declare the selected batch and per-model result handoffs." },
] as const;
const version = changelog[0].version;
export const revisionSchema = z.string().regex(/^[0-9a-f]{40}$/);
const provenance = z.object({ version: z.literal(version), revision: revisionSchema }).strict();
const plan = provenance.extend({ batch: frozenBatchSchema });
const slot = generationEvidenceSchema.extend({
  runId: runIdSchema,
  ordinal: z.number().int().positive(),
  itemId: itemIdSchema,
  model: modelIdSchema,
  promptHash: sha256Schema.nullable(),
}).strict();
const result = slot.extend({ state: z.literal("generated"), png: z.string(), sha256: sha256Schema });
const failed = slot.extend({ reason: issueSchema });
const worker = provenance.extend({
  runId: runIdSchema, model: modelIdSchema, host: workerHostSchema, notes: z.array(z.string()),
  receipts: z.array(z.discriminatedUnion("state", [
    result, failed.extend({ state: z.literal("failed") }), failed.extend({ state: z.literal("not-run") }),
  ])),
});

export function encodePlan(batch: FrozenBatch, revision: string): string {
  return JSON.stringify(plan.parse({ version, revision, batch }));
}

export function decodePlan(raw: unknown, runId: string, revision: string, settings: Settings): FrozenBatch {
  const parsed = plan.parse(raw);
  const { batch } = parsed;
  const fromCatalog = batch.digest?.revision !== undefined;
  if (batch.runId !== runId || parsed.revision !== revision ||
      batch.requested > (fromCatalog ? settings.headline_trial.max_images : settings.batch.max_count) ||
      batch.tasks.length > batch.requested ||
      (fromCatalog
        ? batch.tasks.length !== batch.requested || new Set(batch.tasks.map(task => task.seed)).size !== batch.tasks.length ||
          new Set(batch.tasks.map(task => task.prompt?.sha256)).size !== 1 ||
          new Set(batch.tasks.map(task => task.itemId)).size !== 1 || batch.tasks.some(task => task.excerpt !== null || task.prompt === null)
        : new Set(batch.tasks.map(task => task.itemId)).size !== batch.tasks.length) ||
      batch.tasks.some((task, index) => task.ordinal !== index + 1 ||
        (task.prompt !== null && (sha256(task.prompt.text) !== task.prompt.sha256 ||
          Buffer.byteLength(task.prompt.text) > settings.batch.max_prompt_bytes)))) {
    throw new IllustratorError("Batch does not match the workflow run and revision.");
  }
  return batch;
}

export function encodeWorker(run: BatchResult, runId: string, model: ModelId, revision: string): string {
  const receipts = run.receipts.map(receipt => {
    if (receipt.state !== "generated") return receipt;
    const { image, ...base } = receipt;
    return { ...base, png: image.png.toString("base64"), sha256: image.sha256 };
  });
  return JSON.stringify(worker.parse({ version, revision, runId, model, host: run.host, notes: run.notes, receipts }));
}

export function decodeWorker(raw: unknown, batch: FrozenBatch, model: ModelId, revision: string, settings: Settings): BatchResult {
  const parsed = worker.parse(raw);
  if (!Object.hasOwn(settings.models, model) || parsed.runId !== batch.runId || parsed.model !== model || parsed.revision !== revision ||
      parsed.receipts.length !== batch.tasks.length || parsed.receipts.some(slot => slot.model !== model)) {
    throw new IllustratorError(`Worker receipt for ${model} does not match its run and model.`);
  }
  const receipts: SlotReceipt[] = parsed.receipts.map(receipt => {
    if (receipt.state !== "generated") return receipt;
    const { png, sha256: hash, ...rest } = receipt;
    const image = validateImage(png, settings.limits);
    if (image.sha256 !== hash) throw new IllustratorError(`PNG digest mismatch for ${model}.`);
    return { ...rest, image };
  });
  return { receipts, host: parsed.host, notes: parsed.notes };
}
