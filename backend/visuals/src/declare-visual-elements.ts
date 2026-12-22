/** What one source-backed element and its article table can hold. */
import { createHash } from "node:crypto";
import { z } from "zod";

export const ELEMENT_KINDS = ["quantity", "date", "entity", "place", "quote", "claim"] as const;
export const ElementKindSchema = z.enum(ELEMENT_KINDS);
export type ElementKind = z.infer<typeof ElementKindSchema>;

export const ExtractorSchema = z.enum(["regex", "model"]);
export type Extractor = z.infer<typeof ExtractorSchema>;

export const ELEMENT_ID_PATTERN = /^[a-z]{1,8}-[0-9]{1,6}-[0-9]{1,6}$/;
const ElementIdSchema = z.string().regex(ELEMENT_ID_PATTERN);
const SchemaVersionSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/,
);
const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const UrlSchema = z.string().max(2048).regex(/^https?:\/\/[^\s"'<>\\]+$/);
const ItemIdSchema = z.string().regex(
  /^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/,
);
const DateOrYearSchema = z.string().regex(/^\d{4}(?:-\d{2}-\d{2})?$/);
function codePointLimited(maximum: number) {
  return z.string().refine(value => Array.from(value).length <= maximum);
}
const QuantityValueSchema = z.string().refine(
  value => Array.from(value).length <= 40 && /^-?[0-9]+(?:\.[0-9]+)?$/.test(value),
  "quantity value must be a bounded decimal",
);
const UnitSchema = z.string().min(1).pipe(codePointLimited(32));
const ShortTextSchema = z.string().min(1).refine(value => Array.from(value).length <= 500);
const LabelSourceSchema = z.string().min(1).pipe(codePointLimited(64));

function codePointLength(text: string): number {
  return Array.from(text).length;
}

export const VisualElementSchema = z.object({
  element_id: ElementIdSchema,
  kind: ElementKindSchema,
  span_start: z.number().int().min(0),
  span_end: z.number().int().min(1),
  span_excerpt: ShortTextSchema,
  value: z.string().min(1).max(40).nullable(),
  unit: UnitSchema.nullable(),
  sentence_index: z.number().int().min(0),
  extractor: ExtractorSchema,
  entity: SlugSchema.nullable().default(null),
  time: DateOrYearSchema.nullable().default(null),
  measure: ShortTextSchema.nullable().default(null),
  measure_canonical: SlugSchema.nullable().default(null),
  dimension: SlugSchema.nullable().default(null),
  salience: z.number().finite().min(0).max(1).nullable().default(null),
  attribution: ShortTextSchema.nullable().default(null),
  hedge: z.boolean().nullable().default(null),
  label_source: LabelSourceSchema.nullable().default(null),
  ledger_version: SchemaVersionSchema.nullable().default(null),
}).strict().superRefine((element, context) => {
  const reject = (field: string, message: string): void => {
    context.addIssue({ code: "custom", path: [field], message });
  };
  if (element.span_end <= element.span_start) {
    reject("span_end", "span_end must be past span_start - a span covers a character");
    return;
  }
  if (codePointLength(element.span_excerpt) !== element.span_end - element.span_start) {
    reject("span_excerpt", "span_excerpt is the verbatim slice, so its length is the span width");
    return;
  }
  if (element.element_id !== `${element.kind}-${element.span_start}-${element.span_end}`) {
    reject("element_id", "element_id must be <kind>-<span_start>-<span_end>, rebuilt on read");
    return;
  }
  if (element.kind === "quantity") {
    if (element.value === null || !QuantityValueSchema.safeParse(element.value).success) {
      reject("value", "a quantity element carries the value code read out");
      return;
    }
  } else if (element.kind === "date") {
    if (element.value === null || !DateOrYearSchema.safeParse(element.value).success) {
      reject("value", "a date value must be written as a date or year");
      return;
    }
  } else if (element.value !== null) {
    reject("value", "only a quantity or a date carries a value");
    return;
  }
  if (element.unit !== null && element.kind !== "quantity") {
    reject("unit", "only a quantity carries a unit");
    return;
  }
  const judged = [
    element.entity,
    element.time,
    element.measure,
    element.measure_canonical,
    element.dimension,
    element.salience,
    element.attribution,
    element.hedge,
  ];
  const assigned = judged.some(value => value !== null);
  if ((element.label_source === null) !== (element.ledger_version === null)) {
    reject("label_source", "label_source and ledger_version are set together");
    return;
  }
  if (assigned && element.label_source === null) {
    reject("label_source", "a judged field carries label_source and ledger_version");
    return;
  }
  if (element.label_source !== null && !assigned) {
    reject("label_source", "label_source records a judgement, so one must be present");
    return;
  }
  if (element.measure_canonical !== null && element.measure === null) {
    reject("measure_canonical", "measure_canonical canonicalises a measure, so the measure is present");
  }
});

export type VisualElement = z.infer<typeof VisualElementSchema>;

const TABLE_VERSION = "2026-09-15T19:40";
const CandidateCountsSchema = z.partialRecord(ElementKindSchema, z.number().int().min(0));

export const VisualElementTableSchema = z.object({
  version: SchemaVersionSchema.default(TABLE_VERSION),
  item_id: ItemIdSchema,
  url_key: Sha256Schema,
  canonical_url: UrlSchema,
  source_text_hash: Sha256Schema,
  source_text_length: z.number().int().min(0),
  elements: z.array(VisualElementSchema).default([]),
  candidates_found: CandidateCountsSchema,
}).strict().superRefine((table, context) => {
  const expectedKey = createHash("sha256").update(table.canonical_url, "utf8").digest("hex");
  if (table.url_key !== expectedKey) {
    context.addIssue({
      code: "custom",
      path: ["url_key"],
      message: "url_key must be the sha256 of canonical_url, recomputed on read",
    });
    return;
  }

  const identifiers = new Set<string>();
  const kept = new Map<ElementKind, number>();
  let previousStart = -1;
  for (const element of table.elements) {
    if (identifiers.has(element.element_id)) {
      context.addIssue({
        code: "custom",
        path: ["elements"],
        message: "two elements claim one address - a kind and a span identify one fact",
      });
      return;
    }
    identifiers.add(element.element_id);
    if (element.span_start < previousStart) {
      context.addIssue({
        code: "custom",
        path: ["elements"],
        message: "elements are ordered by span_start, the order the article wrote them",
      });
      return;
    }
    previousStart = element.span_start;
    if (element.span_end > table.source_text_length) {
      context.addIssue({
        code: "custom",
        path: ["elements"],
        message: `${element.element_id} ends past the ${table.source_text_length} characters the text holds`,
      });
      return;
    }
    kept.set(element.kind, (kept.get(element.kind) ?? 0) + 1);
  }

  for (const [kind, count] of kept) {
    const found = table.candidates_found[kind];
    if (found === undefined) {
      context.addIssue({
        code: "custom",
        path: ["candidates_found", kind],
        message: `${table.item_id} kept ${count} ${kind} elements and counted 0`,
      });
      return;
    }
    if (found < count) {
      context.addIssue({
        code: "custom",
        path: ["candidates_found", kind],
        message: `${table.item_id} kept ${count} ${kind} elements out of ${found} found - a cap removes, so it cannot keep more than the pass matched`,
      });
      return;
    }
  }
});

export type VisualElementTable = z.infer<typeof VisualElementTableSchema>;
