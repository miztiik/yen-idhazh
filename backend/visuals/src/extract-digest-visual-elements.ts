/** Extract source-backed quantity and date spans for a digest visual plan. */
import { createHash } from "node:crypto";
import { deriveUrlKey } from "@idhazh/common-contracts";
import { VisualElementTableSchema } from "./declare-visual-elements";
import type { VisualElement, VisualElementTable } from "./declare-visual-elements";
import { readVisualElementValue } from "./read-visual-element";

const MAGNITUDES = [
  "thousand", "lakh", "lakhs", "million", "mn", "crore", "crores",
  "billion", "bn", "trillion", "tn",
] as const;
const PERCENT_WORDS = ["percent", "per cent"] as const;
const CURRENCY = String.raw`[$\u00a3\u20ac\u20b9]`;
const NUMBER_VALUE = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MAGNITUDE = `(?:${MAGNITUDES.join("|")})`;
const PERCENT = `(?:${PERCENT_WORDS.join("|")})`;
const NUMBER_SUFFIX = `(?:%|${MAGNITUDE}\\b|${PERCENT}\\b)`;
const NUMBER_NO_CURRENCY = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.-])(?<sign>-)?(?<value>${NUMBER_VALUE})` +
    String.raw`(?:\s*(?<magnitude>${NUMBER_SUFFIX}))?` +
    String.raw`\s*(?<unit>[a-zA-Z][a-zA-Z-]*)?`,
  "giu",
);
const NUMBER_CURRENCY = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.-])(?<currency>${CURRENCY}\s?)(?<sign>-)?` +
    String.raw`(?<value>${NUMBER_VALUE})` +
    String.raw`(?:\s*(?<magnitude>${NUMBER_SUFFIX})|(?<currency_suffix>\w+))?` +
    String.raw`\s*(?<unit>[a-zA-Z][a-zA-Z-]*)?`,
  "giu",
);
const FOLLOWING_MAGNITUDE = new RegExp(
  String.raw`^[\s-]+${MAGNITUDE}\b`,
  "iu",
);
const DATE_BOUNDARY = String.raw`(?<![\p{L}\p{N}_.,$\u00a3\u20ac\u20b9-])(?<![$\u00a3\u20ac\u20b9]\s)`;
const DATE_TRAIL = String.raw`(?![\p{L}\p{N}_-])(?![.,]\d)`;
const MONTHS: Readonly<Record<string, number>> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3,
  april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10,
  oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const MONTH_WORDS = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DATE_PATTERN = new RegExp(
  String.raw`${DATE_BOUNDARY}(?:` +
    String.raw`(?<iso_year>\d{4})-(?<iso_month>\d{2})-(?<iso_day>\d{2})` +
    String.raw`|(?<dmy_day>\d{1,2})(?:st|nd|rd|th)?\s+(?<dmy_month>${MONTH_WORDS})\.?,?\s+(?<dmy_year>\d{4})` +
    String.raw`|(?<mdy_month>${MONTH_WORDS})\.?\s+(?<mdy_day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?<mdy_year>\d{4})` +
    String.raw`|(?<year>\d{4})` +
    String.raw`)${DATE_TRAIL}`,
  "giu",
);
const NOT_A_UNIT = new Set(
  "a an and are as at be been before but by during for from had has have he her his in is it its more most of on or over per said says she should such than that the their then there these they this to under until up was we were what when which while who will with would you".split(" "),
);
const MAX_VALUE_LENGTH = 40;
const MAX_UNIT_LENGTH = 32;

export type DigestElementMention = {
  label: string;
  start_char: number;
  end_char: number;
};

export type DigestElementLabelKinds = Readonly<Record<string, "entity" | "place" | "not_quantity">>;
export type DigestVisualElementInput = {
  item_id: string;
  canonical_url: string;
  text: string;
  mentions: readonly DigestElementMention[];
  label_kinds: DigestElementLabelKinds;
  max_per_article: number;
};

type SpanElement = VisualElement;
type CandidatePass = { elements: SpanElement[]; found: number };

export class SpanDriftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpanDriftError";
  }
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function codePointSlice(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join("");
}

function codePointOffset(text: string, offset: number): number {
  return codePointLength(text.slice(0, offset));
}

