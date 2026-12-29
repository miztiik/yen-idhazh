/** How does one validated selection join to the exact worker files assigned to it? */
import { z } from "zod";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { PipelineInputsSchema, type PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { validateDigestWorkerMembers } from "../../../packages/common-contracts/src/validate-digest-worker-members";
import { deriveDigestRankScore } from "../../../packages/common-contracts/src/derive-digest-rank-score";
import {
  readDigestSelection,
} from "../../../packages/common-contracts/src/schemas/selected-article.schema";
import { DateStampSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { VisualDataSchema } from "../../../packages/common-contracts/src/schemas/visual-data.schema";
import { expectedDigestChartPath } from "./digest-chart-path";
import type { DigestSelectedArticlesArtifact } from "../../../packages/common-contracts/src/schemas/selected-article.schema";

export type WorkerArticleRead = z.infer<typeof ArticleSchema>;
export type WorkerSummaryRead = z.infer<typeof SummarySchema>;
export type WorkerHealthRead = z.infer<typeof ItemHealthRowSchema>;
export type WorkerEvalRead = z.infer<typeof EvalRowSchema>;
export type WorkerVisualRead = z.infer<typeof VisualDecisionSchema>;
export type SelectedDigestArticle = DigestSelectedArticlesArtifact["articles"][number];

export interface DigestWorkerMembers {
  artifact_name: string;
  shard: number;
  members: readonly { name: string; bytes: Uint8Array }[];
}

export interface DigestWorkerItem {
  selected: SelectedDigestArticle;
  article: WorkerArticleRead | null;
  summary: WorkerSummaryRead | null;
  health: WorkerHealthRead | null;
  evaluation: WorkerEvalRead | null;
  visual: WorkerVisualRead | null;
}

export interface ReadDigestWorkerItemsInput {
  selection: unknown;
  dispatchCount: number;
  accountingDate: string;
  completedShards: readonly DigestWorkerMembers[];
  workExecution?: { runId: string; attempt: number };
}

export interface ReadDigestWorkerItemsResult {
  selection: DigestSelectedArticlesArtifact;
  runId: string;
  dispatchCount: number;
  items: readonly DigestWorkerItem[];
  failedItemIds: readonly string[];
  inputsBytes: Uint8Array | null;
  inputs: PipelineInputs | null;
}

const MEMBER_SUFFIXES = [
  ".article.json", ".summary.json", ".health.json", ".eval.json", ".visual.json",
] as const;
const INPUTS_MEMBER = "inputs.json";
const DEGRADED_WITHOUT_SUMMARY = new Set(["too_short", "not_prose", "boilerplate"]);

function decodeMember(bytes: Uint8Array, name: string): unknown {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`worker member ${name} is not valid UTF-8`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`worker member ${name} is not valid JSON`);
  }
}

function parseMember<T>(
  schema: z.ZodType<T>,
  bytes: Uint8Array | undefined,
  name: string,
): T | null {
  if (bytes === undefined) return null;
  try {
    return schema.parse(decodeMember(bytes, name));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("worker member ")) throw error;
    throw new Error(`worker member ${name} does not match its read contract`);
  }
}

