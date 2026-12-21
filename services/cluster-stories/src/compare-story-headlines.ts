/** Distinguish a matching reduced headline, a contradictory figure, and neither. */
import { ratioToFloat, roundToEven } from "@idhazh/common-contracts/story-draw/ratio";
import { DECIMAL, SPACE, WORD, publishedCasefold } from "./story-unicode";

type Figure = { value: number; significant: number };
export type StoryKey = { shape: string; numbers: Figure[] };
const scales: Readonly<Record<string, number>> = {
  k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9,
  tn: 1e12, trillion: 1e12, lakh: 1e5, crore: 1e7,
};
// Python's Unicode ignore-case includes dotless i, but it is not a valid scale.
const scaleWords = "bn|b|k|m|mn|tn|thousand|million|billion|trillion|crore|lakh".replaceAll("i", "[i\\u0131]");
const boundary = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;
const written = new RegExp(`(?<![${WORD}.])([${DECIMAL}][${DECIMAL},]*(?:\\.[${DECIMAL}]+)?)[${SPACE}]*(${scaleWords})?${boundary}`, "dgu");
const decimal = new RegExp(DECIMAL, "u");
const word = new RegExp(`[${WORD}]`, "u");
const noise = new RegExp(`[^${WORD}]+`, "gu");
const reduce = (title: string) => publishedCasefold(title).replace(noise, " ").trim();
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
  if (multiplier === undefined) throw new RangeError("Story headline uses an unrecognized number scale");
  return {
    value: Number([...plain].map(decimalDigit).join("")) * multiplier,
    significant: [...plain.replace(".", "").replace(/^0+/, "")].length || 1,
  };
}

function takeFigures(folded: string, numbers: Figure[]): string {
  // Bun's regex lookbehind does not see a supplementary letter as one word character.
  // Match on one code unit per scalar, then read the figures and words from the original.
  const points = [...folded];
  const tokenView = points.map(point =>
    point.length === 1 ? point : decimal.test(point) ? "0" : word.test(point) ? "_" : "!",
  ).join("");
  let copied = 0;
  const result: string[] = [];
  for (const match of tokenView.matchAll(written)) {
    const [start, end] = match.indices![0]!;
    const [firstDigit, lastDigit] = match.indices![1]!;
    result.push(points.slice(copied, start).join(""), " ");
    numbers.push(figure(points.slice(firstDigit, lastDigit).join(""), match[2]));
    copied = end;
  }
  return result.join("") + points.slice(copied).join("");
}

export function storyKey(title: string): StoryKey | undefined {
  const numbers: Figure[] = [];
  const shape = reduce(takeFigures(publishedCasefold(title), numbers));
  return shape && shape !== untitled ? { shape, numbers } : undefined;
}

function roundSignificant(value: number, significant: number): number {
  if (value === 0) return 0;
  if (!Number.isFinite(value)) throw new RangeError("Story headline figure is outside the finite range");
  const places = Math.floor(Math.log10(value)) - significant + 1;
  // Python round(x, ndigits) leaves the input unchanged past the binary64 precision bound.
  if (places < -323) return value;
  floatBits.setFloat64(0, value);
  const bits = floatBits.getBigUint64(0);
  const rawExponent = Number((bits >> 52n) & 0x7ffn);
  const exponent = (rawExponent || 1) - 1075;
  const mantissa = (bits & ((1n << 52n) - 1n)) + (rawExponent === 0 ? 0n : 1n << 52n);
  const n = exponent >= 0 ? mantissa << BigInt(exponent) : mantissa;
  const d = exponent < 0 ? 1n << BigInt(-exponent) : 1n;
  const scale = 10n ** BigInt(Math.abs(places));
  const rounded = places < 0
    ? ratioToFloat(roundToEven(n * scale, d), scale)
    : ratioToFloat(roundToEven(n, d * scale) * scale, 1n);
  if (!Number.isFinite(rounded)) throw new RangeError("Rounded story headline figure is outside the finite range");
  return rounded;
}

export function compareHeadlines(left?: StoryKey, right?: StoryKey): "match" | "clash" | undefined {
  if (!left || !right || left.shape !== right.shape || left.numbers.length !== right.numbers.length) return;
  const agree = left.numbers.every((one, index) => {
    const other = right.numbers[index]!;
    const precision = Math.min(one.significant, other.significant);
    return roundSignificant(one.value, precision) === roundSignificant(other.value, precision);
  });
  return agree ? "match" : "clash";
}