function sentenceBoundaries(text: string): number[] {
  return [...text.matchAll(/(?<=[.!?])[\s\n]+/gu)]
    .map(match => codePointOffset(text, match.index! + match[0].length));
}

function sentenceIndex(boundaries: readonly number[], start: number): number {
  let low = 0;
  let high = boundaries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (boundaries[middle]! <= start) low = middle + 1;
    else high = middle;
  }
  return low;
}

function quantityEnd(match: RegExpExecArray, text: string): number | null {
  const groups = match.groups;
  if (!groups) return null;
  const rawMatch = match[0];
  const valueStart = rawMatch.indexOf(groups.value ?? "");
  if (valueStart < 0) return null;
  const suffix = groups.magnitude;
  const compact = groups.currency_suffix?.toLowerCase();
  let spanLength = valueStart + (groups.value?.length ?? 0);

  if (suffix === "%" || suffix?.toLowerCase() === "percent" || suffix?.toLowerCase() === "per cent") {
    spanLength = rawMatch.lastIndexOf(suffix) + suffix.length;
  } else if (suffix !== undefined || compact !== undefined) {
    const token = groups.currency_suffix ?? suffix!;
    spanLength = rawMatch.lastIndexOf(token) + token.length;
    if (FOLLOWING_MAGNITUDE.test(text.slice(match.index! + spanLength))) return null;
  } else if (groups.unit !== undefined) {
    const unit = groups.unit.toLowerCase();
    if (!NOT_A_UNIT.has(unit) && codePointLength(unit) <= MAX_UNIT_LENGTH && !groups.currency) {
      spanLength = rawMatch.lastIndexOf(groups.unit) + groups.unit.length;
    }
  }
  return match.index! + spanLength;
}

function validQuantity(match: RegExpExecArray, text: string): {
  spanStart: number;
  spanEnd: number;
  value: string;
  unit: string | null;
} | null {
  const groups = match.groups;
  if (!groups?.value) return null;
  if (!groups.currency && match.index! > 0) {
    const previous = text.slice(0, match.index!).match(/[$\u00a3\u20ac\u20b9]\s*$/u);
    if (previous) return null;
  }
  if (groups.currency_suffix !== undefined && !["k", "m", "b"].includes(groups.currency_suffix.toLowerCase())) {
    return null;
  }
  const unitWord = (groups.unit ?? "").trim().toLowerCase();
  if (groups.currency && ["k", "m", "b"].includes(unitWord)) return null;
  const spanEndUnit = quantityEnd(match, text);
  if (spanEndUnit === null) return null;
  const spanStart = codePointOffset(text, match.index!);
  const spanEnd = codePointOffset(text, spanEndUnit);
  const excerpt = codePointSlice(text, spanStart, spanEnd);
  const value = readVisualElementValue("quantity", excerpt);
  if (value === null || codePointLength(value) > MAX_VALUE_LENGTH) return null;
  const magnitude = groups.magnitude?.toLowerCase();
  const unit = magnitude === "%" || magnitude === "percent" || magnitude === "per cent"
    ? "%"
    : groups.currency?.trim() ?? (unitWord && !NOT_A_UNIT.has(unitWord) && codePointLength(unitWord) <= MAX_UNIT_LENGTH
      ? unitWord.length > 3 && unitWord.endsWith("s") && !unitWord.endsWith("ss")
        ? unitWord.slice(0, -1)
        : unitWord
      : null);
  return { spanStart, spanEnd, value, unit: unit || null };
}

function quantityCandidates(text: string, limit: number, boundaries: readonly number[]): CandidatePass {
  const elements: SpanElement[] = [];
  let found = 0;
  const patterns = [NUMBER_CURRENCY, NUMBER_NO_CURRENCY];
  const matches = patterns.flatMap(pattern => {
    pattern.lastIndex = 0;
    return [...text.matchAll(pattern)];
  }).sort((left, right) => left.index! - right.index!);
  let previousEnd = -1;
  for (const match of matches) {
    if (match.index! < previousEnd) continue;
    const read = validQuantity(match, text);
    if (read === null) continue;
    found += 1;
    previousEnd = match.index! + match[0].length;
    if (elements.length >= limit) continue;
    const excerpt = codePointSlice(text, read.spanStart, read.spanEnd);
    elements.push({
      element_id: `quantity-${read.spanStart}-${read.spanEnd}`,
      kind: "quantity",
      span_start: read.spanStart,
      span_end: read.spanEnd,
      span_excerpt: excerpt,
      value: read.value,
      unit: read.unit,
      sentence_index: sentenceIndex(boundaries, read.spanStart),
      extractor: "regex",
    } as SpanElement);
  }
  return { elements, found };
}