function itemMember(
  members: ReadonlyMap<string, Uint8Array>,
  itemId: string,
  suffix: typeof MEMBER_SUFFIXES[number],
): Uint8Array | undefined {
  return members.get(`${itemId}${suffix}`);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function isSettledWorkerItem(item: DigestWorkerItem): boolean {
  return item.article !== null && (item.article.status !== "ok"
    || DEGRADED_WITHOUT_SUMMARY.has(item.article.failure_code ?? "")
    || item.summary !== null);
}

function isFailed(item: DigestWorkerItem): boolean {
  if (item.health !== null) return item.health.outcome === "failed";
  if (item.article === null || item.article.status !== "ok") return true;
  if (item.summary === null) {
    return !DEGRADED_WITHOUT_SUMMARY.has(item.article.failure_code ?? "");
  }
  return item.summary.status !== "ok";
}

function validateIdentity<T extends { item_id: string; url_key: string }>(
  payload: T | null,
  selected: SelectedDigestArticle,
  name: string,
): void {
  if (payload !== null
    && (payload.item_id !== selected.item_id || payload.url_key !== selected.url_key)) {
    throw new Error(`worker ${name} identity does not match the selected article`);
  }
}

/** Validate complete worker payloads before joining them to their selected items. */
export function readDigestWorkerItems(input: ReadDigestWorkerItemsInput): ReadDigestWorkerItemsResult {
  const dispatchCount = z.number().int().positive().parse(input.dispatchCount);
  const accountingDate = DateStampSchema.parse(input.accountingDate);
  const selection = readDigestSelection(input.selection, dispatchCount);
  if (selection.date !== accountingDate) throw new Error("selection date does not match accounting date");
  const runId = input.workExecution?.runId ?? selection.run_id;

  const selectedByShard = new Map<number, Map<string, SelectedDigestArticle>>();
  for (const article of selection.articles) {
    const shard = article.worker_assignment;
    if (shard === null || shard >= dispatchCount) {
      throw new Error("selected article assignment is outside the authoritative worker matrix");
    }
    let assigned = selectedByShard.get(shard);
    if (assigned === undefined) {
      assigned = new Map();
      selectedByShard.set(shard, assigned);
    }
    assigned.set(article.item_id, article);
  }

  const shardMembers = new Map<number, ReadonlyMap<string, Uint8Array>>();
  let inputsBytes: Uint8Array | null = null;
  let inputs: PipelineInputs | null = null;
  for (const completed of input.completedShards) {
    if (!Number.isInteger(completed.shard) || completed.shard < 0 || completed.shard >= dispatchCount) {
      throw new Error("worker artifact shard is outside the authoritative matrix");
    }
    if (completed.artifact_name !== `items-${completed.shard}`) {
      throw new Error("worker artifact name does not match its shard");
    }
    if (shardMembers.has(completed.shard)) throw new Error("duplicate worker artifact shard");
    const assigned = selectedByShard.get(completed.shard) ?? new Map();
    const members = new Map<string, Uint8Array>();
    for (const { name: memberName, bytes } of completed.members) {
      if (memberName.includes("/") || memberName.includes("\\") || memberName === "." || memberName === "..") {
        throw new Error("worker artifact member is not a flat filename");
      }
      if (members.has(memberName)) throw new Error("worker artifact repeats a member name");
      if (memberName === INPUTS_MEMBER) {
        if (inputsBytes !== null && !bytesEqual(inputsBytes, bytes)) {
          throw new Error("worker shards disagree on shared pipeline inputs");
        }
        if (inputsBytes === null) {
          inputs = parseMember(PipelineInputsSchema, bytes, memberName);
          inputsBytes = Uint8Array.from(bytes);
        }
        members.set(memberName, bytes);
        continue;
      }
      const suffix = MEMBER_SUFFIXES.find(candidate => memberName.endsWith(candidate));
      const itemId = suffix === undefined ? "" : memberName.slice(0, -suffix.length);
      if (suffix === undefined || !assigned.has(itemId)) {
        throw new Error("worker artifact contains a member outside its selected shard");
      }
      members.set(memberName, bytes);
    }
    shardMembers.set(completed.shard, members);
  }

  const items = selection.articles.map(selected => {
    const shard = selected.worker_assignment!;
    const members = shardMembers.get(shard);
    const article = parseMember(ArticleSchema, members && itemMember(members, selected.item_id, ".article.json"), `${selected.item_id}.article.json`);
    const summary = parseMember(SummarySchema, members && itemMember(members, selected.item_id, ".summary.json"), `${selected.item_id}.summary.json`);
    const health = parseMember(ItemHealthRowSchema, members && itemMember(members, selected.item_id, ".health.json"), `${selected.item_id}.health.json`);
    const evaluation = parseMember(EvalRowSchema, members && itemMember(members, selected.item_id, ".eval.json"), `${selected.item_id}.eval.json`);
    const visual = parseMember(VisualDecisionSchema, members && itemMember(members, selected.item_id, ".visual.json"), `${selected.item_id}.visual.json`);
    validateIdentity(article, selected, "article");
    validateIdentity(summary, selected, "summary");
    validateIdentity(health, selected, "health");
    validateIdentity(evaluation, selected, "evaluation");
    validateIdentity(visual, selected, "visual decision");

    if (article !== null && (
      article.canonical_url !== selected.canonical_url
      || article.source_id !== selected.feed_id
      || article.rank_score !== deriveDigestRankScore(selected.ratings.base_article_score, selection.rank_offset)
    )) {
      throw new Error("worker article source, URL, or rank does not match the selection");
    }
    if (summary !== null && summary.status === "ok" && !summary.summary) {
      throw new Error("successful worker summary has no published text");
    }
    if (input.workExecution !== undefined && summary !== null && summary.attempt !== input.workExecution.attempt) {
      throw new Error("worker summary does not match its Work attempt");
    }
    if (health !== null && (
      health.date !== selection.date
      || health.run_id !== runId
      || health.source_id !== selected.feed_id
      || health.machine_shard !== shard
      || health.machine_job !== "work"
      || (input.workExecution !== undefined && (health.machine_pipeline_name !== "digest" || health.machine_task_name !== "work"))
    )) {
      throw new Error("worker health row does not match its source, run, or shard");
    }
    if (evaluation !== null && (
      evaluation.date !== selection.date
      || evaluation.run_id !== runId
      || evaluation.source_url !== selected.canonical_url
      || (input.workExecution !== undefined && evaluation.summary_attempt !== input.workExecution.attempt)
    )) {
      throw new Error("worker evaluation does not match its source run");
    }
    if (visual !== null && visual.kind === "chart") {
      let chart: unknown;
      try {
        chart = JSON.parse(visual.spec!);
      } catch {
        throw new Error("worker chart data is not valid JSON");
      }
      if (typeof chart !== "object" || chart === null || Array.isArray(chart)
        || (chart as Record<string, unknown>).item_id !== selected.item_id) {
        throw new Error("worker chart data does not identify its selected article");
      }
      if (visual.visual_state === "rendered" && (
        visual.data_path !== expectedDigestChartPath(selection.date, selected.item_id)
        || !VisualDataSchema.safeParse(chart).success
      )) {
        throw new Error("rendered worker chart does not match its item and data contract");
      }
    }
    if (health !== null && article === null) {
      throw new Error("worker health evidence has no matching article member");
    }
    if (health !== null && summary === null && article?.status === "ok"
      && !DEGRADED_WITHOUT_SUMMARY.has(article.failure_code ?? "")) {
      throw new Error("completed worker health evidence has no matching summary member");
    }
    if (evaluation !== null && (summary === null || summary.status !== "ok")) {
      throw new Error("worker evaluation has no successful summary");
    }
    validateDigestWorkerMembers({
      selected, runId, date: selection.date, shard,
      inputs: members?.has(INPUTS_MEMBER) ? inputs : null,
      article, summary, evalRow: evaluation, visual, health,
    });

    return { selected, article, summary, health, evaluation, visual };
  });
  return {
    selection,
    runId,
    dispatchCount,
    items,
    failedItemIds: items.filter(isFailed).map(item => item.selected.item_id),
    inputsBytes,
    inputs,
  };
}
