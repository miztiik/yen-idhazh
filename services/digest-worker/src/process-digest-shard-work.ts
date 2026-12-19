/** Summarize, score and seal a prepared shard in shortest-source order. */
import { readDigestSelection } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { deriveSummaryOutputDigest, SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualType } from "@idhazh/visuals";
import { buildDigestEvalRow } from "./build-digest-eval-row";
import { buildDigestItemHealthRow } from "./build-digest-item-health-row";
import type { DigestItemHealthMeasurements } from "./build-digest-item-health-row";
import { addDigestVisualCall, buildDigestSummary } from "./build-digest-summary";
import { buildDigestVisualDecision } from "./build-digest-visual-decision";
import type { DigestModelExchange } from "./digest-model-exchange";
import type { PreparedDigestWork } from "./prepare-digest-shard-work";
import type { OpenDigestItemWindow } from "./observe-digest-item-window";
import type { DigestEvaluationSettings, DigestFaithfulnessScorer } from "./score-digest-faithfulness";
import { writeDigestItemMembers, writeDigestItemProgress } from "./write-digest-item-members";
import { writeDigestPrivateEvidence } from "./write-digest-private-evidence";

type Selection = ReturnType<typeof readDigestSelection>;
type Scoring = {
  scorer: DigestFaithfulnessScorer;
  scorerVersion: string;
  evaluation: DigestEvaluationSettings;
  bandThresholds: { band_high_min: number; band_medium_min: number };
};

function utcNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");
}

function abandonedSummary(work: PreparedDigestWork, exchange: DigestModelExchange, attempt: number): Summary {
  return SummarySchema.parse({
    item_id: work.article.item_id,
    url_key: work.article.url_key,
    title: null,
    summary: null,
    output_digest: deriveSummaryOutputDigest(null),
    model_id: exchange.runtime.modelId,
    attempt,
    source_truncated: work.article.truncated,
    generated_at: utcNow(),
    status: "failed",
    failure_code: "shard_out_of_time",
    failure_detail: "The shard ran out of time before this item started.",
  });
}

export async function processDigestShardWork(input: {
  selection: Selection;
  writer: WriterIdentity;
  work: PreparedDigestWork[];
  itemsDirectory: string;
  evidenceDirectory?: string;
  openItemWindow?: OpenDigestItemWindow;
  cpuModel?: string | null;
  recordVisual?: (item: { article: Article; summary: Summary; visual: VisualDecision }) => Promise<void>;
  exchange: DigestModelExchange;
  scoring?: Scoring;
  publishedMarks?: Readonly<Partial<Record<VisualType, readonly number[]>>>;
  deadline: number;
  signal: AbortSignal;
  onFinalized?: () => void;
}): Promise<{ completed: number; abandoned: number }> {
  if (!Number.isFinite(input.deadline)) throw new Error("Digest shard requires a monotonic deadline");
  const ordered = [...input.work].sort((a, b) =>
    (a.article.source_word_count ?? a.article.word_count)
      - (b.article.source_word_count ?? b.article.word_count) || a.index - b.index
  );
  let slowest = 0;
  let completed = 0;
  let abandoned = 0;
  for (const work of ordered) {
    input.signal.throwIfAborted();
    const started = performance.now();
    const queueWait = Math.max(0, Math.trunc(started - work.started - work.analysis.elapsed_ms));
    const outOfTime = input.deadline - started < slowest;
    let summary: Summary;
    let visual: Awaited<ReturnType<typeof buildDigestVisualDecision>>["decision"] | undefined;
    let evalRow: Awaited<ReturnType<typeof buildDigestEvalRow>>;
    let measured: DigestItemHealthMeasurements | undefined;
    if (outOfTime) {
      summary = abandonedSummary(work, input.exchange, input.selection.attempt);
      abandoned += 1;
    } else {
      const window = await input.openItemWindow?.(input.signal);
      let completedModelWork = false;
      const modelStarted = performance.now();
      try {
        const result = await buildDigestSummary({
          article: work.article, exchange: input.exchange, attempt: input.selection.attempt,
          generatedAt: utcNow(), signal: input.signal,
        });
        summary = result.summary;
        await writeDigestItemProgress({ itemsDirectory: input.itemsDirectory, article: work.article, summary });
        if (summary.status === "ok") {
          if (result.reply === undefined) throw new Error("A successful digest summary has no model reply");
          const decision = await buildDigestVisualDecision({
            article: work.article, exchange: input.exchange, summaryReply: result.reply,
            analysis: work.analysis, date: input.selection.date, decidedAt: utcNow(),
            signal: input.signal, publishedMarks: input.publishedMarks,
          });
          visual = decision.decision;
          summary = addDigestVisualCall(summary, decision.reply, Math.trunc(performance.now() - modelStarted));
          try {
            await input.recordVisual?.({ article: work.article, summary, visual });
          } catch {
            input.signal.throwIfAborted();
            console.error(JSON.stringify({ event: "digest_visual_attempt_unavailable", stage: "write" }));
          }
          await writeDigestItemProgress({ itemsDirectory: input.itemsDirectory, article: work.article, summary, visual });
          if (input.scoring !== undefined) {
            evalRow = await buildDigestEvalRow({
              article: work.article, summary, fullText: work.sourceText, date: input.selection.date,
              runId: input.selection.run_id, ...input.scoring, signal: input.signal,
            });
            if (evalRow !== undefined) {
              if (input.evidenceDirectory !== undefined) {
                if (summary.summary === null) throw new Error("Scored digest summary has no text");
                try {
                  await writeDigestPrivateEvidence({
                    directory: input.evidenceDirectory, row: evalRow,
                    premise: work.article.text ?? "", summary: summary.summary,
                  });
                } catch {
                  input.signal.throwIfAborted();
                  console.error(JSON.stringify({ event: "digest_private_evidence_unavailable" }));
                }
              }
              await writeDigestItemProgress({
                itemsDirectory: input.itemsDirectory, article: work.article, summary, visual, evalRow,
              });
            }
          }
        }
        completedModelWork = true;
      } finally {
        measured = await window?.close(input.signal.aborted ? "cancelled" : completedModelWork ? "success" : "error");
      }
    }
    input.signal.throwIfAborted();
    const ended = performance.now();
    const health = buildDigestItemHealthRow({
      selection: input.selection, writer: input.writer, article: work.article, summary, visual, evalRow,
      visualExtractionSettings: {
        max_per_article: input.exchange.elements.max_per_article,
        min_chart_points: input.exchange.visuals.min_chart_points,
      },
      measurements: {
        ...measured,
        cpu_model: input.cpuModel,
        item_started_at: work.startedAt, item_ended_at: utcNow(),
        item_total_ms: Math.max(0, Math.trunc(ended - work.started - queueWait)),
        queue_wait_ms: queueWait, analyze_ms: work.analysis.elapsed_ms,
        summarize_ms: summary.summarize_ms, visual_plan_ms: visual?.decision_ms ?? null,
        faithfulness_ms: evalRow?.score_ms ?? null,
      },
    });
    await writeDigestItemMembers({
      itemsDirectory: input.itemsDirectory, writer: input.writer,
      article: work.article, summary, visual, evalRow, health,
    });
    completed += 1;
    if (!outOfTime) input.onFinalized?.();
    if (!outOfTime) slowest = Math.max(slowest, ended - started);
  }
  return { completed, abandoned };
}