function validDate(match: RegExpExecArray, text: string): {
  spanStart: number;
  spanEnd: number;
  value: string;
} | null {
  const spanStart = codePointOffset(text, match.index!);
  const spanEnd = codePointOffset(text, match.index! + match[0].length);
  const excerpt = codePointSlice(text, spanStart, spanEnd);
  const value = readVisualElementValue("date", excerpt);
  if (value === null) return null;
  if (/^\d{4}$/u.test(value) && (Number(value) < 1900 || Number(value) > 2100)) return null;
  return { spanStart, spanEnd, value };
}

function dateCandidates(text: string, limit: number, boundaries: readonly number[]): CandidatePass {
  DATE_PATTERN.lastIndex = 0;
  const elements: SpanElement[] = [];
  let found = 0;
  for (const match of text.matchAll(DATE_PATTERN)) {
    const read = validDate(match, text);
    if (read === null) continue;
    found += 1;
    if (elements.length >= limit) continue;
    elements.push({
      element_id: `date-${read.spanStart}-${read.spanEnd}`,
      kind: "date",
      span_start: read.spanStart,
      span_end: read.spanEnd,
      span_excerpt: codePointSlice(text, read.spanStart, read.spanEnd),
      value: read.value,
      unit: null,
      sentence_index: sentenceIndex(boundaries, read.spanStart),
      extractor: "regex",
    } as SpanElement);
  }
  return { elements, found };
}

function overlaps(left: SpanElement, right: SpanElement): boolean {
  return left.span_start < right.span_end && right.span_start < left.span_end;
}

function settleCandidates(candidates: readonly SpanElement[]): SpanElement[] {
  const kept: SpanElement[] = [];
  const ordered = [...candidates].sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "date" ? -1 : 1;
    return left.span_start - right.span_start;
  });
  for (const candidate of ordered) {
    if (kept.some(existing => overlaps(existing, candidate))) continue;
    kept.push(candidate);
  }
  return kept.sort((left, right) => left.span_start - right.span_start);
}

export function extractDigestVisualElements(input: DigestVisualElementInput): VisualElementTable {
  if (!Number.isSafeInteger(input.max_per_article) || input.max_per_article < 1) {
    throw new Error("Digest visual element cap must be a positive integer");
  }
  const boundaries = sentenceBoundaries(input.text);
  const dates = dateCandidates(input.text, input.max_per_article, boundaries);
  const quantities = quantityCandidates(input.text, input.max_per_article, boundaries);
  const notFigures = input.mentions
    .filter(mention => input.label_kinds[mention.label] === "not_quantity")
    .map(mention => [mention.start_char, mention.end_char] as const)
    .filter(([start, end]) =>
      Number.isSafeInteger(start) && Number.isSafeInteger(end)
      && start >= 0 && start < end && end <= codePointLength(input.text),
    );
  const figureElements = quantities.elements.filter(quantity =>
    !notFigures.some(([start, end]) => start < quantity.span_end && quantity.span_start < end),
  );
  const elements = settleCandidates([...dates.elements, ...figureElements])
    .slice(0, input.max_per_article);
  const candidatesFound: Record<string, number> = {
    quantity: quantities.found,
    date: dates.found,
  };
  const parsed = VisualElementTableSchema.safeParse({
    item_id: input.item_id,
    url_key: deriveUrlKey(input.canonical_url),
    canonical_url: input.canonical_url,
    source_text_hash: createHash("sha256").update(input.text, "utf8").digest("hex"),
    source_text_length: codePointLength(input.text),
    elements,
    candidates_found: candidatesFound,
  });
  if (!parsed.success) throw new Error("Digest visual elements do not match their source text contract");
  for (const element of parsed.data.elements) {
    if (codePointSlice(input.text, element.span_start, element.span_end) !== element.span_excerpt) {
      throw new SpanDriftError("Digest visual element span does not match the article text");
    }
  }
  return parsed.data;
}
