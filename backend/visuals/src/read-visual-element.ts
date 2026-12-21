/** Read persisted visual element payloads and re-read their source-backed values. */
import {
  VisualElementSchema,
  VisualElementTableSchema,
  type VisualElement,
  type VisualElementTable,
} from "./declare-visual-elements";

const MAGNITUDES: Readonly<Record<string, bigint>> = {
  thousand: 1_000n,
  lakh: 100_000n,
  lakhs: 100_000n,
  million: 1_000_000n,
  mn: 1_000_000n,
  crore: 10_000_000n,
  crores: 10_000_000n,
  billion: 1_000_000_000n,
  bn: 1_000_000_000n,
  trillion: 1_000_000_000_000n,
  tn: 1_000_000_000_000n,
};
const COMPACT_MAGNITUDES: Readonly<Record<string, bigint>> = {
  k: 1_000n,
  m: 1_000_000n,
  b: 1_000_000_000n,
};
const NOT_A_UNIT = new Set(
  "a an and are as at be been before but by during for from had has have he her his in is it its more most of on or over per said says she should such than that the their then there these they this to under until up was we were what when which while who will with would you".split(
    " ",
  ),
);
const MAGNITUDE_WORDS = Object.keys(MAGNITUDES);
const MAGNITUDE_AND_PERCENT_WORDS = [
  ...MAGNITUDE_WORDS,
  "percent",
  "per cent",
].join("|");
const NUMBER_VALUE =
  String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const NO_CURRENCY_NUMBER = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.-])(?<sign>-)?(?<value>${NUMBER_VALUE})` +
    String.raw`(?:\s*(?<magnitude>%|(?:${MAGNITUDE_AND_PERCENT_WORDS})\b))?` +
    String.raw`\s*(?<unit>[a-zA-Z][a-zA-Z-]*)?`,
  "diu",
);
const CURRENCY_NUMBER = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.-])(?<currency>[$\u00a3\u20ac\u20b9]\s?)(?<sign>-)?` +
    String.raw`(?<value>${NUMBER_VALUE})` +
    String.raw`(?:\s*(?<magnitude>%|(?:${MAGNITUDE_AND_PERCENT_WORDS})\b)|(?<currency_suffix>\w+))?` +
    String.raw`\s*(?<unit>[a-zA-Z][a-zA-Z-]*)?`,
  "diu",
);
const FOLLOWING_MAGNITUDE = new RegExp(String.raw`^[\s-]+(?:${MAGNITUDE_WORDS.join("|")})\b`, "iu");

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};
const MONTH_WORDS = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DATE_BOUNDARY = String.raw`(?<![\p{L}\p{N}_.,$\u00a3\u20ac\u20b9-])(?<![$\u00a3\u20ac\u20b9]\s)`;
const DATE_TRAIL = String.raw`(?![\p{L}\p{N}_-])(?![.,]\d)`;
const ISO_DATE = new RegExp(
  String.raw`^${DATE_BOUNDARY}(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})${DATE_TRAIL}`,
  "iu",
);
const DMY_DATE = new RegExp(
  String.raw`^${DATE_BOUNDARY}(?<day>\d{1,2})(?:st|nd|rd|th)?\s+(?<month>${MONTH_WORDS})\.?,?\s+(?<year>\d{4})${DATE_TRAIL}`,
  "iu",
);
const MDY_DATE = new RegExp(
  String.raw`^${DATE_BOUNDARY}(?<month>${MONTH_WORDS})\.?\s+(?<day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?<year>\d{4})${DATE_TRAIL}`,
  "iu",
);
const BARE_YEAR = new RegExp(String.raw`^${DATE_BOUNDARY}(?<year>\d{4})${DATE_TRAIL}`, "iu");

function decimalParts(raw: string): { sign: string; digits: bigint; scale: number } | null {
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(raw);
  if (!match) return null;
  const fraction = match[3] ?? "";
  return {
    sign: match[1]!,
    digits: BigInt(`${match[2]!}${fraction}`),
    scale: fraction.length,
  };
}

