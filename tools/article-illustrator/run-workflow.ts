/** Dispatch the finite prepare, worker and report operations for the manual image workflow. */
import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { collectPairs, compareBatch } from "./compare-batch";
import { IllustratorError, modelIdSchema } from "./declare-batch";
import type { ModelId, SlotReceipt, WorkerHost } from "./declare-batch";
import { decodePlan, decodeWorker, encodePlan, encodeWorker, revisionSchema } from "./declare-workflow";
import { renderActionsSummary } from "./describe-results";
import { getModel, loadSettings, readHeadlineCatalog } from "./load-settings";
import type { LoadedSettings } from "./load-settings";
import { prepareHeadlineTrial } from "./prepare-headline-trial";
import { renderComicReport } from "./render-report";
import { reportFilename } from "./run";
import { stageWorkerAssets } from "./stage-worker-assets";

const handoff = "backend/var/article-illustrator/handoff";
const batchPath = `${handoff}/batch.json`;
const reportDirectory = `${handoff}/report`;
const workerPath = (id: ModelId) => `${handoff}/workers/${id}.json`;
const identitySchema = z.object({
  GITHUB_SHA: revisionSchema,
  GITHUB_RUN_ID: z.string().regex(/^\d+$/),
  GITHUB_RUN_ATTEMPT: z.string().regex(/^[1-9]\d*$/),
});
type Identity = { runId: string; revision: string };

async function save(path: string, contents: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, contents, { flag: "wx" });
  await rename(`${path}.tmp`, path);
}

async function output(values: Record<string, string | number>) {
  const path = process.env.GITHUB_OUTPUT;
  if (!path) throw new IllustratorError("Workflow output destination is missing.");
  await appendFile(path, Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(""));
}

async function readJson(path: string, maxBytes: number, optional = false): Promise<unknown> {
  const input = Bun.file(path);
  if (!await input.exists()) {
    if (optional) return null;
    throw new IllustratorError("Required workflow handoff file is absent.");
  }
  if (input.size > maxBytes) throw new IllustratorError("Workflow handoff exceeds its byte limit.");
  return input.json();
}

async function prepare(identity: Identity, settings: LoadedSettings) {
  const raw = process.env.ILLUSTRATOR_IMAGES;
  const images = raw?.trim() ? (/^[0-9]+$/.test(raw) ? Number(raw) : NaN) : undefined;
  const batch = prepareHeadlineTrial(await readHeadlineCatalog(settings), settings, images);
  await save(batchPath, encodePlan({ ...batch, runId: identity.runId }, identity.revision));
  await output({
    worker_timeout_minutes: settings.workflow.worker_timeout_minutes,
    models: JSON.stringify(Object.entries(settings.models).map(([id, model]) => ({ id, name: model.name }))),
  });
  process.stdout.write(`Selected ${batch.tasks[0]?.prompt?.profile}: ${batch.requested} image(s) per model.\n`);
  return 0;
}

async function renderModel(identity: Identity, settings: LoadedSettings, id: ModelId) {
  const model = getModel(settings, id);
  const batch = decodePlan(await readJson(batchPath, settings.batch.max_digest_bytes), identity.runId, identity.revision, settings);
  const assetsRoot = resolve(handoff, "assets", id);
  const runDir = resolve(handoff, "runtime", id);
  await mkdir(runDir, { recursive: true, mode: 0o700 });
  if (batch.tasks.length) await stageWorkerAssets(assetsRoot, id, settings);
  const result = await compareBatch(batch, settings, { assetsRoot, runDir, model: id });
  await save(workerPath(id), encodeWorker(result, batch.runId, id, identity.revision));
  const generated = result.receipts.filter(slot => slot.state === "generated").length;
  process.stdout.write(`${model.name} returned ${generated} of ${batch.requested} requested images.\n`);
  const native = result.host.runtime;
  if (native) process.stdout.write(`${JSON.stringify({ model: id, runtime: native })}\n`);
  for (const { ordinal, started, ended, sampling, elapsedMs, progress, state } of result.receipts) {
    process.stdout.write(`${JSON.stringify({ model: id, ordinal, state, started, ended, sampling, elapsedMs, progress })}\n`);
  }
  return generated === batch.requested && result.notes.length === 0 ? 0 : 1;
}

async function report(identity: Identity, settings: LoadedSettings) {
  const batch = decodePlan(await readJson(batchPath, settings.batch.max_digest_bytes), identity.runId, identity.revision, settings);
  const receipts: SlotReceipt[] = [];
  const workers = new Map<ModelId, WorkerHost>();
  const notes: string[] = [];
  const ids = Object.keys(settings.models);
  const receiptBytes = settings.batch.max_digest_bytes +
    settings.headline_trial.max_images * 4 * Math.ceil(settings.limits.max_png_bytes / 3);
  for (const id of ids) {
    const name = getModel(settings, id).name;
    try {
      const raw = await readJson(workerPath(id), receiptBytes, true);
      if (!raw) { notes.push(`No result file from ${name}; see its job.`); continue; }
      const received = decodeWorker(raw, batch, id, identity.revision, settings);
      collectPairs(batch, received.receipts, ids);
      receipts.push(...received.receipts);
      workers.set(id, received.host);
      notes.push(...received.notes);
    } catch {
      notes.push(`${name} results did not validate; no images from that file were accepted.`);
    }
  }
  const html = renderComicReport(batch, { receipts, notes, workflow: { workers, revision: identity.revision } }, settings);
  const path = `${reportDirectory}/${reportFilename(batch)}`;
  await save(path, html);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) throw new IllustratorError("Workflow summary destination is missing.");
  await appendFile(summaryPath, renderActionsSummary(batch, receipts, settings));
  await output({ path });
  const generated = receipts.filter(slot => slot.state === "generated").length;
  const requested = batch.requested * ids.length;
  process.stdout.write(`Report contains ${generated} of ${requested} requested images (${Buffer.byteLength(html)} bytes).\n`);
  return generated === requested && notes.length === 0 ? 0 : 1;
}

try {
  const env = identitySchema.parse(process.env);
  const identity = { runId: `${env.GITHUB_RUN_ID}-a${env.GITHUB_RUN_ATTEMPT}`, revision: env.GITHUB_SHA };
  const settings = await loadSettings();
  const stage = process.argv[2];
  if (stage === "prepare") process.exitCode = await prepare(identity, settings);
  else if (stage === "render") process.exitCode = await renderModel(identity, settings, modelIdSchema.parse(process.argv[3]));
  else if (stage === "report") process.exitCode = await report(identity, settings);
  else throw new IllustratorError("Choose prepare, render or report.");
} catch (error) {
  writeLogLine(error instanceof IllustratorError ? error.message : "Article illustrator workflow input or handoff failed.");
  process.exitCode = 2;
}
