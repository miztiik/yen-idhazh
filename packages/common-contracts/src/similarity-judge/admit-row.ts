/** Admit contract-only judge ledger cells with historical and writer-context rules. */
import { z } from "zod";
import { writeEventLine } from "../write-event-line";
import { readDiagnostic } from "./diagnostics";
import { evidenceThrough, JudgeFeedback } from "./history";
import { SimilarityPairRowSchema, type SimilarityPairRow } from "./pair-row";
import { DrawSamplingSchema, sameAttempt, type DrawAttempt } from "./preparation";
import {
  SimilarityThresholdStoredRowSchema, withoutRetiredThresholdColumns, type SimilarityThresholdRow,
} from "./threshold-row";

export type SimilarityJudgeLedger = "pair-verdicts" | "threshold-history";
export type SimilarityJudgeAdmissionContext = DrawAttempt & { mode: "stored" | "write" };

// These policy stamps identify chat responses, which never emitted first-token diagnostics.
const CHAT_DIAGNOSTIC_POLICIES = new Set(["2026-12-10", "2026-12-21"]);
const NativePairRowSchema = SimilarityPairRowSchema.refine(row =>
  !CHAT_DIAGNOSTIC_POLICIES.has(row.judge_policy_version ?? "")
  || row.first_token_margin === null && row.first_token_probabilities === null,
"Chat verdicts do not carry first-token diagnostics");

function checkedFeedback(value: unknown, row: Record<string, unknown>, context: SimilarityJudgeAdmissionContext) {
  if (typeof value !== "string" || typeof row.date !== "string" || typeof row.run_id !== "string") {
    throw new Error("Judge feedback needs compact JSON and its enclosing date and run");
  }
  if (row.run_id !== context.run_id || context.mode === "stored" && row.date !== context.date) {
    throw new Error("Judge feedback does not match its writer context");
  }
  const feedback = readDiagnostic(value, JudgeFeedback);
  if (!evidenceThrough(feedback, { date: row.date, run_id: row.run_id, attempt: context.attempt })) {
    throw new Error("Judge feedback names future evidence");
  }
}

function admitThreshold(value: unknown, context: SimilarityJudgeAdmissionContext): SimilarityThresholdRow {
  let raw = context.mode === "stored" ? withoutRetiredThresholdColumns(value) : value;
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const cells = raw as Record<string, unknown>;
    if (cells.judge_feedback != null) {
      try {
        checkedFeedback(cells.judge_feedback, cells, context);
      } catch (error) {
        if (context.mode === "write") throw error;
        writeEventLine({
          stage: "review-thresholds", reason: "invalid_stored_judge_feedback",
          date: context.date, run_id: context.run_id, attempt: context.attempt,
        });
        raw = { ...cells, judge_feedback: null };
      }
    }
  }
  const row = SimilarityThresholdStoredRowSchema.parse(raw);
  if (context.mode === "stored" && row.draw_sampling !== null
    && !sameAttempt(readDiagnostic(row.draw_sampling, DrawSamplingSchema), context)) {
    throw new Error("Threshold draw does not match its stored date, run and attempt");
  }
  return row;
}

export function admitSimilarityJudgeRow(
  ledger: "pair-verdicts", value: unknown, context: SimilarityJudgeAdmissionContext,
): SimilarityPairRow;
export function admitSimilarityJudgeRow(
  ledger: "threshold-history", value: unknown, context: SimilarityJudgeAdmissionContext,
): SimilarityThresholdRow;
export function admitSimilarityJudgeRow(
  ledger: SimilarityJudgeLedger, value: unknown, context: SimilarityJudgeAdmissionContext,
): Record<string, unknown>;
export function admitSimilarityJudgeRow(
  ledger: SimilarityJudgeLedger, value: unknown, context: SimilarityJudgeAdmissionContext,
): Record<string, unknown> {
  const mode = z.enum(["stored", "write"]).parse(context.mode);
  if (ledger === "pair-verdicts") return NativePairRowSchema.parse(value);
  if (ledger === "threshold-history") return admitThreshold(value, { ...context, mode });
  throw new Error("Unknown similarity judge ledger");
}
