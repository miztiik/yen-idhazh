/** Which display-only model notes are safe to read beside recorded verdicts? */
import { SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { parseCompactDiagnostic } from "./canonical-similarity-json";

// Format safety ceilings, not the operational decode budget.
export const MAX_REASON_CHARS = 1024;
export const MAX_CANARY_REASONS_CHARS = 65536;
export const MAX_REASON_CANARIES = 12;
export const MAX_REASON_CANARY_ID_CHARS = 128;
export const ReasonText = z.string().min(1).max(MAX_REASON_CHARS)
  .refine(text => !/[^\x20-\x7e]/.test(text), "Expected printable ASCII");
const CanaryReasons = z.record(SlugSchema.max(MAX_REASON_CANARY_ID_CHARS),
  z.tuple([ReasonText.nullable(), ReasonText.nullable()]))
  .refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= MAX_REASON_CANARIES);
export const CanaryReasonsText = z.string().min(1).max(MAX_CANARY_REASONS_CHARS).refine(text => {
  if (text.length > MAX_CANARY_REASONS_CHARS) return false;
  try { CanaryReasons.parse(parseCompactDiagnostic(text)); return true; }
  catch { return false; }
}, { message: "Expected bounded canonical JSON with two nullable printable ASCII reasons per canary", abort: true });

export function canaryReasonsMatchAnswers(reasons: string | null, answers: string | null): boolean {
  if (reasons === null) return true;
  const readings = (answers === null ? {} : JSON.parse(answers)) as Record<string, unknown[]>;
  const notes = JSON.parse(reasons) as Record<string, [string | null, string | null]>;
  return Object.entries(notes).every(([key, pair]) => readings[key] !== undefined
    && pair.every((reason, order) => reason === null || ["NO", "UNCLEAR"].includes(String(readings[key]![order]))));
}
