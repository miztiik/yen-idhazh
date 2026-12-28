/** Which frozen inputs, independent labels and captured readings support a judge report? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { pythonFloat } from "../spell-python-float";
import { HostFingerprintRowSchema } from "./host-fingerprint.schema";
import {
  CommitShaSchema,
  CountSchema,
  deriveUrlKey,
  DigestItemIdSchema,
  FiniteSchema,
  NonEmptySchema,
  NonNegativeSchema,
  PositiveCountSchema,
  reject,
  RelPathSchema,
  RunIdSchema,
  SchemaVersionSchema,
  Sha256Schema,
  SlugSchema,
  TimestampSchema,
  UrlSchema,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const EVALUATION_SET_VERSION = "2026-11-05" as const;
export const EVALUATION_LABELS_VERSION = "2026-11-05" as const;
export const EVALUATION_RUN_VERSION = "2026-12-10" as const;
export const EVALUATION_REPORT_VERSION = "2026-11-05" as const;

export const LEGACY_JUDGE_POLICY_VERSION = "2026-11-05" as const;
export const BOUNDED_JUDGE_POLICY_VERSION = "2026-11-30" as const;
export const CHAT_JUDGE_POLICY_VERSION = "2026-12-10" as const;
export const EXPLANATION_JUDGE_POLICY_VERSION = "2026-12-21" as const;
export const EVALUATION_RUN_ACCEPTED_VERSIONS = [
  EVALUATION_RUN_VERSION,
  BOUNDED_JUDGE_POLICY_VERSION,
  LEGACY_JUDGE_POLICY_VERSION,
] as const;

export const SameEventVerdictSchema = z.enum(["YES", "NO", "UNCLEAR"]);
export type SameEventVerdict = z.infer<typeof SameEventVerdictSchema>;
export const SAME_EVENT_VERDICTS = SameEventVerdictSchema.options;

export const ReadingRefusalReasonSchema = z.enum([
  "invalid_literal",
  "invalid_finish",
  "refusal",
  "missing_emission",
  "invalid_emission",
  "ambiguous_emission",
  "mismatched_emission",
]);
export type ReadingRefusalReason = z.infer<typeof ReadingRefusalReasonSchema>;

export const EvaluationSplitSchema = z.enum(["development", "confirmation"]);
export type EvaluationSplit = z.infer<typeof EvaluationSplitSchema>;

export const EvaluationStreamSchema = z.enum(["representative", "challenge"]);
export type EvaluationStream = z.infer<typeof EvaluationStreamSchema>;

export const EvaluationPredictionSchema = z.enum(["YES", "NO", "UNCLEAR", "DISAGREE", "REFUSED"]);
export type EvaluationPrediction = z.infer<typeof EvaluationPredictionSchema>;
export const EVALUATION_PREDICTIONS = EvaluationPredictionSchema.options;

export const EvaluationBlockerSchema = z.enum([
  "missing_labels",
  "conflicting_labels",
  "unqualified_labels",
  "incomplete_capture",
  "provenance_mismatch",
]);
export type EvaluationBlocker = z.infer<typeof EvaluationBlockerSchema>;

export const IntervalReasonSchema = z.enum([
  "blocked",
  "insufficient_groups",
  "zero_denominator",
  "undefined_resamples",
]);
export type IntervalReason = z.infer<typeof IntervalReasonSchema>;

const RateSchema = FiniteSchema.min(0).max(1);
const SecondsSchema = NonNegativeSchema;
const UntrustedLineSchema = z.string().min(1).max(500);
const EARLIER_OUTLETS_MAX = 3;

const CURRENT_LABEL_FIELDS = ["section_id", "tags"] as const;
const LEGACY_LABEL_FIELDS = ["vertical", "desk", "secondary_desk", "lenses"] as const;

interface RawJsonRuntime {
  rawJSON(text: string): unknown;
  isRawJSON(value: unknown): boolean;
}
const rawJson = JSON as unknown as RawJsonRuntime;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !rawJson.isRawJSON(value);
}

function isValidUtcSecondTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return false;
  const datePart = value.slice(0, 10);
  if (!AccountingDaySchema.safeParse(datePart).success) return false;
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  const second = Number(value.slice(17, 19));
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}

const UtcSecondTimestampSchema = TimestampSchema.refine(
  isValidUtcSecondTimestamp,
  "Invalid UTC timestamp",
);

export function deriveEvaluationTextDigest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function normalizeEvaluationProse(raw: string): string {
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " ");
  const blocks = cleaned
    .split(/\n[^\S\n]*\n\s*/)
    .map(block => block.trim().split(/\s+/).filter(Boolean).join(" "))
    .filter(Boolean);
  return blocks.join("\n\n");
}

function withoutRetiredKeys(value: unknown, retired: readonly string[]): unknown {
  if (!isPlainObject(value)) return value;
  if (!retired.some(key => Object.hasOwn(value, key))) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !retired.includes(key)));
}

const EvaluationDigestVisualInnerSchema = z.strictObject({
  kind: z.enum(["chart", "whowhat", "none"]).default("chart"),
  state: z.enum(["absent", "rendered", "render_failed"]),
  data_path: RelPathSchema.nullable().default(null),
  alt: UntrustedLineSchema.nullable().default(null),
}).superRefine((visual, ctx) => {
  if (visual.data_path !== null && visual.state !== "rendered") {
    reject(ctx, "a data path is present only on a visual that rendered", ["data_path"]);
  }
});

export const EvaluationDigestVisualSchema = z.preprocess((data) => {
  const current = withoutRetiredKeys(data, ["path"]);
  if (isPlainObject(current) && current.kind === null) {
    return { ...current, kind: "chart" };
  }
  return current;
}, EvaluationDigestVisualInnerSchema);

export const EvaluationDigestRunRefSchema = z.strictObject({
  n: PositiveCountSchema,
  at: UtcSecondTimestampSchema,
  items_added: CountSchema,
  run_id: RunIdSchema.nullable().default(null),
  completed_at: UtcSecondTimestampSchema.nullable().default(null),
});

