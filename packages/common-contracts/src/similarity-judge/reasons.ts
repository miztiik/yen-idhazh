/** Which display-only model notes are safe to read beside recorded verdicts? */
import { SlugSchema } from "../schemas/primitives";
import { z } from "zod";
import {
  BIDI_OVERRIDES, HYPHENATION_HINT, PLAIN_INVISIBLES, TAG_CHARACTERS,
} from "../source-text/declare-invisible-characters";
import { parseCompactDiagnostic } from "./canonical-json";
import { MAX_CANARY_PAIRS } from "./canaries";

// Format safety ceilings, not the operational decode budget.
export const MAX_REASON_CHARS = 1024;
export const MAX_CANARY_REASONS_CHARS = 65536;
export const MAX_REASON_CANARY_ID_CHARS = 128;
export const ReasonText = z.string().min(1).max(MAX_REASON_CHARS)
  .refine(text => !/[^\x20-\x7e]/.test(text), "Expected printable ASCII");

const HIDDEN = new RegExp(`[${HYPHENATION_HINT}${PLAIN_INVISIBLES}${BIDI_OVERRIDES}${TAG_CHARACTERS}]`, "gu");

/**
 * A model's reason as printable ASCII, never a cause to refuse its verdict. Typography is spelled in ASCII; any other
 * character becomes "?" rather than a transliteration, so another script leaking into a reason stays visible.
 */
export function cleanReason(raw: unknown, maxChars: number) {
  const spelled = (typeof raw === "string" ? raw : "").normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[\p{Pd}\u2212]/gu, "-")
    .replace(/[\u02b9\u02bc\u2018-\u201b\u2032\u2035]/gu, "'")
    .replace(/[\u201c-\u201f]/gu, '"')
    .replace(HIDDEN, "")
    .replace(/\s+/gu, " ");
  const ascii = spelled.replace(/[^\x20-\x7e]/gu, "?");
  const reason = ascii.trim().slice(0, maxChars).trimEnd();
  return { reason, reason_cleaned: raw !== undefined && raw !== reason, reason_other_characters: ascii !== spelled };
}

const CanaryReasons = z.record(SlugSchema.max(MAX_REASON_CANARY_ID_CHARS),
  z.tuple([ReasonText.nullable(), ReasonText.nullable()]))
  .refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= MAX_CANARY_PAIRS);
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
