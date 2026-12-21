/** Resolve one optional visual request into a validated compiler payload. */
import { VisualDataSchema } from "@idhazh/common-contracts/schemas/visual-data";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import {
  compileVisualChart,
  downgradeVisualPlan,
  serializeVisualData,
  validateVisualPlan,
  VisualCompileError,
} from "@idhazh/visuals";
import type {
  VisualElementTable,
  VisualPlanRejection,
  VisualType,
} from "@idhazh/visuals";
import { z } from "zod";
import type { DigestModelExchange, DigestModelReply } from "./digest-model-exchange";
import {
  buildDigestVisualRequest,
  DigestModelExchangeError,
  requestDigestVisual,
} from "./digest-model-exchange";
import { estimateDigestVisualContext } from "./estimate-digest-visual-context";
import type { DigestVisualCandidate } from "./prepare-digest-visual-candidates";
import { prepareDigestVisualCandidates } from "./prepare-digest-visual-candidates";
import { extractDigestVisualElements } from "@idhazh/visuals";
import { prepareDigestVisualPlan } from "./prepare-digest-visual-plan";
import type { DigestTextAnalysisResult } from "./analyze-digest-article";

type PublishedMarks = Readonly<Partial<Record<VisualType, readonly number[]>>>;

function visualDataPath(date: string, itemId: string): string {
  const [year, month, day] = date.split("-");
  if (year === undefined || month === undefined || day === undefined) {
    throw new Error("Digest visual path requires a UTC date");
  }
  return `digest/${year}/${month}/${day}/${itemId}.json`;
}

export function digestVisualAssetPath(date: string, itemId: string): string {
  return visualDataPath(date, itemId);
}

function noneDecision(input: {
  article: Article;
  exchange: DigestModelExchange;
  decidedAt: string;
  decisionMs: number;
  reason: "not_reachable" | "model_declined" | "validation_failed" | "output_budget_cut" | "window_exhausted";
  rationale: string | null;
  modelReason?: string | null;
  plan?: {
    type: VisualType;
    rejections: readonly VisualPlanRejection[];
    deepestDepth: number;
    gateFloorApplied: boolean | null;
  };
}): VisualDecision {
  return VisualDecisionSchema.parse({
    item_id: input.article.item_id,
    url_key: input.article.url_key,
    kind: "none",
    rationale: input.rationale,
    model_reason: input.modelReason ?? null,
    spec: null,
    data_path: null,
    alt_text: null,
    visual_state: "absent",
    model_id: input.exchange.runtime.modelId,
    decided_at: input.decidedAt,
    decision_ms: input.decisionMs,
    // Accounting includes the successful summary; item health measures chart admission separately.
    asked_the_model: true,
    drafted_chart: false,
    none_reason: input.reason,
    chart_evidence: null,
    planned_type: input.plan?.type ?? null,
    rendered_type: null,
    downgrade_depth: input.plan === undefined ? null : 0,
    deepest_downgrade_depth: input.plan?.deepestDepth ?? null,
    rejection_reason: input.plan?.rejections[0]?.check ?? null,
    gate_floor_applied: input.plan?.gateFloorApplied ?? null,
    marks: null,
  });
}

function marksForType(data: unknown): number {
  return VisualDataSchema.parse(data).marks.length;
}

