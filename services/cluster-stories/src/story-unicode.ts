/** Match the publisher's Unicode 15.0 text predicates and normalization. */
import { FOLD_EXCEPTIONS, FOLD_RANGES, UNASSIGNED } from "./unicode-15-data";

export const WORD = "\\p{L}\\p{N}_";
export const DECIMAL = "\\p{Nd}";
// Python includes the information separators but not the byte order mark.
export const SPACE = "\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

const hex = (text: string) => Number.parseInt(text, 16);
const entries = (text: string) => text.trim().split(/\s+/);
const unassignedScalars = `[${entries(UNASSIGNED).map(span =>
  span.split("-").map(point => `\\u{${point}}`).join("-")).join("")}]`;
const unknown = new RegExp(unassignedScalars, "gu");
const unknownParts = new RegExp(`(${unassignedScalars})`, "u");
const alnum = /[\p{L}\p{N}]/u;
const spaces = new RegExp(`[${SPACE}]+`, "u");

// The modifier tests normalization; the Kawi letter tests classification.
if ("\u{1e030}".normalize("NFKC") !== "\u0430" || !alnum.test("\u{11f04}")) {
  throw new Error("Story scoring requires Unicode 15.0 normalization and classification");
}

// Mask newer assignments before NFKC. Unassigned scalars are nonword boundaries.
export const publishedScalars = (text: string) => text.replace(unknown, "\ufffd");
export const containsPublishedAlnum = (text: string) => alnum.test(publishedScalars(text));
export const splitPublishedWords = (text: string) => text.split(spaces).filter(Boolean);
export const publishedLower = (text: string) =>
  text.split(unknownParts).map((part, index) => index % 2 ? part : part.toLowerCase()).join("");

const folds = new Map<number, string>();
for (const range of entries(FOLD_RANGES)) {
  const [first, last, stride, delta] = range.split(":").map((part, index) => index < 2 ? hex(part) : Number(part));
  for (let point = first!; point <= last!; point += stride!) {
    folds.set(point, String.fromCodePoint(point + delta!));
  }
}
for (const entry of entries(FOLD_EXCEPTIONS)) {
  const [point, output] = entry.split(":");
  folds.set(hex(point!), String.fromCodePoint(...output!.split(",").map(hex)));
}

export function publishedCasefold(text: string): string {
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  return [...publishedScalars(text).normalize("NFKC")]
    .map(char => folds.get(char.codePointAt(0)!) ?? char).join("");
}
