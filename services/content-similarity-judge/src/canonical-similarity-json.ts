/** Spell inherited Python floats and canonical JSON without changing scores or hash inputs. */
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { compareText } from "./declare-similarity-preparation";

interface JsonLexemes {
  rawJSON(text: string): unknown;
  isRawJSON(value: unknown): boolean;
  parse(text: string, reviver: (key: string, value: unknown, context?: { source: string }) => unknown): unknown;
}
const json = JSON as unknown as JsonLexemes;

export { pythonFloat };

export const jsonFloat = (value: number) => json.rawJSON(pythonFloat(value));

export function canonicalSimilarityJson(value: unknown, pretty: boolean): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry) && !json.isRawJSON(entry)) {
      return Object.fromEntries(Object.entries(entry).sort(([a], [b]) => compareText(a, b)));
    }
    return entry;
  }, pretty ? 2 : undefined).replace(/[\u007f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)
    + (pretty ? "\n" : "");
}

export function canonicalDiagnosticLexemes(text: string): unknown {
  const typed = json.parse(text, (_key, value, context) => {
    if (typeof value !== "number") return value;
    const source = context!.source;
    return /[.eE]/.test(source) ? jsonFloat(value) : json.rawJSON(BigInt(source).toString());
  });
  if (canonicalSimilarityJson(typed, false) !== text) throw new Error("Similarity diagnostic text is not canonical JSON");
  return typed;
}

export function parseCompactDiagnostic(text: string): unknown {
  canonicalDiagnosticLexemes(text);
  return JSON.parse(text) as unknown;
}
