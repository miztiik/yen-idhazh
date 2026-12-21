/** Read and validate all members of one sealed digest item. */
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readDigestSelection } from "@idhazh/common-contracts";
import { validateDigestWorkerMembers } from "@idhazh/common-contracts/validate-digest-worker-members";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import {
  ARTICLE_MEMBER_SUFFIX, EVAL_MEMBER_SUFFIX, HEALTH_MEMBER_SUFFIX,
  SUMMARY_MEMBER_SUFFIX, VISUAL_MEMBER_SUFFIX,
} from "./digest-item-members";

export function isMissingDigestMember(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readOptionalDigestMember(path: string): Promise<unknown | undefined> {
  let info;
  try { info = await lstat(path); }
  catch (error) {
    if (isMissingDigestMember(error)) return undefined;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("A digest worker member is not a regular file");
  let raw: string;
  try { raw = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)); }
  catch { throw new Error("A digest worker member is not valid UTF-8"); }
  try { return JSON.parse(raw); }
  catch { throw new Error("A digest worker member is not valid JSON"); }
}

export async function readRequiredDigestMember(path: string): Promise<unknown> {
  const member = await readOptionalDigestMember(path);
  if (member === undefined) throw new Error("A sealed digest item is missing a required member");
  return member;
}

export function parseDigestMember<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`Digest worker member ${name} violates its declared contract`);
  return parsed.data;
}

export async function readSealedDigestItem(input: {
  itemsDirectory: string;
  selected: ReturnType<typeof readDigestSelection>["articles"][number];
  runId: string;
  date: string;
  shard: number;
  inputs: ReturnType<typeof PipelineInputsSchema.parse>;
  rawHealth: unknown;
}) {
  const { itemsDirectory, selected, runId, date, shard, inputs, rawHealth } = input;
  const prefix = join(itemsDirectory, selected.item_id);
  const health = parseDigestMember(ItemHealthRowSchema, rawHealth, HEALTH_MEMBER_SUFFIX);
  const article = parseDigestMember(ArticleSchema, await readRequiredDigestMember(`${prefix}${ARTICLE_MEMBER_SUFFIX}`), ARTICLE_MEMBER_SUFFIX);
  const rawSummary = await readOptionalDigestMember(`${prefix}${SUMMARY_MEMBER_SUFFIX}`);
  const summary = rawSummary === undefined ? undefined : parseDigestMember(SummarySchema, rawSummary, SUMMARY_MEMBER_SUFFIX);
  const rawEval = await readOptionalDigestMember(`${prefix}${EVAL_MEMBER_SUFFIX}`);
  const evalRow = rawEval === undefined ? undefined : parseDigestMember(EvalRowSchema, rawEval, EVAL_MEMBER_SUFFIX);
  const rawVisual = await readOptionalDigestMember(`${prefix}${VISUAL_MEMBER_SUFFIX}`);
  const visual = rawVisual === undefined ? undefined : parseDigestMember(VisualDecisionSchema, rawVisual, VISUAL_MEMBER_SUFFIX);
  validateDigestWorkerMembers({
    selected, runId, date, shard, inputs, article,
    summary: summary ?? null, evalRow: evalRow ?? null, visual: visual ?? null, health,
  });
  if (summary?.status === "ok" && visual === undefined) {
    throw new Error("A sealed successful summary has no visual decision member");
  }
  return { health, article, summary, evalRow, visual };
}
