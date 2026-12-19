/** Write one validated digest item atomically and use health as its seal. */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  WriterIdentitySchema,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import type { PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import {
  ARTICLE_MEMBER_SUFFIX,
  EVAL_MEMBER_SUFFIX,
  HEALTH_MEMBER_SUFFIX,
  PIPELINE_INPUTS_FILENAME,
  SUMMARY_MEMBER_SUFFIX,
  VISUAL_MEMBER_SUFFIX,
} from "./digest-item-members";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function ensureItemsDirectory(path: string): Promise<string> {
  const directory = resolve(path);
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Digest worker item output must be a regular directory");
  }
  return directory;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function writeAtomicJson(path: string, value: unknown): Promise<void> {
  // A killed worker may leave a temporary file; a flat Actions artifact only carries finished members.
  const temporary = join(dirname(path), `.${basename(path)}.tmp-${process.pid}-${randomUUID()}`);
  let created = false;
  try {
    created = true;
    await writeFile(temporary, serializeDigestWorkerJson(value), { encoding: "utf8", flag: "wx" });
    await rename(temporary, path);
    created = false;
  } finally {
    if (created) await rm(temporary, { force: true });
  }
}

async function removeUnsealedMember(path: string): Promise<void> {
  await rm(path, { force: true });
}

function checkItemIdentity(input: {
  article: Article;
  summary?: Summary;
  evalRow?: EvalRow;
  visual?: VisualDecision;
  health: ItemHealthRow;
  writer: WriterIdentity;
}): void {
  const { article, summary, evalRow, visual, health, writer } = input;
  if (
    writer.pipeline_name !== "digest"
    || writer.task_name !== "work"
    || writer.job !== "work"
    || writer.run_id !== health.run_id
    || writer.shard !== health.machine_shard
    || writer.pipeline_name !== health.machine_pipeline_name
    || writer.task_name !== health.machine_task_name
    || writer.job !== health.machine_job
    || article.item_id !== health.item_id
    || article.url_key !== health.url_key
    || article.canonical_url !== health.canonical_url
    || article.source_id !== health.source_id
  ) throw new Error("Digest item identity differs across its writer, article and health row");

  const degradedArticle = article.status === "ok"
    && ["too_short", "not_prose", "boilerplate"].includes(article.failure_code ?? "");
  const expectedOutcome = article.status !== "ok"
    ? "failed"
    : degradedArticle || summary?.status === "ok" ? "ok" : "failed";
  if (health.outcome !== expectedOutcome) {
    throw new Error("Digest item-health outcome differs from its article and summary");
  }
  if (article.status === "ok" && !degradedArticle && summary === undefined) {
    throw new Error("A usable digest article requires a terminal summary before sealing");
  }
  if (summary !== undefined && (
    summary.item_id !== article.item_id
    || summary.url_key !== article.url_key
  )) throw new Error("Digest summary identity differs from its article");
  if (summary?.status === "ok" && visual === undefined) {
    throw new Error("A successful digest summary requires a visual decision before sealing");
  }
  if (summary !== undefined && summary.status !== "ok" && visual !== undefined) {
    throw new Error("A failed digest summary cannot carry a visual decision");
  }
  if (evalRow !== undefined && summary?.status !== "ok") {
    throw new Error("Digest evaluation rows require a successful summary");
  }
  if (evalRow !== undefined && (
    evalRow.item_id !== article.item_id
    || evalRow.url_key !== article.url_key
    || evalRow.date !== health.date
    || evalRow.run_id !== health.run_id
    || evalRow.source_url !== article.canonical_url
    || evalRow.model_id !== summary?.model_id
    || evalRow.output_digest !== summary?.output_digest
  )) throw new Error("Digest evaluation identity differs from its summary");
  if (visual !== undefined && (
    visual.item_id !== article.item_id
    || visual.url_key !== article.url_key
    || visual.model_id !== summary?.model_id
  )) throw new Error("Digest visual decision identity differs from its summary");
}

export async function writeDigestPipelineInputs(
  itemsDirectory: string,
  rawInputs: PipelineInputs,
): Promise<void> {
  const inputs = PipelineInputsSchema.parse(rawInputs);
  const directory = await ensureItemsDirectory(itemsDirectory);
  const path = join(directory, PIPELINE_INPUTS_FILENAME);
  if (await exists(path)) {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error("Digest worker inputs must be a regular file");
    }
    const saved: unknown = JSON.parse(await readFile(path, "utf8"));
    if (serializeDigestWorkerJson(PipelineInputsSchema.parse(saved)) !== serializeDigestWorkerJson(inputs)) {
      throw new Error("Digest worker inputs differ from the existing shard");
    }
    return;
  }
  await writeAtomicJson(path, inputs);
}