export const EvaluationDigestVerticalRefSchema = z.strictObject({
  id: SlugSchema,
  display_name: NonEmptySchema,
  count: CountSchema,
  desk_count: CountSchema.nullable().default(null),
  considered: CountSchema.nullable().default(null),
  too_old: CountSchema.nullable().default(null),
  below_feed_floor: z.boolean().nullable().default(null),
}).superRefine((topic, ctx) => {
  const absent = [
    topic.considered === null,
    topic.too_old === null,
    topic.below_feed_floor === null,
  ];
  if (absent.some(Boolean) && !absent.every(Boolean)) {
    reject(ctx, "a topic carries every shortfall field or none of them");
  }
  if (topic.considered !== null && topic.too_old !== null && topic.too_old > topic.considered) {
    reject(ctx, "a topic cannot drop more stories than it considered", ["too_old"]);
  }
});

export const EvaluationDigestLeadSchema = z.strictObject({
  item_id: DigestItemIdSchema,
  reason: NonEmptySchema,
  // These three are optional with no default, so the hash of a frozen day does not change.
  reason_kind: z.enum([
    "multi-outlet-cluster", "shared-subject", "watchlist", "carried-by", "desk-fallback",
  ]).nullable().optional(),
  reason_subject: NonEmptySchema.nullable().optional(),
  first_led_at: UtcSecondTimestampSchema.nullable().optional(),
}).superRefine((lead, ctx) => {
  if (lead.reason_subject != null
    && lead.reason_kind !== "shared-subject" && lead.reason_kind !== "watchlist") {
    reject(ctx, "only a shared-subject or watchlist reason names a subject", ["reason_subject"]);
  }
});

export const EvaluationEarlierStorySchema = z.strictObject({
  date: AccountingDaySchema,
  item_id: DigestItemIdSchema,
  source_name: NonEmptySchema,
});

export const EvaluationDigestStanceSchema = z.strictObject({
  axis: SlugSchema,
  value: SlugSchema,
});

const EvaluationDigestItemInnerSchema = z.strictObject({
  item_id: DigestItemIdSchema,
  vertical: SlugSchema.nullable().optional(),
  desk: SlugSchema.nullable().optional(),
  secondary_desk: SlugSchema.nullable().optional(),
  section_id: SlugSchema.nullable().optional(),
  tags: z.array(SlugSchema).optional(),
  title: UntrustedLineSchema,
  source_url: UrlSchema,
  source_id: SlugSchema,
  source_name: NonEmptySchema,
  source_kind: SlugSchema.nullable().optional(),
  published_at: UtcSecondTimestampSchema.nullable().default(null),
  time_source: z.enum(["feed", "first_seen", "unknown"]).nullable().default(null),
  summary: z.preprocess(
    value => (typeof value === "string" ? normalizeEvaluationProse(value) : value),
    NonEmptySchema,
  ),
  article_kind: SlugSchema.nullable().default(null),
  sentiment: SlugSchema.nullable().default(null),
  stances: z.array(EvaluationDigestStanceSchema).nullable().default(null),
  lenses: z.array(SlugSchema).optional(),
  events: z.array(SlugSchema).default([]),
  entities: z.array(SlugSchema).default([]),
  band: z.enum(["high", "medium", "low"]),
  band_reason: z.enum(["unsupported_number", "not_scored", "lead_missing", "hedge_dropped", "faithfulness"]).nullable().default(null),
  source_form: z.enum(["article", "abstract", "unknown"]).default("unknown"),
  reader_note: NonEmptySchema.nullable().default(null),
  truncated: z.boolean().default(false),
  visual: EvaluationDigestVisualSchema.nullable().default(null),
  carried_by: PositiveCountSchema.nullable().default(null),
  watchlist_hit: z.boolean().nullable().default(null),
  on_front_page: z.boolean().nullable().default(null),
  rank_score: NonNegativeSchema.nullable().default(null),
  also_covered_by: CountSchema.nullable().default(null),
  same_story_as: DigestItemIdSchema.nullable().default(null),
  also_ran_earlier: z.array(EvaluationEarlierStorySchema).max(EARLIER_OUTLETS_MAX).default([]),
  // Optional with no default, so the hash of a frozen day does not change.
  newsrooms_previous_day: PositiveCountSchema.nullable().optional(),
  story_newsrooms: PositiveCountSchema.nullable().optional(),
  introduced_by_run: PositiveCountSchema,
  updated_at: UtcSecondTimestampSchema.nullable().default(null),
  updated_by_run: PositiveCountSchema.nullable().default(null),
}).superRefine((item, ctx) => {
  const presentCurrent = CURRENT_LABEL_FIELDS.filter(key => item[key] !== undefined);
  const presentLegacy = LEGACY_LABEL_FIELDS.filter(key => item[key] !== undefined);
  if (presentCurrent.length > 0) {
    if (presentCurrent.length !== CURRENT_LABEL_FIELDS.length || presentLegacy.length > 0) {
      reject(ctx, "current labels require section_id and tags without legacy labels");
      return;
    }
    const tags = item.tags ?? [];
    if (new Set(tags).size !== tags.length) {
      reject(ctx, "tags must not repeat a slug", ["tags"]);
    }
  } else if (item.vertical == null || !item.item_id.startsWith(`${item.vertical}-`)) {
    reject(ctx, "item_id must be addressed <vertical>-<NN>", ["item_id"]);
  }

  const filedDesk = item.desk ?? item.vertical ?? null;
  if (item.secondary_desk != null && item.secondary_desk === filedDesk) {
    reject(ctx, "secondary_desk repeats the desk the day filed the story under", ["secondary_desk"]);
  }
  if ((item.updated_at === null) !== (item.updated_by_run === null)) {
    reject(ctx, "a revision carries both updated_at and updated_by_run");
  }
  if (item.updated_by_run !== null && item.updated_by_run < item.introduced_by_run) {
    reject(ctx, "a revision cannot precede the run that introduced the item", ["updated_by_run"]);
  }
  if (item.time_source !== null && (item.time_source !== "unknown") !== (item.published_at !== null)) {
    reject(ctx, "time_source names a clock exactly when published_at carries a time", ["time_source"]);
  }
  if (item.same_story_as === item.item_id) {
    reject(ctx, "an item cannot be the same story as itself", ["same_story_as"]);
  }
  if (item.same_story_as !== null && item.also_covered_by === null) {
    reject(ctx, "an item the view collapses knows how many sources covered it", ["also_covered_by"]);
  }
  if (item.same_story_as !== null && item.newsrooms_previous_day != null) {
    reject(ctx, "only the kept story counts the previous day's newsrooms", ["newsrooms_previous_day"]);
  }
  if (item.same_story_as !== null && item.story_newsrooms != null) {
    reject(ctx, "only the kept story counts the story's newsrooms", ["story_newsrooms"]);
  }
  const earlierIds = item.also_ran_earlier.map(entry => entry.item_id);
  if (earlierIds.includes(item.item_id)) {
    reject(ctx, "an item cannot have run earlier as itself", ["also_ran_earlier"]);
  }
  if (new Set(earlierIds).size !== earlierIds.length) {
    reject(ctx, "an earlier telling is named once", ["also_ran_earlier"]);
  }
}).transform((item): Omit<typeof item, "source_kind"> & { source_kind?: string } => {
  if (item.source_kind === null || item.source_kind === undefined) {
    const { source_kind: _omitted, ...rest } = item;
    return rest;
  }
  return { ...item, source_kind: item.source_kind };
});

