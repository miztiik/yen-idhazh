/** Validate sealed members before a trusted same-launch shard resumes. */
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { readDigestSelection, deriveDigestRankScore } from "@idhazh/common-contracts";
import { validateDigestWorkerMembers } from "@idhazh/common-contracts/validate-digest-worker-members";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import type { PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import {
  ARTICLE_MEMBER_SUFFIX, EVAL_MEMBER_SUFFIX, HEALTH_MEMBER_SUFFIX, PIPELINE_INPUTS_FILENAME,
  SUMMARY_MEMBER_SUFFIX, VISUAL_MEMBER_SUFFIX,
} from "./digest-item-members";
import type { FittedDigestArticle } from "./fit-digest-summary-article";
import { parseDigestMember, readOptionalDigestMember, readRequiredDigestMember, readSealedDigestItem } from "./read-digest-sealed-item";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";

export async function resumeDigestShard(input: {
  itemsDirectory: string;
  selection: ReturnType<typeof readDigestSelection>;
  writer: WriterIdentity;
  prepared: readonly FittedDigestArticle[];
  inputs: PipelineInputs;
  trustedScope: boolean;
  onSealed?: (health: ItemHealthRow) => void;
}): Promise<{ sealed: Set<string>; finalized: number; abandoned: number }> {
  const sealed = new Set<string>();
  let savedInputs: PipelineInputs | undefined;
  let finalized = 0;
  let abandoned = 0;
  for (const [index, item] of input.prepared.entries()) {
    const prefix = join(input.itemsDirectory, item.selected.item_id);
    const rawHealth = await readOptionalDigestMember(`${prefix}${HEALTH_MEMBER_SUFFIX}`);
    const partial = rawHealth === undefined ? await Promise.all([
      readOptionalDigestMember(`${prefix}${ARTICLE_MEMBER_SUFFIX}`),
      readOptionalDigestMember(`${prefix}${SUMMARY_MEMBER_SUFFIX}`),
      readOptionalDigestMember(`${prefix}${EVAL_MEMBER_SUFFIX}`),
      readOptionalDigestMember(`${prefix}${VISUAL_MEMBER_SUFFIX}`),
    ]) : undefined;
    if (rawHealth === undefined && partial?.every(member => member === undefined)) continue;
    if (!input.trustedScope) throw new Error("Resuming digest items requires a trusted same-launch directory");
    if (savedInputs === undefined) {
      savedInputs = parseDigestMember(
        PipelineInputsSchema, await readRequiredDigestMember(join(input.itemsDirectory, PIPELINE_INPUTS_FILENAME)),
        PIPELINE_INPUTS_FILENAME,
      );
      if (serializeDigestWorkerJson(savedInputs) !== serializeDigestWorkerJson(input.inputs)) {
        throw new Error("Digest worker inputs differ from the existing shard");
      }
    }
    if (partial !== undefined) {
      const [rawArticle, rawSummary, rawEval, rawVisual] = partial;
      if (rawArticle === undefined) throw new Error("Partial digest evidence has no article");
      const article = parseDigestMember(ArticleSchema, rawArticle, ARTICLE_MEMBER_SUFFIX);
      const summary = rawSummary === undefined ? null : parseDigestMember(SummarySchema, rawSummary, SUMMARY_MEMBER_SUFFIX);
      const evalRow = rawEval === undefined ? null : parseDigestMember(EvalRowSchema, rawEval, EVAL_MEMBER_SUFFIX);
      const visual = rawVisual === undefined ? null : parseDigestMember(VisualDecisionSchema, rawVisual, VISUAL_MEMBER_SUFFIX);
      validateDigestWorkerMembers({
        selected: item.selected, runId: input.writer.run_id, date: input.selection.date,
        shard: input.writer.shard, inputs: savedInputs, article, summary, evalRow, visual, health: null,
      });
      if (article.extractor_version !== savedInputs.extractor_version
        || article.sanitizer_version !== savedInputs.sanitizer_version
        || (summary !== null && (summary.attempt !== input.writer.attempt
          || summary.source_truncated !== article.truncated))
        || (evalRow !== null && evalRow.summary_attempt !== summary?.attempt)) {
        throw new Error("Partial digest evidence differs from its trusted launch");
      }
      for (const [key, value] of Object.entries(item.fields)) {
        if (!Object.is(article[key as keyof typeof article], value)) {
          throw new Error("Partial digest article differs from the selected input");
        }
      }
      continue;
    }
    const saved = await readSealedDigestItem({
      itemsDirectory: input.itemsDirectory, selected: item.selected, runId: input.writer.run_id,
      date: input.selection.date, shard: input.writer.shard, inputs: savedInputs, rawHealth,
    });
    if (saved.health.machine_pipeline_name !== input.writer.pipeline_name
      || saved.health.machine_task_name !== input.writer.task_name
      || saved.health.machine_job !== input.writer.job
      || (saved.summary !== undefined && saved.summary.attempt !== input.writer.attempt)
      || (saved.summary !== undefined && saved.summary.source_truncated !== saved.article.truncated)
      || (saved.evalRow !== undefined && saved.evalRow.summary_attempt !== saved.summary?.attempt)
      || saved.health.model_id !== (saved.summary?.model_id ?? null)
      || saved.health.item_index !== index || saved.health.shard_item_count !== input.prepared.length) {
      throw new Error("Sealed digest item differs from its trusted launch");
    }
    for (const [key, value] of Object.entries(item.fields)) {
      if (!Object.is(saved.article[key as keyof typeof saved.article], value)) {
        throw new Error("Sealed digest article differs from the selected input");
      }
    }
    const expectedTimeSource = {
      published_at: "feed", first_seen: "first_seen", unavailable: "unknown",
    } as const;
    if (saved.health.selection_score !== deriveDigestRankScore(item.selected.ratings.base_article_score, input.selection.rank_offset)
      || saved.health.tier !== item.selected.tier
      || saved.health.published_at !== (item.selected.timing_at?.replace(/\.\d+Z$/u, "Z") ?? null)
      || saved.health.time_source !== expectedTimeSource[item.selected.timing_basis]) {
      throw new Error("Sealed digest health differs from the selected input");
    }
    sealed.add(item.selected.item_id);
    input.onSealed?.(saved.health);
    if (saved.summary?.failure_code === "shard_out_of_time") abandoned += 1;
    else finalized += 1;
  }
  return { sealed, finalized, abandoned };
}