export async function buildDigestVisualDecision(input: {
  article: Article;
  exchange: DigestModelExchange;
  summaryPromptTokens: number;
  contextTokens: number;
  analysis: DigestTextAnalysisResult;
  date: string;
  decidedAt: string;
  signal: AbortSignal;
  publishedMarks?: PublishedMarks;
}): Promise<{ decision: VisualDecision; reply?: DigestModelReply; candidates: DigestVisualCandidate[] }> {
  input.signal.throwIfAborted();
  const started = performance.now();
  const text = input.article.text ?? "";
  const table: VisualElementTable = extractDigestVisualElements({
    item_id: input.article.item_id,
    canonical_url: input.article.canonical_url,
    text,
    mentions: input.analysis.mentions,
    label_kinds: input.exchange.elements.label_kinds,
    max_per_article: input.exchange.elements.max_per_article,
  });
  const candidates = prepareDigestVisualCandidates({
    table,
    text,
    sentences: input.analysis.sentences,
    visuals: input.exchange.visuals,
  });
  const skipped = (rationale: string) => ({
    decision: noneDecision({
      article: input.article,
      exchange: input.exchange,
      decidedAt: input.decidedAt,
      decisionMs: Math.trunc(performance.now() - started),
      reason: "not_reachable",
      rationale,
    }),
    candidates,
  });
  const request = buildDigestVisualRequest({ exchange: input.exchange, article: input.article, candidates });
  if (request === undefined) return skipped("No configured chart form can use the available source evidence.");
  if (estimateDigestVisualContext({
    articleTokens: input.article.token_count, summaryPromptTokens: input.summaryPromptTokens,
    addendumBytes: request.addendumBytes, replyLimit: request.payload.max_tokens,
  }) > input.contextTokens) {
    return skipped("The chart instructions and source evidence did not fit the model context.");
  }
  const { forms } = request;

  let response: Awaited<ReturnType<typeof requestDigestVisual>> | undefined;
  let prepared: ReturnType<typeof prepareDigestVisualPlan>;
  try {
    response = await requestDigestVisual({
      exchange: input.exchange,
      article: input.article,
      request,
      signal: input.signal,
    });
    prepared = prepareDigestVisualPlan({
      reply: response.proposal, forms, candidates, text, table, visuals: input.exchange.visuals,
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (!(error instanceof DigestModelExchangeError)
      && !(response !== undefined && (error instanceof VisualCompileError || error instanceof z.ZodError))) throw error;
    const reply = error instanceof DigestModelExchangeError ? error.reply : response?.reply;
    const code = error instanceof DigestModelExchangeError ? error.code : "bad_shape";
    const lengthStopped = code === "output_truncated" || reply?.finish_reason === "length";
    const exhaustedContext = lengthStopped && reply !== undefined
      && reply.prompt_tokens + request.payload.max_tokens > input.contextTokens;
    const reason = exhaustedContext || code === "model_timed_out" ? "window_exhausted"
      : lengthStopped ? "output_budget_cut" : "validation_failed";
    return {
      decision: noneDecision({
        article: input.article,
        exchange: input.exchange,
        decidedAt: input.decidedAt,
        decisionMs: Math.trunc(performance.now() - started),
        reason,
        rationale: `The visual model did not provide a usable plan: ${code}.`,
      }),
      ...(reply === undefined ? {} : { reply }),
      candidates,
    };
  }

  if (prepared.decision === "none") {
    return {
      decision: noneDecision({
        article: input.article,
        exchange: input.exchange,
        decidedAt: input.decidedAt,
        decisionMs: Math.trunc(performance.now() - started),
        reason: "model_declined",
        rationale: prepared.model_reason ?? "The model declined a chart.",
        modelReason: prepared.model_reason,
      }),
      reply: response.reply,
      candidates,
    };
  }

  const originalType = prepared.plan.type;
  if (originalType === null) throw new Error("A prepared digest chart has no original type");
  const rejections = [...prepared.rejections];
  let plan = prepared.plan;
  let downgrade: ReturnType<typeof downgradeVisualPlan> = null;
  const downgradeEvidence = { deepest_depth: 0, gate_floor_applied: null as boolean | null };
  if (rejections.length > 0) {
    if (input.exchange.visuals.downgrade_enabled) {
      if (input.publishedMarks === undefined) {
        throw new Error("Configured visual downgrade requires the shard's published mark population");
      }
      downgrade = downgradeVisualPlan(
        plan,
        table,
        input.exchange.visuals,
        input.publishedMarks,
        { rejected: rejections, evidence: downgradeEvidence },
      );
      if (downgrade !== null) plan = downgrade.plan;
    }
    if (downgrade === null) {
      return {
        decision: noneDecision({
          article: input.article,
          exchange: input.exchange,
          decidedAt: input.decidedAt,
          decisionMs: Math.trunc(performance.now() - started),
          reason: "validation_failed",
          rationale: `The chart plan was refused: ${rejections[0]!.check}.`,
          modelReason: prepared.model_reason,
          plan: {
            type: originalType,
            rejections,
            deepestDepth: downgradeEvidence.deepest_depth,
            gateFloorApplied: downgradeEvidence.gate_floor_applied,
          },
        }),
        reply: response.reply,
        candidates,
      };
    }
  }

  const finalRejections = validateVisualPlan(plan, table, input.exchange.visuals);
  if (finalRejections.length > 0) {
    return {
      decision: noneDecision({
        article: input.article,
        exchange: input.exchange,
        decidedAt: input.decidedAt,
        decisionMs: Math.trunc(performance.now() - started),
        reason: "validation_failed",
        rationale: `The chart plan was refused: ${finalRejections[0]!.check}.`,
        modelReason: prepared.model_reason,
        plan: {
          type: originalType,
          rejections: finalRejections,
          deepestDepth: downgradeEvidence.deepest_depth,
          gateFloorApplied: downgradeEvidence.gate_floor_applied,
        },
      }),
      reply: response.reply,
      candidates,
    };
  }

  let compiled: ReturnType<typeof compileVisualChart>;
  try {
    compiled = compileVisualChart(plan, table, input.exchange.visuals);
  } catch (error) {
    if (!(error instanceof VisualCompileError)) throw error;
    return {
      decision: noneDecision({
        article: input.article,
        exchange: input.exchange,
        decidedAt: input.decidedAt,
        decisionMs: Math.trunc(performance.now() - started),
        reason: "validation_failed",
        rationale: `The chart could not be compiled: ${error.message}`.slice(0, 500),
        modelReason: prepared.model_reason,
        plan: {
          type: originalType,
          rejections,
          deepestDepth: downgradeEvidence.deepest_depth,
          gateFloorApplied: downgradeEvidence.gate_floor_applied,
        },
      }),
      reply: response.reply,
      candidates,
    };
  }
  const data = VisualDataSchema.parse(compiled.data);
  const decision = VisualDecisionSchema.parse({
    item_id: input.article.item_id,
    url_key: input.article.url_key,
    kind: "chart",
    rationale: null,
    model_reason: prepared.model_reason,
    spec: serializeVisualData(data),
    data_path: visualDataPath(input.date, input.article.item_id),
    alt_text: compiled.alt_text,
    visual_state: "rendered",
    model_id: input.exchange.runtime.modelId,
    decided_at: input.decidedAt,
    decision_ms: Math.trunc(performance.now() - started),
    asked_the_model: true,
    drafted_chart: true,
    none_reason: null,
    chart_evidence: compiled.evidence,
    planned_type: originalType,
    rendered_type: plan.type,
    downgrade_depth: downgrade?.depth ?? 0,
    deepest_downgrade_depth: downgradeEvidence.deepest_depth,
    rejection_reason: rejections[0]?.check ?? null,
    gate_floor_applied: downgradeEvidence.gate_floor_applied,
    marks: marksForType(data),
  });
  return { decision, reply: response.reply, candidates };
}