function formatDecimal(sign: string, digits: bigint, scale: number): string {
  let value = digits.toString();
  if (scale > 0) {
    value = value.padStart(scale + 1, "0");
    const split = value.length - scale;
    value = `${value.slice(0, split)}.${value.slice(split)}`.replace(/0+$/, "").replace(/\.$/, "");
  }
  if (digits === 0n) return sign === "-" ? "-0" : "0";
  return sign === "-" ? `-${value}` : value;
}

function normaliseUnit(unit: string): string {
  const lowered = unit.trim().toLowerCase();
  return lowered.length > 3 && lowered.endsWith("s") && !lowered.endsWith("ss")
    ? lowered.slice(0, -1)
    : lowered;
}

function readQuantity(excerpt: string): string | null {
  const hasCurrency = /^[$\u00a3\u20ac\u20b9]\s?/u.test(excerpt);
  const match = (hasCurrency ? CURRENCY_NUMBER : NO_CURRENCY_NUMBER).exec(excerpt);
  if (!match?.groups) return null;
  const groups = match.groups;
  let decimal = decimalParts((groups.value ?? "").replaceAll(",", ""));
  if (decimal === null) return null;

  const compact = (groups.currency_suffix ?? "").toLowerCase();
  if (compact && COMPACT_MAGNITUDES[compact] === undefined) return null;
  let word = normaliseUnit(groups.unit ?? "");
  if (groups.currency && COMPACT_MAGNITUDES[word] !== undefined) return null;
  if (NOT_A_UNIT.has(word) || Array.from(word).length > 32) word = "";

  const suffix = (groups.magnitude ?? "").toLowerCase();
  if (suffix === "%" || suffix === "percent" || suffix === "per cent") {
    return formatDecimal(groups.sign === "-" ? "-" : "", decimal.digits, decimal.scale);
  }
  if (compact || suffix) {
    const consumed =
      compact
        ? match.indices?.groups?.currency_suffix?.[1] ?? match[0].length
        : match.indices?.groups?.magnitude?.[1] ?? match[0].length;
    if (FOLLOWING_MAGNITUDE.test(excerpt.slice(consumed))) return null;
    const factor = compact ? COMPACT_MAGNITUDES[compact] : MAGNITUDES[suffix];
    if (factor === undefined) return null;
    decimal = { ...decimal, digits: decimal.digits * factor };
  }
  return formatDecimal(
    groups.sign === "-" ? "-" : "",
    decimal.digits,
    decimal.scale,
  );
}

function dateValue(excerpt: string): string | null {
  const matched =
    ISO_DATE.exec(excerpt) ??
    DMY_DATE.exec(excerpt) ??
    MDY_DATE.exec(excerpt) ??
    BARE_YEAR.exec(excerpt);
  if (!matched?.groups) return null;
  const { year, month, day } = matched.groups;
  if (year === undefined) return null;
  if (month === undefined) {
    const value = Number(year);
    return value >= 1900 && value <= 2100 ? year : null;
  }
  const monthNumber = /^\d{2}$/.test(month) ? Number(month) : MONTHS[month.toLowerCase()];
  const dayNumber = Number(day);
  const yearNumber = Number(year);
  if (
    yearNumber < 1 ||
    monthNumber === undefined ||
    monthNumber < 1 ||
    monthNumber > 12 ||
    dayNumber < 1
  ) {
    return null;
  }
  const leap = yearNumber % 4 === 0 && (yearNumber % 100 !== 0 || yearNumber % 400 === 0);
  const daysInMonth = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][monthNumber - 1];
  if (daysInMonth === undefined || dayNumber > daysInMonth) return null;
  return `${year}-${String(monthNumber).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`;
}

export function readVisualElement(value: unknown): VisualElement {
  return VisualElementSchema.parse(value);
}

export function readVisualElementTable(value: unknown): VisualElementTable {
  return VisualElementTableSchema.parse(value);
}

/** Re-read exactly the Tier 1 value a quantity/date excerpt states. */
export function readVisualElementValue(
  kind: VisualElement["kind"],
  excerpt: string,
): string | null {
  if (kind === "quantity") return readQuantity(excerpt);
  if (kind === "date") return dateValue(excerpt);
  return null;
}
