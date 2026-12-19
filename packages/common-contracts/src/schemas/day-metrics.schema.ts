/** What a published day records for later reduction. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, reject,
} from "./primitives";
import { serializeRecordsJson } from "../serialize-records-json";
import { pythonFloat } from "../spell-python-float";
import { DroppedCells, RenamedCells } from "./eval-row.schema";

export const DAY_METRICS_VERSION = "2026-11-15";

const changelog = [
  { version: "2026-11-15", change: "Remove retired instruments and confidence, source-doubt and difference counts.", why: "Historical records drop only named retired data on read." },
  { version: "2026-10-29", change: "New day records omit the historical label_similarity diagnostic.", why: "Classification compares labels during the consuming run." },
  { version: "2026-09-29", change: "An instrument names the three renamed eval word counts by their new names.", why: "The eval row renamed them, and a day recorded before reads under the new name." },
  { version: "2026-09-14T01:30", change: "ItemStage gained visual, so stage_timing may name it.", why: "The enum is inlined here, so a name the event envelope gained moves this file." },
  { version: "2026-09-07", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

export const DayMetricsStageSchema = z.enum([
  "plan", "fetch", "extract", "summarize", "visual", "publish",
]);

const EvalColumnSchema = z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
const EncoderRefSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\/\d{4}-\d{2}-\d{2}$/);

const droppedDayKeys = [
  "pipeline_fingerprint", "bands", "reasons", "determinism_violations",
] as const;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withoutKeys(value: unknown, keys: readonly string[]): unknown {
  if (!isRecord(value) || !keys.some(key => Object.hasOwn(value, key))) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

function migrateInstrument(value: unknown): unknown {
  if (!isRecord(value) || typeof value.column !== "string") return value;
  if ((DroppedCells as readonly string[]).includes(value.column)) return undefined;
  const current = (RenamedCells as Record<string, string>)[value.column];
  return current === undefined ? value : { ...value, column: current };
}

function readDayMetrics(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const day = withoutKeys(value, droppedDayKeys) as Record<string, unknown>;
  const sources = Array.isArray(day.sources)
    ? day.sources.map(source => withoutKeys(source, ["doubted"]))
    : day.sources;
  const instruments = Array.isArray(day.instruments)
    ? day.instruments.map(migrateInstrument).filter(instrument => instrument !== undefined)
    : day.instruments;
  return { ...day, sources, instruments };
}

export const DayThroughputSchema = z.strictObject({
  items: CountSchema,
  prefill_ms: CountSchema,
  decode_ms: CountSchema,
  input_tokens: CountSchema,
  output_tokens: CountSchema,
  cached_tokens: CountSchema,
});

export const DayStageTimingSchema = z.strictObject({
  stage: DayMetricsStageSchema,
  timed: CountSchema,
  sum_ms: CountSchema.nullable().default(null),
  p50_ms: CountSchema.nullable().default(null),
  p90_ms: CountSchema.nullable().default(null),
  max_ms: CountSchema.nullable().default(null),
}).superRefine((timing, ctx) => {
  const figures = [timing.sum_ms, timing.p50_ms, timing.p90_ms, timing.max_ms];
  if (timing.timed === 0 && figures.some(value => value !== null)) {
    reject(ctx, "a stage that timed nothing carries no timing figures");
  }
  if (timing.timed > 0 && figures.some(value => value === null)) {
    reject(ctx, "a stage that timed something carries all four timing figures");
  }
  if (timing.timed > 0 && timing.sum_ms !== null && timing.p50_ms !== null
    && timing.p90_ms !== null && timing.max_ms !== null) {
    if (!(timing.p50_ms <= timing.p90_ms && timing.p90_ms <= timing.max_ms)) {
      reject(ctx, "the percentiles must not run past the maximum");
    }
    if (timing.sum_ms < timing.max_ms) {
      reject(ctx, "the total must not be smaller than its largest part");
    }
  }
});

export const DayDistributionSchema = z.strictObject({
  count: CountSchema,
  total: z.number(),
  p25: z.number().nullable().default(null),
  p50: z.number().nullable().default(null),
  p75: z.number().nullable().default(null),
  minimum: z.number().nullable().default(null),
  maximum: z.number().nullable().default(null),
}).superRefine((distribution, ctx) => {
  const order = [
    distribution.p25, distribution.p50, distribution.p75,
    distribution.minimum, distribution.maximum,
  ];
  if (distribution.count === 0) {
    if (distribution.total !== 0 || order.some(value => value !== null)) {
      reject(ctx, "a distribution over nothing carries no total and no statistics");
    }
    return;
  }
  if (order.some(value => value === null)) {
    reject(ctx, "a distribution over something carries every order statistic");
    return;
  }
  const { minimum, p25, p50, p75, maximum } = distribution;
  if (minimum !== null && p25 !== null && p50 !== null && p75 !== null && maximum !== null
    && !(minimum <= p25 && p25 <= p50 && p50 <= p75 && p75 <= maximum)) {
    reject(ctx, "the quartiles must not run outside the range");
  }
});

export const DayInstrumentSchema = z.strictObject({
  column: EvalColumnSchema,
  stat: DayDistributionSchema,
});

export const DayLabelSimilaritySchema = z.strictObject({
  taxonomy_digest: Sha256Schema,
  encoder_ref: EncoderRefSchema,
  nearest: DayDistributionSchema,
});

export const DaySourceSchema = z.strictObject({
  source_id: SlugSchema,
  published: CountSchema,
  truncated: CountSchema,
}).superRefine((source, ctx) => {
  if (source.truncated > source.published) {
    reject(ctx, "a source cannot cut more items than it published");
  }
});

export const DayExtractionSchema = z.strictObject({
  items: CountSchema,
  span_integrity_pass: CountSchema,
  elements_found: CountSchema,
  chartable: CountSchema,
  narrative: CountSchema,
  unclassified: CountSchema,
  chartable_published: CountSchema,
  chartable_charted: CountSchema,
}).superRefine((extraction, ctx) => {
  if (extraction.span_integrity_pass > extraction.items) {
    reject(ctx, "more spans held than there were items to hold them");
  }
  if (extraction.chartable + extraction.narrative + extraction.unclassified
    > extraction.span_integrity_pass) {
    reject(ctx, "an item was classified without its spans being re-sliced first");
  }
  if (extraction.chartable_published > extraction.chartable) {
    reject(ctx, "more chartable items published than were chartable");
  }
  if (extraction.chartable_charted > extraction.chartable_published) {
    reject(ctx, "a chart was drawn for a chartable item the day did not publish");
  }
});

export const DayMetricsSchema = z.preprocess(
  readDayMetrics,
  z.strictObject({
    version: SchemaVersionSchema.default(DAY_METRICS_VERSION),
    date: DateStampSchema,
    revision: CountSchema.positive(),
    runs: CountSchema.positive(),
    model_id: SlugSchema,
    items_published: CountSchema,
    items_planned: CountSchema,
    items_failed: CountSchema,
    visuals_rendered: CountSchema,
    items_truncated: CountSchema,
    summaries_scored: CountSchema,
    extraction_suspect: CountSchema,
    sources_present: CountSchema,
    addresses_considered: CountSchema.nullable().default(null),
    throughput: DayThroughputSchema.nullable().default(null),
    stage_timing: z.array(DayStageTimingSchema).default([]),
    instruments: z.array(DayInstrumentSchema).default([]),
    sources: z.array(DaySourceSchema).default([]),
    extraction: DayExtractionSchema.nullable().default(null),
    label_similarity: DayLabelSimilaritySchema.nullable().default(null),
  }).superRefine((day, ctx) => {
    if (day.summaries_scored > day.items_published) {
      reject(ctx, "more scored summaries than published items");
    }
    if (day.items_truncated > day.items_published) {
      reject(ctx, "more cut items than published items");
    }
    if (day.extraction_suspect > day.summaries_scored) {
      reject(ctx, "more extraction-suspect items than scored summaries");
    }

    const stages = day.stage_timing.map(entry => entry.stage);
    if (new Set(stages).size !== stages.length) reject(ctx, "a stage is timed at most once a day");

    const columns = day.instruments.map(entry => entry.column);
    if (new Set(columns).size !== columns.length) {
      reject(ctx, "an instrument is aggregated at most once a day");
    }

    const sourceIds = day.sources.map(entry => entry.source_id);
    if (new Set(sourceIds).size !== sourceIds.length) {
      reject(ctx, "a source appears at most once a day");
    }
    if (day.sources_present !== day.sources.length) {
      reject(ctx, "sources_present must count the sources listed");
    }
    if (day.sources.reduce((total, source) => total + source.published, 0) !== day.items_published) {
      reject(ctx, "the per-source published counts must total the published items");
    }
  }),
).meta({
  version: DAY_METRICS_VERSION,
  changelog,
  readCompatibility: "discard historical bands, reasons, determinism_violations, source doubted counts and named retired eval instruments; retain all other validation; historical label_similarity remains readable but is omitted by writes",
});

const floatFields = new Set(["total", "p25", "p50", "p75", "minimum", "maximum"]);
const json = JSON as typeof JSON & { rawJSON(value: string): unknown };

function preserveFloatSpellings(value: unknown, key?: string): unknown {
  if (typeof value === "number" && key !== undefined && floatFields.has(key)) {
    return json.rawJSON(pythonFloat(value));
  }
  if (Array.isArray(value)) return value.map(entry => preserveFloatSpellings(entry));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, child]) =>
    [name, preserveFloatSpellings(child, name)]));
}

export function serializeDayMetrics(value: unknown): string {
  const { label_similarity: _labelSimilarity, ...day } = DayMetricsSchema.parse(value);
  void _labelSimilarity;
  return serializeRecordsJson(
    preserveFloatSpellings(day),
    new Set(["sources", "instruments", "stage_timing"]),
  );
}

export type DayMetricsStage = z.infer<typeof DayMetricsStageSchema>;
export type DayThroughput = z.infer<typeof DayThroughputSchema>;
export type DayStageTiming = z.infer<typeof DayStageTimingSchema>;
export type DayDistribution = z.infer<typeof DayDistributionSchema>;
export type DayInstrument = z.infer<typeof DayInstrumentSchema>;
export type DayLabelSimilarity = z.infer<typeof DayLabelSimilaritySchema>;
export type DaySource = z.infer<typeof DaySourceSchema>;
export type DayExtraction = z.infer<typeof DayExtractionSchema>;
export type DayMetrics = z.infer<typeof DayMetricsSchema>;
