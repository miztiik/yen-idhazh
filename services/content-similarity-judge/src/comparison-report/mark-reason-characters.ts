/** Which characters or edits made a model's reason break the printable-ASCII rule, and where are they? */
import type { ReasonChange } from "./declare-report-page";

export type ReasonPart = { text: string } | { char: string; code: string; change: ReasonChange };

const QUOTES = /[\u00ab\u00bb\u02b9\u02bb\u02bc\u2018-\u201f\u2032\u2033\u2035\u2036\u2039\u203a\uff02\uff07]/u;

/** The kind of one character outside printable ASCII, or null for a printable ASCII one. */
export function classifyCharacter(char: string): ReasonChange | null {
  const point = char.codePointAt(0)!;
  if (point >= 0x20 && point <= 0x7e) return null;
  if (/[\p{Pd}\u2212]/u.test(char)) return "dash";
  if (QUOTES.test(char)) return "quote mark";
  if (/[\p{Zs}\p{Cc}\p{Cf}]/u.test(char)) return "spacing";
  if (/\p{Emoji_Presentation}/u.test(char) || (/\p{Extended_Pictographic}/u.test(char) && point >= 0x2190)) return "emoji";
  if (/\p{Script=Latin}/u.test(char) || /\p{M}/u.test(char)) return "accent";
  if (/\p{L}/u.test(char) && !/\p{Script=Common}/u.test(char)) return "other script";
  return "symbol";
}

const codeOf = (char: string) => `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** The raw reason split into plain runs and the characters that break the rule, each with its code point. */
export function markRawReason(raw: string): ReasonPart[] {
  const parts: ReasonPart[] = [];
  for (const char of raw) {
    const change = classifyCharacter(char);
    const last = parts.at(-1);
    if (change) parts.push({ char, code: codeOf(char), change });
    else if (last && "text" in last) last.text += char;
    else parts.push({ text: char });
  }
  return parts;
}

/** Every kind of change the raw reason needed to become the kept one, which is null when it was refused outright. */
export function listReasonChanges(raw: string | null, kept: string | null, maxChars: number): ReasonChange[] {
  if (raw === null || raw.trim() === "") return ["missing"];
  const changes = new Set<ReasonChange>();
  for (const char of raw) {
    const change = classifyCharacter(char);
    if (change) changes.add(change);
  }
  if (/\s{2,}|^\s|\s$/u.test(raw)) changes.add("spacing");
  if (kept !== null && raw.length > maxChars && kept.length < raw.length) changes.add("length");
  return [...changes];
}