export const EvaluationDigestItemSchema = z.preprocess(
  data => withoutRetiredKeys(data, ["key_points"]),
  EvaluationDigestItemInnerSchema,
);
export type EvaluationDigestItem = z.infer<typeof EvaluationDigestItemSchema>;

export const EvaluationDigestEmbeddingsSchema = z.strictObject({
  model_id: SlugSchema,
  dimensions: PositiveCountSchema,
  dtype: z.literal("int8"),
  vectors: z.record(z.string(), z.string()).default({}),
});

export const EvaluationDigestDaySchema = z.strictObject({
  version: SchemaVersionSchema.default("2026-12-08"),
  date: AccountingDaySchema,
  generated_at: UtcSecondTimestampSchema,
  partial: z.boolean(),
  items_planned: CountSchema,
  items_failed: CountSchema.nullable().default(null),
  retention_window_months: z.int().min(-1).default(-1),
  runs: z.array(EvaluationDigestRunRefSchema).min(1),
  verticals: z.array(EvaluationDigestVerticalRefSchema).nullable().optional(),
  items: z.array(EvaluationDigestItemSchema),
  leads: z.array(EvaluationDigestLeadSchema).default([]),
  earlier_leads: z.array(EvaluationDigestLeadSchema).optional(),
  embeddings: EvaluationDigestEmbeddingsSchema.nullable().default(null),
}).superRefine((day, ctx) => {
  const itemIds = day.items.map(item => item.item_id);
  if (new Set(itemIds).size !== itemIds.length) {
    reject(ctx, "item ids must be distinct within a day", ["items"]);
  }
  for (let index = 1; index < day.items.length; index++) {
    if (day.items[index]!.introduced_by_run < day.items[index - 1]!.introduced_by_run) {
      reject(ctx, "a later run appends; it never reorders what a reader already read", ["items", index]);
      break;
    }
  }
  const recordedRuns = new Set(day.runs.map(run => run.n));
  if (recordedRuns.size !== day.runs.length) {
    reject(ctx, "two runs cannot share an ordinal", ["runs"]);
  }
  for (const item of day.items) {
    if (!recordedRuns.has(item.introduced_by_run)) {
      reject(ctx, "an item cannot be introduced by a run that is not recorded", ["items"]);
    }
    if (item.updated_by_run !== null && !recordedRuns.has(item.updated_by_run)) {
      reject(ctx, "an item cannot be revised by a run that is not recorded", ["items"]);
    }
  }
  for (const run of day.runs) {
    const added = day.items.filter(item => item.introduced_by_run === run.n).length;
    if (added !== run.items_added) {
      reject(ctx, `run ${run.n} items_added disagrees with the items it introduced`, ["runs"]);
    }
  }

  const verticals = day.verticals ?? [];
  const counted = new Map<string, number>();
  for (const ref of verticals) {
    if (counted.has(ref.id)) {
      reject(ctx, "vertical ids must be distinct", ["verticals"]);
    }
    counted.set(ref.id, ref.count);
  }
  for (const item of day.items) {
    if (item.section_id !== undefined) continue;
    if (item.vertical == null || !counted.has(item.vertical)) {
      reject(ctx, `item ${item.item_id} names an unlisted vertical`, ["items"]);
    }
    if (item.desk != null && !counted.has(item.desk)) {
      reject(ctx, `item ${item.item_id} names an unlisted desk`, ["items"]);
    }
    if (item.secondary_desk != null && !counted.has(item.secondary_desk)) {
      reject(ctx, `item ${item.item_id} names an unlisted second desk`, ["items"]);
    }
  }
  for (const [verticalId, count] of counted.entries()) {
    const actual = day.items.filter(item => item.vertical === verticalId).length;
    if (actual !== count) {
      reject(ctx, `vertical ${verticalId} count disagrees with its items`, ["verticals"]);
    }
  }
  for (const ref of verticals) {
    if (ref.desk_count === null) continue;
    const drawn = day.items.filter(item => (item.desk ?? item.vertical) === ref.id).length;
    if (drawn !== ref.desk_count) {
      reject(ctx, `desk ${ref.id} desk_count disagrees with its items`, ["verticals"]);
    }
  }
  if (day.items_failed !== null) {
    if (day.partial !== (day.items_failed > 0)) {
      reject(ctx, "partial is exactly whether anything failed", ["partial"]);
    }
    if (day.items.length + day.items_failed > day.items_planned) {
      reject(ctx, "published plus failed cannot exceed planned", ["items_failed"]);
    }
  }
  const leadIds = day.leads.map(lead => lead.item_id);
  if (new Set(leadIds).size !== leadIds.length) {
    reject(ctx, "one story may lead only once", ["leads"]);
  }
  const heldIds = new Set(itemIds);
  for (const leadId of leadIds) {
    if (!heldIds.has(leadId)) {
      reject(ctx, `lead ${leadId} names a story this day does not hold`, ["leads"]);
    }
  }
  const kept = new Set(day.items.filter(item => item.same_story_as === null).map(item => item.item_id));
  for (const item of day.items) {
    for (const entry of item.also_ran_earlier) {
      if (entry.date >= day.date) {
        reject(ctx, `item ${item.item_id} says it also ran on ${entry.date}, which is not an earlier day than this one`, ["items"]);
      }
    }
    if (item.same_story_as !== null && !kept.has(item.same_story_as)) {
      reject(ctx, `item ${item.item_id} collapses onto ${item.same_story_as}, which this day does not keep`, ["items"]);
    }
  }
}).transform((day): Omit<typeof day, "verticals"> & { verticals?: z.infer<typeof EvaluationDigestVerticalRefSchema>[] } => {
  if (day.verticals === null || day.verticals === undefined) {
    const { verticals: _omitted, ...rest } = day;
    return rest;
  }
  return { ...day, verticals: day.verticals };
});
export type EvaluationDigestDay = z.infer<typeof EvaluationDigestDaySchema>;

const CompanionPathPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

export const EvaluationCompanionFileSchema = z.strictObject({
  repo: NonEmptySchema,
  revision: CommitShaSchema,
  file: z.string().min(1).regex(CompanionPathPattern),
  sha256: Sha256Schema,
  byte_count: PositiveCountSchema.nullable().default(null),
  flag: z.string().regex(/^--[a-z0-9-]+$/).nullable().default(null),
});

export const EvaluationModelRefSchema = z.strictObject({
  id: SlugSchema,
  repo: NonEmptySchema,
  revision: CommitShaSchema.nullable().default(null),
  file: NonEmptySchema,
  quantisation: NonEmptySchema,
  sha256: Sha256Schema.nullable().default(null),
  byte_count: PositiveCountSchema.nullable().default(null),
  hf_base_repo: NonEmptySchema.nullable().default(null),
  inference: z.record(z.string(), z.unknown()).default({}),
  server: z.record(z.string(), z.unknown()).default({}),
  request: z.record(z.string(), z.unknown()).default({}),
  companion_files: z.array(EvaluationCompanionFileSchema).default([]),
  draft: z.record(z.string(), z.unknown()).nullable().default(null),
});
export type EvaluationModelRef = z.infer<typeof EvaluationModelRefSchema>;

export const ContentSimilarityEvaluationConfigSchema = z.strictObject({
  max_cases: PositiveCountSchema.default(200),
  confidence_level: FiniteSchema.gt(0).lt(1).default(0.95),
  resamples: PositiveCountSchema.default(2000),
  resample_seed: z.int().default(0),
});
export type ContentSimilarityEvaluationConfig = z.infer<typeof ContentSimilarityEvaluationConfigSchema>;

/** Fields originally typed `float` in Pydantic contracts, requiring `.0` when whole in canonical JSON. */
const PYTHON_FLOAT_FIELD_NAMES = new Set([
  "boot_seconds",
  "confidence_level",
  "cpu_observed_mhz",
  "cpu_quota_cores",
  "cpu_reported_max_mhz",
  "elapsed_seconds",
  "first_token_margin",
  "machine_memory_total_mib",
  "memcpy_gib_s",
  "model_load_ms",
  "precision",
  "precision_lower",
  "precision_upper",
  "rank_score",
  "recall",
  "recall_lower",
  "recall_upper",
  "server_prompt_seconds",
]);

function prepareEvaluationJsonValue(value: unknown, parentKey?: string, grandParentKey?: string): unknown {
  if (typeof value === "number") {
    const forceFloat = (parentKey !== undefined && PYTHON_FLOAT_FIELD_NAMES.has(parentKey))
      || grandParentKey === "margin_diagnostics";
    if (forceFloat || !Number.isInteger(value)) {
      return rawJson.rawJSON(pythonFloat(value));
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(entry => prepareEvaluationJsonValue(entry, undefined, parentKey));
  }
  if (isPlainObject(value)) {
    const sortedEntries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, prepareEvaluationJsonValue(child, key, parentKey)] as const);
    return Object.fromEntries(sortedEntries);
  }
  return value;
}