export async function writeDigestPreparedArticle(
  itemsDirectory: string,
  rawArticle: Article,
): Promise<void> {
  const article = ArticleSchema.parse(rawArticle);
  const directory = await ensureItemsDirectory(itemsDirectory);
  const prefix = join(directory, article.item_id);
  if (await exists(`${prefix}${HEALTH_MEMBER_SUFFIX}`)) {
    throw new Error("Digest item is already sealed and its saved bytes are immutable");
  }
  await writeAtomicJson(`${prefix}${ARTICLE_MEMBER_SUFFIX}`, article);
}

export async function writeDigestItemProgress(input: {
  itemsDirectory: string;
  article: Article;
  summary: Summary;
  visual?: VisualDecision;
  evalRow?: EvalRow;
}): Promise<void> {
  const article = ArticleSchema.parse(input.article);
  const summary = SummarySchema.parse(input.summary);
  const visual = input.visual === undefined ? undefined : VisualDecisionSchema.parse(input.visual);
  const evalRow = input.evalRow === undefined ? undefined : EvalRowSchema.parse(input.evalRow);
  if (summary.item_id !== article.item_id || summary.url_key !== article.url_key) {
    throw new Error("Digest summary identity differs from its article");
  }
  if (visual !== undefined && (
    summary.status !== "ok" || visual.item_id !== article.item_id || visual.url_key !== article.url_key
    || visual.model_id !== summary.model_id
  )) throw new Error("Digest visual decision identity differs from its summary");
  if (evalRow !== undefined && (
    summary.status !== "ok" || evalRow.item_id !== article.item_id || evalRow.url_key !== article.url_key
    || evalRow.source_url !== article.canonical_url || evalRow.model_id !== summary.model_id
    || evalRow.output_digest !== summary.output_digest
  )) throw new Error("Digest evaluation identity differs from its summary");

  const directory = await ensureItemsDirectory(input.itemsDirectory);
  const prefix = join(directory, article.item_id);
  if (await exists(`${prefix}${HEALTH_MEMBER_SUFFIX}`)) {
    throw new Error("Digest item is already sealed and its saved bytes are immutable");
  }
  const savedArticlePath = `${prefix}${ARTICLE_MEMBER_SUFFIX}`;
  const info = await lstat(savedArticlePath);
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("Prepared digest article must be a regular file");
  }
  const savedArticle: unknown = JSON.parse(await readFile(savedArticlePath, "utf8"));
  if (serializeDigestWorkerJson(ArticleSchema.parse(savedArticle)) !== serializeDigestWorkerJson(article)) {
    throw new Error("Digest progress differs from the prepared article");
  }
  await writeAtomicJson(`${prefix}${SUMMARY_MEMBER_SUFFIX}`, summary);
  if (visual !== undefined) await writeAtomicJson(`${prefix}${VISUAL_MEMBER_SUFFIX}`, visual);
  if (evalRow !== undefined) await writeAtomicJson(`${prefix}${EVAL_MEMBER_SUFFIX}`, evalRow);
}

export async function writeDigestItemMembers(input: {
  itemsDirectory: string;
  writer: WriterIdentity;
  article: Article;
  summary?: Summary;
  evalRow?: EvalRow;
  visual?: VisualDecision;
  health: ItemHealthRow;
}): Promise<void> {
  const writer = WriterIdentitySchema.parse(input.writer);
  const article = ArticleSchema.parse(input.article);
  const summary = input.summary === undefined ? undefined : SummarySchema.parse(input.summary);
  const evalRow = input.evalRow === undefined ? undefined : EvalRowSchema.parse(input.evalRow);
  const visual = input.visual === undefined
    ? undefined
    : VisualDecisionSchema.parse(input.visual);
  const health = ItemHealthRowSchema.parse(input.health);
  checkItemIdentity({ article, summary, evalRow, visual, health, writer });

  const directory = await ensureItemsDirectory(input.itemsDirectory);
  const prefix = join(directory, article.item_id);
  const healthPath = `${prefix}${HEALTH_MEMBER_SUFFIX}`;
  if (await exists(healthPath)) {
    throw new Error("Digest item is already sealed and its saved bytes are immutable");
  }

  const members: [string, unknown][] = [[`${prefix}${ARTICLE_MEMBER_SUFFIX}`, article]];
  if (summary !== undefined) members.push([`${prefix}${SUMMARY_MEMBER_SUFFIX}`, summary]);
  if (visual !== undefined) members.push([`${prefix}${VISUAL_MEMBER_SUFFIX}`, visual]);
  if (evalRow !== undefined) members.push([`${prefix}${EVAL_MEMBER_SUFFIX}`, evalRow]);

  for (const [path, value] of members) await writeAtomicJson(path, value);
  for (const path of [
    `${prefix}${SUMMARY_MEMBER_SUFFIX}`,
    `${prefix}${VISUAL_MEMBER_SUFFIX}`,
    `${prefix}${EVAL_MEMBER_SUFFIX}`,
  ]) {
    if (!members.some(([memberPath]) => memberPath === path)) {
      await removeUnsealedMember(path);
    }
  }
  await writeAtomicJson(healthPath, health);
}
