/** Dispatch the finite prepare, worker and report operations for the manual image workflow. */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { collectPairs, compareBatch } from "./compare-batch";
import type { WorkerHost } from "./compare-batch";
import { IllustratorError, modelIds } from "./declare-batch";
import type { ModelId, SlotReceipt } from "./declare-batch";
import { decodePlan, decodeWorker, encodePlan, encodeWorker, revisionSchema } from "./declare-workflow";
import { loadSettings } from "./load-settings";
import type { LoadedSettings } from "./load-settings";
import { digestDays, prepareBatch } from "./prepare-batch";
import { renderComicReport } from "./render-report";
import { reportFilename } from "./run";
import { stageWorkerAssets } from "./stage-worker-assets";

const handoff = "backend/var/article-illustrator/handoff";
const batchPath = `${handoff}/batch.json`;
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

async function gitOutput(args: string[]) {
  const child = Bun.spawn(["git", ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  if (await child.exited !== 0) throw new IllustratorError("Cannot read the pinned digest revision.");
  return output;
}

async function prepare(identity: Identity, settings: LoadedSettings) {
  const now = new Date();
  const date = process.env.ILLUSTRATOR_DATE || undefined;
  const ids = (process.env.ILLUSTRATOR_ITEM_IDS ?? "").split(/[\s,]+/u).filter(Boolean);
  const count = process.env.ILLUSTRATOR_COUNT || undefined;
  const minWords = Number(process.env.ILLUSTRATOR_MIN_WORDS || 0);
  const prompt = process.env.ILLUSTRATOR_PROMPT || settings.default_prompt;
  const digestRoot = join(handoff, "digest");
  for (const day of digestDays(now, date)) {
    const [year, month, dayOfMonth] = [day.slice(0, 4), day.slice(5, 7), day.slice(8, 10)];
    const path = `frontend/public/digest/${year}/${month}/${dayOfMonth}/digest.json`;
    if (!(await gitOutput(["ls-tree", identity.revision, "--", path])).trim()) continue;
    const contents = await gitOutput(["show", `${identity.revision}:${path}`]);
    if (Buffer.byteLength(contents) > settings.batch.max_digest_bytes) {
      throw new IllustratorError(`The ${day} UTC digest exceeds the input size limit.`);
    }
    await save(join(digestRoot, year, month, dayOfMonth, "digest.json"), contents);
  }
  const batch = await prepareBatch(settings, {
    digestRoot, now, minSummaryWords: minWords, promptProfile: prompt,
    ...(date ? { date } : {}),
    ...(ids.length ? { itemIds: ids } : count ? { count: /^\d+$/.test(count) ? Number(count) : NaN } : {}),
  });
  await save(batchPath, encodePlan({ ...batch, runId: identity.runId }, identity.revision));
  await output(settings.workflow);
  console.log(`Prepared ${batch.tasks.length} of ${batch.requested} requested stories.`);
  return 0;
}

async function renderModel(identity: Identity, settings: LoadedSettings, id: ModelId) {
  const batch = decodePlan(await readJson(batchPath, settings.batch.max_digest_bytes), identity.runId, identity.revision, settings);
  const assetsRoot = resolve(handoff, "assets", id);
  const runDir = resolve(handoff, "runtime", id);
  await mkdir(runDir, { recursive: true, mode: 0o700 });
  if (batch.tasks.length) await stageWorkerAssets(assetsRoot, id, settings);
  const result = await compareBatch(batch, settings, { assetsRoot, runDir, model: id });
  await save(workerPath(id), encodeWorker(result, batch.runId, id, identity.revision));
  const generated = result.receipts.filter(slot => slot.state === "generated").length;
  console.log(`${id} returned ${generated} of ${batch.requested} requested images.`);
  return generated === batch.requested && result.notes.length === 0 ? 0 : 1;
}

async function report(identity: Identity, settings: LoadedSettings) {
  const batch = decodePlan(await readJson(batchPath, settings.batch.max_digest_bytes), identity.runId, identity.revision, settings);
  const receipts: SlotReceipt[] = [];
  const workers = new Map<ModelId, WorkerHost>();
  const notes: string[] = [];
  const receiptBytes = settings.batch.max_digest_bytes +
    settings.batch.max_count * 4 * Math.ceil(settings.limits.max_png_bytes / 3);
  for (const id of modelIds) {
    try {
      const raw = await readJson(workerPath(id), receiptBytes, true);
      if (!raw) { notes.push(`No result file from worker ${id}; see its job.`); continue; }
      const received = decodeWorker(raw, batch, id, identity.revision, settings);
      collectPairs(batch, received.receipts);
      receipts.push(...received.receipts);
      workers.set(id, received.host);
      notes.push(...received.notes);
    } catch {
      notes.push(`Worker ${id} results did not validate; no images from that file were accepted.`);
    }
  }
  const html = renderComicReport(batch, { receipts, notes, workflow: { workers, revision: identity.revision } }, settings);
  const path = `${handoff}/report/${reportFilename(batch)}`;
  await save(path, html);
  await output({ path });
  const generated = receipts.filter(slot => slot.state === "generated").length;
  const requested = batch.requested * modelIds.length;
  console.log(`Report contains ${generated} of ${requested} requested images (${Buffer.byteLength(html)} bytes).`);
  return generated === requested && notes.length === 0 ? 0 : 1;
}

try {
  const env = identitySchema.parse(process.env);
  const identity = { runId: `${env.GITHUB_RUN_ID}-a${env.GITHUB_RUN_ATTEMPT}`, revision: env.GITHUB_SHA };
  const settings = await loadSettings();
  const stage = process.argv[2];
  if (stage === "prepare") process.exitCode = await prepare(identity, settings);
  else if (stage === "render") process.exitCode = await renderModel(identity, settings, z.enum(modelIds).parse(process.argv[3]));
  else if (stage === "report") process.exitCode = await report(identity, settings);
  else throw new IllustratorError("Choose prepare, render or report.");
} catch (error) {
  process.stderr.write(`${error instanceof IllustratorError ? error.message : "Article illustrator workflow input or handoff failed."}\n`);
  process.exitCode = 2;
}
