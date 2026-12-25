/** Summarize, score and seal a prepared shard in shortest-source order. */
import { readDigestSelection } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { deriveSummaryOutputDigest, SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { VisualType } from "@idhazh/visuals";
import { buildDigestEvalRow } from "./build-digest-eval-row";
import { buildDigestItemHealthRow } from "./build-digest-item-health-row";
import type { DigestItemHealthMeasurements } from "./build-digest-item-health-row";
import { addDigestVisualCall, buildDigestSummary } from "./build-digest-summary";
import { buildDigestVisualDecision } from "./build-digest-visual-decision";
import type { DigestModelExchange } from "./digest-model-exchange";
import type { DigestItemCalls, DigestModelCallObservation } from "./measure-digest-model-calls";
import type { PreparedDigestWork } from "./prepare-digest-shard-work";
import type { OpenDigestItemWindow } from "./observe-digest-item-window";
import { digestItemMeasurements } from "./record-digest-item-timing";
import type { createDigestWorkEvents } from "./record-digest-work-events";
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
type ItemSealed = Parameters<typeof writeDigestItemMembers>[0];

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
  plan?: DigestSelectionEvidence;
  work: PreparedDigestWork[];
  itemsDirectory: string;
  evidenceDirectory?: string;
  openItemWindow?: OpenDigestItemWindow;
  cpuModel?: string | null;
  runtimeFacts?: DigestItemHealthMeasurements;
  events?: ReturnType<typeof createDigestWorkEvents>;
  recordVisual?: (item: { article: Article; summary: Summary; visual: VisualDecision }) => Promise<void>;
  exchange: DigestModelExchange;
  contextTokens: number;
  scoring?: Scoring;
  publishedMarks?: Readonly<Partial<Record<VisualType, readonly number[]>>>;
  deadline: number;
  signal: AbortSignal;
  onFinalized?: () => void;
  onModelCall?: (observation: DigestModelCallObservation) => void;
  retainCompletedItem?: (item: ItemSealed) => Promise<void>;
}): Promise<{ completed: number; abandoned: number }> {
  if (!Number.isFinite(input.deadline)) throw new Error("Digest shard requires a monotonic deadline");
  const ordered = [...input.work].sort((a, b) =>
    (a.article.source_word_count ?? a.article.word_count)
      - (b.article.source_word_count ?? b.article.word_count) || a.index - b.index
  );
  const writeProgress = input.retainCompletedItem === undefined ? writeDigestItemProgress : undefined;
  let slowest = 0;
  let completed = 0;
  let abandoned = 0;
  for (const work of ordered) {
    input.signal.throwIfAborted();
    const started = performance.now();
    const parked = started - work.ready;
    const address = { item_id: work.article.item_id, item_index: work.index };
    const refusedBeforeGeneration = work.summaryAdmission !== undefined && "error" in work.summaryAdmission;
    const outOfTime = !refusedBeforeGeneration && input.deadline - started < slowest;
    let summary: Summary;
    let visual: Awaited<ReturnType<typeof buildDigestVisualDecision>>["decision"] | undefined;
    let evalRow: Awaited<ReturnType<typeof buildDigestEvalRow>>;
    let measured: DigestItemHealthMeasurements | undefined;
    let summarizeMs: number | null = null;
    let faithfulnessMs: number | null = null;
    const calls: DigestItemCalls = {};
    if (outOfTime) {
      summary = abandonedSummary(work, input.exchange, input.writer.attempt);
      abandoned += 1;
    } else {
      const exchange: DigestModelExchange = {
        ...input.exchange,
        observeModelCall: observation => {
          calls[observation.call] = observation;
          input.onModelCall?.(observation);
        },
        startModelCall: call => input.events?.startCall(address, call, input.signal),
        reportModelCall: (observation, capture) => input.events?.callDone(address, observation, capture),
      };
      const window = refusedBeforeGeneration ? undefined : await input.openItemWindow?.(input.signal);
      let completedModelWork = false;
      const modelStarted = performance.now();
      try {
        const result = await buildDigestSummary({
          article: work.article, exchange, attempt: input.writer.attempt,
          generatedAt: utcNow(), signal: input.signal,
          admission: work.summaryAdmission,
        });
        let modelElapsed = performance.now() - modelStarted;
        summary = result.summary;
        await writeProgress?.({ itemsDirectory: input.itemsDirectory, article: work.article, summary });
        if (summary.status === "ok") {
          if (result.reply === undefined) throw new Error("A successful digest summary has no model reply");
          const visualStarted = performance.now();
          const decision = await buildDigestVisualDecision({
            article: work.article, exchange, summaryPromptTokens: result.reply.prompt_tokens,
            contextTokens: input.contextTokens,
            analysis: work.analysis, date: input.selection.date, decidedAt: utcNow(),
            signal: input.signal, publishedMarks: input.publishedMarks,
          });
          modelElapsed += performance.now() - visualStarted;
          visual = decision.decision;
          summary = addDigestVisualCall(summary, decision.reply, Math.trunc(performance.now() - modelStarted));
          summarizeMs = Math.trunc(modelElapsed);
          input.events?.stageDone(address, "summarize", summarizeMs);
          try {
            await input.recordVisual?.({ article: work.article, summary, visual });
          } catch {
            input.signal.throwIfAborted();
            writeEventLine({ event: "digest_visual_attempt_unavailable", stage: "write" });
          }
          await writeProgress?.({ itemsDirectory: input.itemsDirectory, article: work.article, summary, visual });
          if (input.scoring !== undefined) {
            const scoreStarted = performance.now();
            evalRow = await buildDigestEvalRow({
              article: work.article, summary, fullText: work.sourceText, date: input.selection.date,
              runId: input.writer.run_id, ...input.scoring, signal: input.signal,
            });
            faithfulnessMs = evalRow?.score_ms ?? Math.trunc(performance.now() - scoreStarted);
            input.events?.stageDone(address, "publish", faithfulnessMs);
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
                  writeEventLine({ event: "digest_private_evidence_unavailable" });
                }
              }
              await writeProgress?.({ itemsDirectory: input.itemsDirectory, article: work.article, summary, visual, evalRow });
            }
          }
        } else {
          summarizeMs = Math.trunc(modelElapsed);
          input.events?.stageDone(address, "summarize", summarizeMs);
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
      ...(input.plan === undefined ? {} : { plan: input.plan }),
      observedCalls: calls,
      visualExtractionSettings: {
        max_per_article: input.exchange.elements.max_per_article,
        min_chart_points: input.exchange.visuals.min_chart_points,
      },
      measurements: {
        ...input.runtimeFacts,
        ...measured,
        cpu_model: input.cpuModel,
        item_started_at: work.startedAt, item_ended_at: utcNow(),
        queue_wait_ms: Math.trunc(parked),
        ...digestItemMeasurements({
          calls, summarizeMs, faithfulnessMs, analyzeMs: work.analysis.elapsed_ms,
          itemMs: Math.trunc(ended - work.started - parked), visualDecisionMs: visual?.decision_ms ?? null,
        }),
      },
    });
    await (input.retainCompletedItem ?? writeDigestItemMembers)({
      itemsDirectory: input.itemsDirectory, writer: input.writer,
      article: work.article, summary, visual, evalRow, health,
    });
    completed += 1;
    if (!outOfTime) input.onFinalized?.();
    input.events?.itemSealed(health);
    if (!outOfTime) slowest = Math.max(slowest, ended - started);
  }
  return { completed, abandoned };
}
