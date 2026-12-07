/** Spell inherited Python floats and canonical JSON without changing scores or hash inputs. */
import { compareText } from "./declare-similarity-preparation";

interface JsonLexemes {
  rawJSON(text: string): unknown;
  isRawJSON(value: unknown): boolean;
  parse(text: string, reviver: (key: string, value: unknown, context?: { source: string }) => unknown): unknown;
}
const json = JSON as unknown as JsonLexemes;

export function pythonFloat(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Similarity cannot serialize a non-finite float");
  if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";
  const [significand, power] = Math.abs(value).toString().split("e");
  const [whole, decimal = ""] = significand!.split(".");
  const raw = whole + decimal;
  const digits = raw.replace(/^0+/, "").replace(/0+$/, "");
  const exponent = Number(power ?? 0) + whole!.length - (raw.length - raw.replace(/^0+/, "").length) - 1;
  const sign = value < 0 ? "-" : "";
  if (exponent < -4 || exponent >= 16) {
    const fraction = digits.length > 1 ? `.${digits.slice(1)}` : "";
    return `${sign}${digits[0]}${fraction}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  if (exponent < 0) return `${sign}0.${"0".repeat(-exponent - 1)}${digits}`;
  const split = exponent + 1;
  return split >= digits.length
    ? `${sign}${digits.padEnd(split, "0")}.0`
    : `${sign}${digits.slice(0, split)}.${digits.slice(split)}`;
}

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
