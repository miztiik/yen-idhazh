/** Preserve the publisher's headline normalization on every supported runner. */
import { FOLD_EXCEPTIONS, FOLD_RANGES, UNASSIGNED } from "./unicode-15-data";

export const WORD = "\\p{L}\\p{N}_";
export const DECIMAL = "\\p{Nd}";
export const SPACE = "\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

const words = (text: string) => text.trim().split(/\s+/);
const hex = (text: string) => Number.parseInt(text, 16);
const unknown = new RegExp(`[${words(UNASSIGNED).map(span =>
  span.split("-").map(point => `\\u{${point}}`).join("-")).join("")}]`, "gu");
const alnum = /[\p{L}\p{N}]/u;

// Mask newer assignments before NFKC. Normalization is stable for inputs
// assigned in 15.0; replacing an unassigned scalar preserves its nonword boundary.
const publishedScalars = (text: string) => text.replace(unknown, "\ufffd");
export const containsPublishedAlnum = (text: string) => alnum.test(publishedScalars(text));

const folds = new Map<number, string>();
for (const range of words(FOLD_RANGES)) {
  const [first, last, stride, delta] = range.split(":");
  for (let point = hex(first!); point <= hex(last!); point += Number(stride)) {
    folds.set(point, String.fromCodePoint(point + Number(delta)));
  }
}
for (const entry of words(FOLD_EXCEPTIONS)) {
  const [point, output] = entry.split(":");
  folds.set(hex(point!), String.fromCodePoint(...output!.split(",").map(hex)));
}

export function requireSimilarityUnicode(): void {
  // A modifier added in 15.0 checks the normalization floor; a Kawi letter
  // checks the separate regex engine. Version labels differ between platforms.
  if ("\u{1e030}".normalize("NFKC") !== "\u0430" || !alnum.test("\u{11f04}")) {
    throw new Error("Similarity preparation needs Unicode 15.0 normalization and classification");
  }
}

export function publishedCasefold(text: string): string {
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  return [...publishedScalars(text).normalize("NFKC")].map(char => folds.get(char.codePointAt(0)!) ?? char).join("");
}