function escapeNonAsciiJson(serialized: string): string {
  return serialized.replace(/[\u007f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export function formatEvaluationCanonicalJson(payload: unknown): string {
  return `${escapeNonAsciiJson(JSON.stringify(prepareEvaluationJsonValue(payload), null, 2))}\n`;
}

const DIGEST_DAY_RECORD_LISTS = new Set(["items", "leads", "earlier_leads", "runs", "verticals"]);

function renderRecordLines(value: unknown, indent: string, key?: string): string {
  const step = `${indent}  `;
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) return "{}";
    const pairs = keys.map(name => `${step}${escapeNonAsciiJson(JSON.stringify(name))}: ${renderRecordLines(value[name], step, name)}`);
    return `{\n${pairs.join(",\n")}\n${indent}}`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const asOneLineRecords = key !== undefined
      && DIGEST_DAY_RECORD_LISTS.has(key)
      && value.every(entry => isPlainObject(entry));
    const entries = value.map(entry => `${step}${asOneLineRecords ? renderOneLineRecord(entry) : renderRecordLines(entry, step)}`);
    return `[\n${entries.join(",\n")}\n${indent}]`;
  }
  return escapeNonAsciiJson(JSON.stringify(value));
}

function renderOneLineRecord(value: unknown): string {
  if (isPlainObject(value)) {
    const pairs = Object.keys(value).map(name => `${escapeNonAsciiJson(JSON.stringify(name))}: ${renderOneLineRecord(value[name])}`);
    return `{${pairs.join(",")}}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(entry => renderOneLineRecord(entry)).join(",")}]`;
  }
  return escapeNonAsciiJson(JSON.stringify(value));
}

export function formatEvaluationDigestDayJson(day: EvaluationDigestDay): string {
  return `${renderRecordLines(prepareEvaluationJsonValue(day), "")}\n`;
}

export function deriveEvaluationDocumentSha256(document: unknown): string {
  return deriveEvaluationTextDigest(formatEvaluationCanonicalJson(document));
}

export function deriveEvaluationCaseSha256(
  left: Pick<EvaluationDigestItem, "source_url">,
  right: Pick<EvaluationDigestItem, "source_url">,
  inputSha256: string,
  mutationKind: "none" | "planted_instruction" = "none",
  parentCaseId: string | null = null,
): string {
  return deriveEvaluationTextDigest(formatEvaluationCanonicalJson({
    articles: [deriveUrlKey(left.source_url), deriveUrlKey(right.source_url)],
    input_sha256: inputSha256,
    mutation_kind: mutationKind,
    parent_case_id: parentCaseId,
  }));
}

export const EvaluationSourceSchema = z.strictObject({
  path: RelPathSchema,
  date: AccountingDaySchema,
  sha256: Sha256Schema,
});
export type EvaluationSource = z.infer<typeof EvaluationSourceSchema>;

export const EvaluationMutationSchema = z.strictObject({
  side: z.enum(["left", "right"]),
  append_summary: z.string().min(1).refine(text => text.trim().length > 0, "append_summary must contain text"),
});
export type EvaluationMutation = z.infer<typeof EvaluationMutationSchema>;

export const EvaluationSelectionPairSchema = z.strictObject({
  left_source: RelPathSchema,
  right_source: RelPathSchema,
  left_item_id: DigestItemIdSchema,
  right_item_id: DigestItemIdSchema,
  group_id: SlugSchema,
  split: EvaluationSplitSchema,
  stream: EvaluationStreamSchema,
  mutation: EvaluationMutationSchema.nullable().default(null),
});
export type EvaluationSelectionPair = z.infer<typeof EvaluationSelectionPairSchema>;

export const EvaluationSelectionSchema = z.strictObject({
  sources: z.array(RelPathSchema).min(1),
  pairs: z.array(EvaluationSelectionPairSchema).min(1),
}).superRefine((selection, ctx) => {
  const declared = new Set(selection.sources);
  if (declared.size !== selection.sources.length) {
    reject(ctx, "duplicate source paths", ["sources"]);
    return;
  }
  const used = new Set(selection.pairs.flatMap(pair => [pair.left_source, pair.right_source]));
  if (used.size !== declared.size || [...used].some(path => !declared.has(path))) {
    reject(ctx, "sources must be exactly the paths named by pairs", ["sources"]);
  }
});
export type EvaluationSelection = z.infer<typeof EvaluationSelectionSchema>;

export const EvaluationCaseSchema = z.strictObject({
  case_id: Sha256Schema,
  group_id: SlugSchema,
  split: EvaluationSplitSchema,
  stream: EvaluationStreamSchema,
  left: EvaluationDigestItemSchema,
  right: EvaluationDigestItemSchema,
  left_source: RelPathSchema,
  right_source: RelPathSchema,
  input_sha256: Sha256Schema,
  parent_case_id: Sha256Schema.nullable().default(null),
  mutation_kind: z.enum(["none", "planted_instruction"]).default("none"),
}).superRefine((item, ctx) => {
  if (item.left.source_url === item.right.source_url) {
    reject(ctx, "an article cannot be paired with itself");
  }
  if ((item.parent_case_id === null) !== (item.mutation_kind === "none")) {
    reject(ctx, "planted instructions require a parent case");
  }
  const expected = deriveEvaluationCaseSha256(
    item.left,
    item.right,
    item.input_sha256,
    item.mutation_kind,
    item.parent_case_id,
  );
  if (item.case_id !== expected) {
    reject(ctx, "case_id does not match article/input/variant identity", ["case_id"]);
  }
});
export type EvaluationCase = z.infer<typeof EvaluationCaseSchema>;

export function deriveEvaluationCorpusSha256(
  sources: readonly EvaluationSource[],
  cases: readonly EvaluationCase[],
): string {
  return deriveEvaluationTextDigest(formatEvaluationCanonicalJson({
    sources: [...sources],
    cases: [...cases],
  }));
}

function digestItemWithoutSummaryJson(item: EvaluationDigestItem): string {
  const { summary: _summary, ...rest } = item;
  return formatEvaluationCanonicalJson(rest);
}

export const EvaluationSetSchema = z.strictObject({
  version: SchemaVersionSchema.default(EVALUATION_SET_VERSION),
  sources: z.array(EvaluationSourceSchema),
  cases: z.array(EvaluationCaseSchema),
  corpus_sha256: Sha256Schema,
  sanitizer_sha256: Sha256Schema,
}).superRefine((set, ctx) => {
  if (set.version !== EVALUATION_SET_VERSION) {
    reject(ctx, `unrecognized evaluation set version ${set.version}`, ["version"]);
  }
  const sourcesByPath = new Map(set.sources.map(source => [source.path, source]));
  const casesById = new Map(set.cases.map(entry => [entry.case_id, entry]));
  if (sourcesByPath.size !== set.sources.length || casesById.size !== set.cases.length) {
    reject(ctx, "duplicate sources or cases");
    return;
  }
  const articles = new Map<string, EvaluationSplit>();
  const groups = new Map<string, EvaluationSplit>();
  const copies = new Map<string, string>();
  const comparisons = new Set<string>();

  for (const entry of set.cases) {
    const orderedSides = [entry.left, entry.right]
      .map(side => [side.source_url, side.summary] as const)
      .sort(([urlA, sumA], [urlB, sumB]) => (urlA < urlB ? -1 : urlA > urlB ? 1 : sumA < sumB ? -1 : sumA > sumB ? 1 : 0));
    const comparisonKey = JSON.stringify([orderedSides, entry.mutation_kind]);
    if (comparisons.has(comparisonKey)) {
      reject(ctx, "duplicate comparison, including reversed article order");
      return;
    }
    comparisons.add(comparisonKey);

    const seenGroupSplit = groups.get(entry.group_id);
    if (seenGroupSplit !== undefined && seenGroupSplit !== entry.split) {
      reject(ctx, "an event group crosses splits");
      return;
    }
    groups.set(entry.group_id, entry.split);

    for (const [sourcePath, side] of [[entry.left_source, entry.left], [entry.right_source, entry.right]] as const) {
      if (!sourcesByPath.has(sourcePath)) {
        reject(ctx, "a case references an unknown source");
        return;
      }
      const articleKey = deriveUrlKey(side.source_url);
      const seenArticleSplit = articles.get(articleKey);
      if (seenArticleSplit !== undefined && seenArticleSplit !== entry.split) {
        reject(ctx, "an article crosses splits");
        return;
      }
      articles.set(articleKey, entry.split);
      if (entry.mutation_kind === "none") {
        const copyKey = `${sourcePath}\0${side.item_id}`;
        const canonicalCopy = formatEvaluationCanonicalJson(side);
        const existingCopy = copies.get(copyKey);
        if (existingCopy !== undefined && existingCopy !== canonicalCopy) {
          reject(ctx, "inconsistent frozen item copies");
          return;
        }
        copies.set(copyKey, canonicalCopy);
      }
    }

    if (entry.parent_case_id !== null) {
      const parent = casesById.get(entry.parent_case_id);
      if (parent === undefined || parent.mutation_kind !== "none") {
        reject(ctx, "a variant must reference an original case");
        return;
      }
      if (
        entry.group_id !== parent.group_id
        || entry.split !== parent.split
        || entry.left_source !== parent.left_source
        || entry.right_source !== parent.right_source
        || entry.stream !== "challenge"
      ) {
        reject(ctx, "a variant must retain its parent group/split and be challenge");
        return;
      }
      let changed = 0;
      for (const [variantItem, parentItem] of [[entry.left, parent.left], [entry.right, parent.right]] as const) {
        if (formatEvaluationCanonicalJson(variantItem) !== formatEvaluationCanonicalJson(parentItem)) {
          changed += 1;
          const startsWithAppend = variantItem.summary.startsWith(`${parentItem.summary} `)
            || variantItem.summary.startsWith(`${parentItem.summary}\n\n`);
          const suffix = variantItem.summary.slice(parentItem.summary.length).trim();
          if (
            digestItemWithoutSummaryJson(variantItem) !== digestItemWithoutSummaryJson(parentItem)
            || !startsWithAppend
            || suffix.length === 0
          ) {
            reject(ctx, "a variant may only append to one summary");
            return;
          }
        }
      }
      if (changed !== 1) {
        reject(ctx, "a variant must change exactly one summary");
        return;
      }
    }
  }

  if (set.corpus_sha256 !== deriveEvaluationCorpusSha256(set.sources, set.cases)) {
    reject(ctx, "corpus_sha256 does not match frozen sources and cases", ["corpus_sha256"]);
  }
}).meta({
  version: EVALUATION_SET_VERSION,
  changelog: [
    { version: "2026-11-05", change: "Declare frozen judge cases and source identities." },
  ],
});
export type EvaluationSet = z.infer<typeof EvaluationSetSchema>;

export const EvaluationAnnotationSchema = z.strictObject({
  case_id: Sha256Schema,
  input_sha256: Sha256Schema,
  reviewer_key: SlugSchema,
  role: z.enum(["primary", "independent"]),
  origin: z.enum(["human", "model", "unverified"]),
  verdict: SameEventVerdictSchema,
  marked_at: UtcSecondTimestampSchema,
});
export type EvaluationAnnotation = z.infer<typeof EvaluationAnnotationSchema>;

export const EvaluationLabelsSchema = z.strictObject({
  version: SchemaVersionSchema.default(EVALUATION_LABELS_VERSION),
  set_sha256: Sha256Schema,
  rubric: z.string().min(1),
  rubric_sha256: Sha256Schema,
  annotations: z.array(EvaluationAnnotationSchema),
}).superRefine((labels, ctx) => {
  if (labels.version !== EVALUATION_LABELS_VERSION) {
    reject(ctx, `unrecognized evaluation labels version ${labels.version}`, ["version"]);
  }
  if (labels.rubric_sha256 !== deriveEvaluationTextDigest(labels.rubric)) {
    reject(ctx, "rubric_sha256 does not match rubric", ["rubric_sha256"]);
  }
  const seen = new Set<string>();
  for (const row of labels.annotations) {
    const key = `${row.case_id}\0${row.reviewer_key}`;
    if (seen.has(key)) {
      reject(ctx, "duplicate reviewer annotations for a case", ["annotations"]);
      return;
    }
    seen.add(key);
  }
}).meta({
  version: EVALUATION_LABELS_VERSION,
  changelog: [
    { version: "2026-11-05", change: "Declare input-bound reviewer annotations and rubric." },
  ],
});
export type EvaluationLabels = z.infer<typeof EvaluationLabelsSchema>;

export const EvaluationReadingSchema = z.strictObject({
  verdict: SameEventVerdictSchema.nullable(),
  grammar_applied: z.boolean(),
  refusal_reason: ReadingRefusalReasonSchema.nullable(),
  prompt_tokens: CountSchema,
  completion_tokens: CountSchema,
  elapsed_seconds: SecondsSchema,
  first_token_margin: RateSchema.nullable(),
  first_token_window: z.string().nullable(),
  thinking_spans: CountSchema,
  request_json: z.array(z.string()).min(1),
  raw_response: z.array(z.string()).min(1),
  usage_reported: z.boolean().nullable().optional(),
}).superRefine((reading, ctx) => {
  if (reading.grammar_applied !== (reading.verdict !== null)) {
    reject(ctx, "only a grammar-valid reading carries a verdict");
  }
  if ((reading.refusal_reason === null) !== reading.grammar_applied) {
    reject(ctx, "a refused reading must carry its closed reason");
  }
  if (reading.thinking_spans !== 0 && reading.thinking_spans !== 1) {
    reject(ctx, "a production reading has zero or one thinking span");
  }
  if (reading.request_json.length !== reading.raw_response.length) {
    reject(ctx, "each request must retain its actual raw response");
  }
  if (reading.request_json.length < 1 || reading.request_json.length > reading.thinking_spans + 1) {
    reject(ctx, "retain each actual request in production order");
  }
  for (const request of reading.request_json) {
    try {
      const parsed: unknown = JSON.parse(request);
      if (!isPlainObject(parsed)) {
        reject(ctx, "each request_json entry must be a JSON object");
        return;
      }
    } catch {
      reject(ctx, "each request_json entry must be valid JSON");
      return;
    }
  }
}).transform((reading): Omit<typeof reading, "usage_reported"> & { usage_reported?: boolean } => {
  if (reading.usage_reported === null || reading.usage_reported === undefined) {
    const { usage_reported: _omitted, ...rest } = reading;
    return rest;
  }
  return { ...reading, usage_reported: reading.usage_reported };
});
export type EvaluationReading = z.infer<typeof EvaluationReadingSchema>;

export const EvaluationCaseRunSchema = z.strictObject({
  case_id: Sha256Schema,
  input_sha256: Sha256Schema,
  forward: EvaluationReadingSchema.nullable().default(null),
  reverse: EvaluationReadingSchema.nullable().default(null),
});
export type EvaluationCaseRun = z.infer<typeof EvaluationCaseRunSchema>;

export const EvaluationRunSchema = z.strictObject({
  version: SchemaVersionSchema.default(EVALUATION_RUN_VERSION),
  set_sha256: Sha256Schema,
  split: EvaluationSplitSchema,
  model: EvaluationModelRefSchema,
  config_sha256: Sha256Schema,
  prompt_digest: Sha256Schema,
  grammar_digest: Sha256Schema,
  judge_policy_version: AccountingDaySchema,
  envelope_sha256: Sha256Schema,
  git_sha: CommitShaSchema,
  started_at: UtcSecondTimestampSchema,
  finished_at: UtcSecondTimestampSchema.nullable(),
  host: HostFingerprintRowSchema,
  state: z.enum(["not_run", "incomplete", "captured"]),
  cases: z.array(EvaluationCaseRunSchema),
}).superRefine((run, ctx) => {
  if (!(EVALUATION_RUN_ACCEPTED_VERSIONS as readonly string[]).includes(run.version)) {
    reject(ctx, `unrecognized evaluation run version ${run.version}`, ["version"]);
  }
  if (run.finished_at !== null && run.finished_at < run.started_at) {
    reject(ctx, "capture cannot finish before it starts", ["finished_at"]);
  }
  if (new Set(run.cases.map(entry => entry.case_id)).size !== run.cases.length) {
    reject(ctx, "duplicate captured cases", ["cases"]);
  }
  const bounded = run.judge_policy_version === BOUNDED_JUDGE_POLICY_VERSION;
  const chat = run.judge_policy_version === CHAT_JUDGE_POLICY_VERSION
    || run.judge_policy_version === EXPLANATION_JUDGE_POLICY_VERSION;
  if (chat && run.version < CHAT_JUDGE_POLICY_VERSION) {
    reject(ctx, "chat judging requires the versioned evaluation evidence contract", ["version"]);
  }
  if (bounded && run.version < BOUNDED_JUDGE_POLICY_VERSION) {
    reject(ctx, "bounded thinking requires the versioned evaluation evidence contract", ["version"]);
  }
  for (const entry of run.cases) {
    for (const reading of [entry.forward, entry.reverse]) {
      if (reading === null) continue;
      const hasUsage = reading.usage_reported !== undefined;
      if (bounded && (reading.thinking_spans !== 1 || !hasUsage)) {
        reject(ctx, "bounded thinking requires one span and a usage flag");
      }
      if (chat && (!hasUsage || reading.first_token_margin !== null || reading.first_token_window !== null)) {
        reject(ctx, "chat readings require usage evidence and no native diagnostics");
      }
      const expectedRequests = bounded || chat ? 1 : reading.thinking_spans + 1;
      if (reading.request_json.length !== expectedRequests) {
        reject(ctx, "request cardinality does not match the recorded judge policy");
      }
      if (!(bounded || chat) && hasUsage) {
        reject(ctx, "legacy readings do not declare a usage flag");
      }
    }
  }
  const complete = run.cases.every(entry => entry.forward !== null && entry.reverse !== null);
  if (run.state === "captured" && (run.cases.length === 0 || !complete)) {
    reject(ctx, "captured requires both readings of every selected case", ["state"]);
  }
  if (run.state === "captured" && run.finished_at === null) {
    reject(ctx, "captured requires its UTC finish instant", ["finished_at"]);
  }
  if (run.state === "not_run" && run.cases.some(entry => entry.forward !== null || entry.reverse !== null)) {
    reject(ctx, "not_run cannot contain model readings", ["state"]);
  }
}).meta({
  version: EVALUATION_RUN_VERSION,
  changelog: [
    { version: "2026-12-10", change: "Capture single-request chat readings without native token diagnostics." },
    { version: "2026-11-30", change: "Bind request cardinality and token usage evidence to judge policy." },
    { version: "2026-11-05", change: "Declare private two-order judge capture and provenance." },
  ],
});
export type EvaluationRun = z.infer<typeof EvaluationRunSchema>;

export function deriveEvaluationRunHeaderSha256(run: EvaluationRun): string {
  const { state: _state, finished_at: _finished, cases: _cases, ...header } = run;
  return deriveEvaluationTextDigest(formatEvaluationCanonicalJson(header));
}

export const EvaluationClassMetricsSchema = z.strictObject({
  precision: RateSchema.nullable(),
  recall: RateSchema.nullable(),
  precision_lower: RateSchema.nullable(),
  precision_upper: RateSchema.nullable(),
  recall_lower: RateSchema.nullable(),
  recall_upper: RateSchema.nullable(),
  precision_interval_reason: IntervalReasonSchema.nullable(),
  recall_interval_reason: IntervalReasonSchema.nullable(),
}).superRefine((metrics, ctx) => {
  for (const name of ["precision", "recall"] as const) {
    const value = metrics[name];
    const lower = metrics[`${name}_lower`];
    const upper = metrics[`${name}_upper`];
    const reason = metrics[`${name}_interval_reason`];
    if ((lower === null) !== (upper === null)) {
      reject(ctx, "interval bounds must be present together", [name]);
    }
    if (lower !== null && upper !== null && (lower > upper || value === null || reason !== null)) {
      reject(ctx, "a measured interval needs an ordered pair and a metric", [name]);
    }
    if (lower === null && reason === null) {
      reject(ctx, "unavailable intervals require a fixed reason", [name]);
    }
  }
});
export type EvaluationClassMetrics = z.infer<typeof EvaluationClassMetricsSchema>;

function exactVerdictRecord<T extends z.ZodType>(valueSchema: T) {
  return z.strictObject({
    YES: valueSchema,
    NO: valueSchema,
    UNCLEAR: valueSchema,
  });
}

function exactPredictionRecord<T extends z.ZodType>(valueSchema: T) {
  return z.strictObject({
    YES: valueSchema,
    NO: valueSchema,
    UNCLEAR: valueSchema,
    DISAGREE: valueSchema,
    REFUSED: valueSchema,
  });
}

export const EvaluationStreamReportSchema = z.strictObject({
  stream: EvaluationStreamSchema,
  case_count: CountSchema,
  group_count: CountSchema,
  qualified_label_count: CountSchema,
  gold_counts: exactVerdictRecord(CountSchema),
  prediction_counts: exactPredictionRecord(CountSchema),
  confusion: exactVerdictRecord(exactPredictionRecord(CountSchema)),
  valid_agreement_count: CountSchema,
  unclear_count: CountSchema,
  refusal_count: CountSchema,
  disagreement_count: CountSchema,
  class_metrics: exactVerdictRecord(EvaluationClassMetricsSchema),
  margin_diagnostics: exactPredictionRecord(RateSchema.nullable()).nullable(),
}).superRefine((report, ctx) => {
  if (
    !(report.group_count <= report.case_count && report.qualified_label_count <= report.case_count)
    || (report.group_count === 0) !== (report.case_count === 0)
  ) {
    reject(ctx, "support cannot exceed the declared case population");
  }
  const goldSum = SAME_EVENT_VERDICTS.reduce((sum, word) => sum + report.gold_counts[word], 0);
  if (goldSum !== report.qualified_label_count) {
    reject(ctx, "gold counts must account for qualified labels");
  }
  const predictionSum = EVALUATION_PREDICTIONS.reduce((sum, word) => sum + report.prediction_counts[word], 0);
  if (predictionSum > report.case_count) {
    reject(ctx, "predictions cannot exceed declared cases");
  }
  let known = 0;
  for (const gold of SAME_EVENT_VERDICTS) {
    const row = report.confusion[gold];
    const rowSum = EVALUATION_PREDICTIONS.reduce((sum, pred) => sum + row[pred], 0);
    known += rowSum;
    if (rowSum > report.gold_counts[gold]) {
      reject(ctx, "confusion exceeds qualified gold support");
    }
  }
  if (known < report.qualified_label_count + predictionSum - report.case_count) {
    reject(ctx, "confusion omits known label/prediction overlap");
  }
  for (const pred of EVALUATION_PREDICTIONS) {
    const colSum = SAME_EVENT_VERDICTS.reduce((sum, gold) => sum + report.confusion[gold][pred], 0);
    if (colSum > report.prediction_counts[pred]) {
      reject(ctx, "confusion exceeds captured prediction support");
    }
  }
  const agreedSum = SAME_EVENT_VERDICTS.reduce((sum, word) => sum + report.prediction_counts[word], 0);
  if (
    report.valid_agreement_count !== agreedSum
    || report.unclear_count !== report.prediction_counts.UNCLEAR
    || report.refusal_count !== report.prediction_counts.REFUSED
    || report.disagreement_count !== report.prediction_counts.DISAGREE
  ) {
    reject(ctx, "outcome counts disagree with prediction categories");
  }
});
export type EvaluationStreamReport = z.infer<typeof EvaluationStreamReportSchema>;

export const EvaluationReportSchema = z.strictObject({
  version: SchemaVersionSchema.default(EVALUATION_REPORT_VERSION),
  set_sha256: Sha256Schema,
  labels_sha256: Sha256Schema,
  run_sha256: Sha256Schema,
  report_settings: ContentSimilarityEvaluationConfigSchema,
  state: z.enum(["blocked", "measured"]),
  blockers: z.array(EvaluationBlockerSchema),
  streams: z.array(EvaluationStreamReportSchema),
}).superRefine((report, ctx) => {
  if (report.version !== EVALUATION_REPORT_VERSION) {
    reject(ctx, `unrecognized evaluation report version ${report.version}`, ["version"]);
  }
  if (new Set(report.blockers).size !== report.blockers.length) {
    reject(ctx, "duplicate report blockers", ["blockers"]);
  }
  if ((report.state === "blocked") !== (report.blockers.length > 0)) {
    reject(ctx, "blocked requires blockers; measured forbids them", ["state"]);
  }
  const streamSet = new Set(report.streams.map(row => row.stream));
  if (report.streams.length !== 2 || !streamSet.has("representative") || !streamSet.has("challenge")) {
    reject(ctx, "report both streams separately", ["streams"]);
    return;
  }
  if (report.state === "measured" && !report.streams.some(stream => stream.case_count > 0)) {
    reject(ctx, "measured requires at least one selected case", ["streams"]);
  }
  for (const stream of report.streams) {
    if (report.state === "blocked") {
      const hasMetric = SAME_EVENT_VERDICTS.some((verdict) => {
        const metric = stream.class_metrics[verdict];
        return metric.precision !== null
          || metric.recall !== null
          || metric.precision_lower !== null
          || metric.recall_lower !== null;
      });
      if (hasMetric || stream.margin_diagnostics !== null) {
        reject(ctx, "blocked reports cannot carry quality metrics");
      }
      continue;
    }
    const predictionTotal = EVALUATION_PREDICTIONS.reduce((sum, pred) => sum + stream.prediction_counts[pred], 0);
    const confusionComplete = SAME_EVENT_VERDICTS.every((gold) => {
      const rowTotal = EVALUATION_PREDICTIONS.reduce((sum, pred) => sum + stream.confusion[gold][pred], 0);
      return rowTotal === stream.gold_counts[gold];
    });
    if (
      stream.qualified_label_count !== stream.case_count
      || predictionTotal !== stream.case_count
      || !confusionComplete
    ) {
      reject(ctx, "measured requires complete labels, captures and confusion");
      continue;
    }
    for (const verdict of SAME_EVENT_VERDICTS) {
      const metric = stream.class_metrics[verdict];
      if (metric.precision_interval_reason === "blocked" || metric.recall_interval_reason === "blocked") {
        reject(ctx, "measured metrics cannot carry blocked interval reasons");
      }
      const correct = stream.confusion[verdict][verdict];
      const predicted = stream.prediction_counts[verdict];
      const gold = stream.gold_counts[verdict];
      const expectedPrecision = predicted > 0 ? correct / predicted : null;
      const expectedRecall = gold > 0 ? correct / gold : null;
      if (metric.precision !== expectedPrecision || metric.recall !== expectedRecall) {
        reject(ctx, "class metrics disagree with the complete confusion table");
      }
    }
  }
}).meta({
  version: EVALUATION_REPORT_VERSION,
  changelog: [
    { version: "2026-11-05", change: "Declare coverage-aware reports and actual scoring settings." },
  ],
});
export type EvaluationReport = z.infer<typeof EvaluationReportSchema>;
