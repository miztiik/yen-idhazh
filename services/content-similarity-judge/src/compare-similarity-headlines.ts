/** Distinguish an identical reduced headline, a contradictory figure, and neither. */
import { absInt, ratioToFloat, roundToEven } from "./exact-similarity-ratio";
import { DECIMAL, SPACE, WORD, publishedCasefold, unicode15Words } from "./similarity-unicode";

type Figure = { value: number; significant: number };
export type StoryKey = { shape: string; numbers: Figure[] };
const scales: Readonly<Record<string, number>> = {
  k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9,
  tn: 1e12, trillion: 1e12, lakh: 1e5, crore: 1e7,
};
// Python's Unicode ignore-case includes dotless i; no scale spelling may silently reinterpret it.
const scaleWords = "bn|b|k|m|mn|tn|thousand|million|billion|trillion|crore|lakh".replaceAll("i", "[i\\u0131]");
const written = new RegExp(`(?<![${WORD}.])([${DECIMAL}][${DECIMAL},]*(?:\\.[${DECIMAL}]+)?)[${SPACE}]*(${scaleWords})?(?![${WORD}])`, "gu");
const decimal = new RegExp(DECIMAL, "u");
const noise = new RegExp(`[^${WORD}]+`, "gu");
const reduce = (title: string) => unicode15Words(publishedCasefold(title)).replace(noise, " ").trim();
const untitled = reduce("Untitled item");
const floatBits = new DataView(new ArrayBuffer(8));

function decimalDigit(char: string): string {
  if (char <= "9" || !decimal.test(char)) return char;
  const value = char.codePointAt(0)!;
  let first = value;
  while (decimal.test(String.fromCodePoint(first - 1))) first--;
  return String((value - first) % 10);
}

function figure(digits: string, scale?: string): Figure {
  const plain = digits.replaceAll(",", "");
  const multiplier = scale === undefined ? 1 : scales[scale];
  if (multiplier === undefined) throw new Error("Similarity headline uses an unrecognized number scale");
  const value = Number([...plain].map(decimalDigit).join("")) * multiplier;
  if (!Number.isFinite(value)) throw new Error("Similarity headline has a figure outside the finite range");
  return { value, significant: [...plain.replace(".", "").replace(/^0+/, "")].length || 1 };
}

export function storyKey(title: string): StoryKey | undefined {
  const numbers: Figure[] = [];
  const shape = reduce(unicode15Words(publishedCasefold(title)).replace(written, (_match, digits: string, scale?: string) => {
    numbers.push(figure(digits, scale));
    return " ";
  }));
  return shape && shape !== untitled ? { shape, numbers } : undefined;
}

function roundSignificant(value: number, significant: number): number {
  if (value === 0) return 0;
  const places = Math.floor(Math.log10(value)) - significant + 1;
  floatBits.setFloat64(0, value);
  const bits = floatBits.getBigUint64(0);
  const rawExponent = Number((bits >> 52n) & 0x7ffn);
  const exponent = (rawExponent || 1) - 1075;
  const mantissa = (bits & ((1n << 52n) - 1n)) + (rawExponent === 0 ? 0n : 1n << 52n);
  const n = exponent >= 0 ? mantissa << BigInt(exponent) : mantissa;
  const d = exponent < 0 ? 1n << BigInt(-exponent) : 1n;
  const scale = 10n ** absInt(BigInt(places));
  return places < 0
    ? ratioToFloat(roundToEven(n * scale, d), scale)
    : ratioToFloat(roundToEven(n, d * scale) * scale, 1n);
}

export function compareHeadlines(left?: StoryKey, right?: StoryKey): "match" | "clash" | undefined {
  if (!left || !right || left.shape !== right.shape || left.numbers.length !== right.numbers.length) return;
  const agree = left.numbers.every((one, i) => {
    const other = right.numbers[i]!;
    if (one.value === other.value) return true;
    const precision = Math.min(one.significant, other.significant);
    return roundSignificant(one.value, precision) === roundSignificant(other.value, precision);
  });
  return agree ? "match" : "clash";
}
