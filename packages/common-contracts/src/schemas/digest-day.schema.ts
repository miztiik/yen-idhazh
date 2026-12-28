/** What a stored digest day must contain, including the frozen days readers still open. */
import { z } from "zod";
import {
  DateStampSchema, DigestItemIdSchema, NonEmptySchema, RelPathSchema, RunIdSchema,
  SchemaVersionSchema, SlugSchema, TimestampSchema, UrlSchema, reject,
} from "./primitives";

export const DIGEST_DAY_VERSION = "2026-12-28";
export const EARLIER_OUTLETS_MAX = 3;

const changelog = [
  { version: "2026-12-28", change: "Record which claim and watched subject each lead's reason names, when it first led, which leads dropped out and how many newsrooms ran a story the previous day and across both days.", why: "The page can tag why a story leads without parsing the sentence, mark a new story, list earlier leads and say whether a story is growing without reading history." },
  { version: "2026-12-08", change: "Read current content labels alongside historical digest items.", why: "Item membership can change without rekeying an already shared address." },
  { version: "2026-12-03", change: "Use observed source form and omit publisher kind on new digest items.", why: "Article metadata comes from the page, not the feed that linked to it." },
  { version: "2026-11-28", change: "Add optional article_kind, sentiment, and gated stances to DigestItem.", why: "Published stories carry Turn 1 classifications while older days stay valid." },
  { version: "2026-11-15", change: "Fresh confidence uses faithfulness alone; historical decisions stay readable.", why: "Retired number and hedge checks must not surface as current reader warnings." },
  { version: "2026-08-21", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

export const DigestBandSchema = z.enum(["high", "medium", "low"]);
export const DigestBandReasonSchema = z.enum([
  "unsupported_number", "not_scored", "lead_missing", "hedge_dropped", "faithfulness",
]);
export const DigestTimeSourceSchema = z.enum(["feed", "first_seen", "unknown"]);
export const DigestSourceFormSchema = z.enum(["article", "abstract", "unknown"]);
export const DigestVisualKindSchema = z.enum(["chart", "whowhat", "none"]);
export const DigestVisualStateSchema = z.enum(["absent", "rendered", "render_failed"]);

export const DigestDateSchema = DateStampSchema;
export const DigestTimestampSchema = TimestampSchema;
export const DigestSchemaVersionSchema = SchemaVersionSchema;
const DigestRunIdSchema = RunIdSchema;

export const DigestCountSchema = z.int().nonnegative();
export const DigestPositiveCountSchema = z.int().positive();
export const DigestRetentionSchema = z.int().min(-1);
export const DigestRankScoreSchema = z.number().nonnegative();
export const DigestBooleanSchema = z.boolean();

function withoutKeys(value: unknown, keys: readonly string[]): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!keys.some(key => Object.hasOwn(record, key))) return value;
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
}

function withoutNullSourceKind(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return record.source_kind === null ? withoutKeys(value, ["source_kind"]) : value;
}

function withoutNullVerticals(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return record.verticals === null ? withoutKeys(value, ["verticals"]) : value;
}

export const DigestStanceSchema = z.strictObject({
  axis: SlugSchema,
  value: SlugSchema,
});

export const DigestVisualSchema = z.preprocess(
  value => {
    const retiredPathRemoved = withoutKeys(value, ["path"]);
    if (typeof retiredPathRemoved !== "object" || retiredPathRemoved === null || Array.isArray(retiredPathRemoved)) {
      return retiredPathRemoved;
    }
    const record = retiredPathRemoved as Record<string, unknown>;
    return record.kind == null ? { ...record, kind: "chart" } : retiredPathRemoved;
  },
  z.strictObject({
    kind: DigestVisualKindSchema.default("chart"),
    state: DigestVisualStateSchema,
    data_path: RelPathSchema.nullable().default(null),
    alt: z.string().min(1).max(500).nullable().default(null),
  }).superRefine((value, ctx) => {
    if (value.data_path !== null && value.state !== "rendered") {
      reject(ctx, "a data path is present only on a visual that rendered", ["data_path"]);
    }
  }),
);

export const DigestRunRefSchema = z.strictObject({
  n: DigestPositiveCountSchema,
  at: DigestTimestampSchema,
  items_added: DigestCountSchema,
  run_id: DigestRunIdSchema.nullable().default(null),
  completed_at: DigestTimestampSchema.nullable().default(null),
});

export const DigestVerticalRefSchema = z.strictObject({
  id: SlugSchema,
  display_name: NonEmptySchema,
  count: DigestCountSchema,
  desk_count: DigestCountSchema.nullable().default(null),
  considered: DigestCountSchema.nullable().default(null),
  too_old: DigestCountSchema.nullable().default(null),
  below_feed_floor: DigestBooleanSchema.nullable().default(null),
}).superRefine((value, ctx) => {
  const absent = [
    value.considered === null,
    value.too_old === null,
    value.below_feed_floor === null,
  ];
  if (absent.some(Boolean) && !absent.every(Boolean)) {
    reject(ctx, "a topic carries every shortfall field or none of them");
  }
  if (value.considered !== null && value.too_old !== null && value.too_old > value.considered) {
    reject(ctx, "a topic cannot drop more stories than it considered", ["too_old"]);
  }
});

export const DigestLeadReasonKindSchema = z.enum([
  "multi-outlet-cluster",
  "shared-subject",
  "watchlist",
  "carried-by",
  "desk-fallback",
]);

export const DigestLeadSchema = z.strictObject({
  item_id: DigestItemIdSchema,
  reason: NonEmptySchema,
  /** Which claim the sentence makes. Null on a day published before this was recorded. */
  reason_kind: DigestLeadReasonKindSchema.nullable().default(null),
  /** The watched subject the sentence names, so a page can tag the story without parsing it. */
  reason_subject: NonEmptySchema.nullable().default(null),
  /** UTC instant the story first led this day. Null where the day led it before this was recorded. */
  first_led_at: DigestTimestampSchema.nullable().default(null),
}).superRefine((value, ctx) => {
  if (value.reason_subject !== null
    && value.reason_kind !== "shared-subject" && value.reason_kind !== "watchlist") {
    reject(ctx, "only a shared-subject or watchlist reason names a subject", ["reason_subject"]);
  }
});

export const EarlierStorySchema = z.strictObject({
  date: DigestDateSchema,
  item_id: DigestItemIdSchema,
  source_name: NonEmptySchema,
});

function normalizePublishedProse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " ");
  const blocks = text.split(/\n(?:(?!\n)\p{White_Space})*\n\p{White_Space}*/u)
    .map(block => block
      .replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "")
      .split(/\p{White_Space}+/u)
      .filter(Boolean)
      .join(" "));
  return blocks.filter(Boolean).join("\n\n");
}

export const DigestSummarySchema = z.preprocess(normalizePublishedProse, z.string().min(1));

const DigestItemSchemaBase = z.strictObject({
  item_id: DigestItemIdSchema,
  vertical: SlugSchema.nullable().optional(),
  desk: SlugSchema.nullable().optional(),
  secondary_desk: SlugSchema.nullable().optional(),
  section_id: SlugSchema.nullable().optional(),
  tags: z.array(SlugSchema).optional(),
  title: z.string().min(1).max(500),
  source_url: UrlSchema,
  source_id: SlugSchema,
  source_name: NonEmptySchema,
  source_kind: SlugSchema.nullable().optional(),
  published_at: DigestTimestampSchema.nullable().default(null),
  time_source: DigestTimeSourceSchema.nullable().default(null),
  summary: DigestSummarySchema,
  article_kind: SlugSchema.nullable().default(null),
  sentiment: SlugSchema.nullable().default(null),
  stances: z.array(DigestStanceSchema).nullable().default(null),
  lenses: z.array(SlugSchema).optional(),
  events: z.array(SlugSchema).default([]),
  entities: z.array(SlugSchema).default([]),
  band: DigestBandSchema,
  band_reason: DigestBandReasonSchema.nullable().default(null),
  source_form: DigestSourceFormSchema.default("unknown"),
  reader_note: z.string().nullable().default(null),
  truncated: DigestBooleanSchema.default(false),
  visual: DigestVisualSchema.nullable().default(null),
  carried_by: DigestPositiveCountSchema.nullable().default(null),
  watchlist_hit: DigestBooleanSchema.nullable().default(null),
  on_front_page: DigestBooleanSchema.nullable().default(null),
  rank_score: DigestRankScoreSchema.nullable().default(null),
  also_covered_by: DigestCountSchema.nullable().default(null),
  same_story_as: DigestItemIdSchema.nullable().default(null),
  also_ran_earlier: z.array(EarlierStorySchema).max(EARLIER_OUTLETS_MAX).default([]),
  /** Newsrooms that ran this story on the last earlier day it ran. Null where unknown or new. */
  newsrooms_previous_day: DigestPositiveCountSchema.nullable().default(null),
  /** Newsrooms over today's group and the whole group on that earlier day. Only the kept story carries it. */
  story_newsrooms: DigestPositiveCountSchema.nullable().default(null),
  introduced_by_run: DigestPositiveCountSchema,
  updated_at: DigestTimestampSchema.nullable().default(null),
  updated_by_run: DigestPositiveCountSchema.nullable().default(null),
});

export const DigestItemSchema = z.preprocess(
  value => withoutNullSourceKind(withoutKeys(value, ["key_points"])),
  DigestItemSchemaBase.superRefine((value, ctx) => {
    const fields = new Set(Object.keys(value));
    const currentLabelFields = ["section_id", "tags"].filter(key => fields.has(key));
    const legacyLabelFields = ["vertical", "desk", "secondary_desk", "lenses"].filter(key => fields.has(key));
    const currentLabelsPresent = currentLabelFields.length > 0;
    if (currentLabelsPresent
      && (currentLabelFields.length !== 2 || legacyLabelFields.length > 0)) {
      reject(ctx, "current labels require section_id and tags without legacy labels");
    } else if (!currentLabelsPresent) {
      if (value.vertical == null || !value.item_id.startsWith(`${value.vertical}-`)) {
        reject(ctx, "item_id must be addressed <vertical>-<NN>", ["vertical"]);
      }
    }
    if (value.tags && new Set(value.tags).size !== value.tags.length) {
      reject(ctx, "tags must not repeat a slug", ["tags"]);
    }
    if (value.secondary_desk != null && value.secondary_desk === (value.desk ?? value.vertical)) {
      reject(ctx, "secondary_desk repeats the desk the day filed the story under", ["secondary_desk"]);
    }
    if ((value.updated_at === null) !== (value.updated_by_run === null)) {
      reject(ctx, "a revision carries both updated_at and updated_by_run");
    }
    if (value.updated_by_run !== null && value.updated_by_run < value.introduced_by_run) {
      reject(ctx, "a revision cannot precede the run that introduced the item", ["updated_by_run"]);
    }
    if (value.time_source !== null && (value.time_source !== "unknown") !== (value.published_at !== null)) {
      reject(ctx, "time_source names a clock exactly when published_at carries a time", ["time_source"]);
    }
    if (value.same_story_as === value.item_id) {
      reject(ctx, "an item cannot be the same story as itself", ["same_story_as"]);
    }
    if (value.same_story_as !== null && value.also_covered_by === null) {
      reject(ctx, "an item the view collapses knows how many sources covered it", ["also_covered_by"]);
    }
    if (value.same_story_as !== null && value.newsrooms_previous_day !== null) {
      reject(ctx, "only the kept story counts the previous day's newsrooms", ["newsrooms_previous_day"]);
    }
    if (value.same_story_as !== null && value.story_newsrooms !== null) {
      reject(ctx, "only the kept story counts the story's newsrooms", ["story_newsrooms"]);
    }
    const earlierIds = value.also_ran_earlier.map(entry => entry.item_id);
    if (earlierIds.includes(value.item_id)) reject(ctx, "an item cannot have run earlier as itself");
    if (new Set(earlierIds).size !== earlierIds.length) reject(ctx, "an earlier telling is named once");
  }),
);

export const DigestEmbeddingsSchema = z.strictObject({
  model_id: SlugSchema,
  dimensions: DigestPositiveCountSchema,
  dtype: z.literal("int8"),
  vectors: z.record(z.string(), z.string()).default({}),
});

function validateDigestDay(
  value: {
    date: string; items_planned: number; items_failed: number | null; partial: boolean;
    runs: z.infer<typeof DigestRunRefSchema>[];
    verticals?: z.infer<typeof DigestVerticalRefSchema>[] | null | undefined;
    items: z.infer<typeof DigestItemSchema>[];
    leads: z.infer<typeof DigestLeadSchema>[];
    earlier_leads: z.infer<typeof DigestLeadSchema>[];
  },
  ctx: z.RefinementCtx,
): void {
  const itemIds = value.items.map(item => item.item_id);
  if (new Set(itemIds).size !== itemIds.length) reject(ctx, "item ids must be distinct within a day", ["items"]);
  const introduced = value.items.map(item => item.introduced_by_run);
  if (introduced.some((run, index) => index > 0 && introduced[index - 1]! > run)) {
    reject(ctx, "a later run appends; it never reorders what a reader already read", ["items"]);
  }

  const recordedRuns = new Set(value.runs.map(run => run.n));
  if (recordedRuns.size !== value.runs.length) reject(ctx, "two runs cannot share an ordinal", ["runs"]);
  if (introduced.some(run => !recordedRuns.has(run))) {
    reject(ctx, "an item cannot be introduced by a run that is not recorded", ["items"]);
  }
  if (value.items.some(item => item.updated_by_run !== null && !recordedRuns.has(item.updated_by_run))) {
    reject(ctx, "an item cannot be revised by a run that is not recorded", ["items"]);
  }
  for (const run of value.runs) {
    if (introduced.filter(ordinal => ordinal === run.n).length !== run.items_added) {
      reject(ctx, `run ${run.n} items_added disagrees with the items it introduced`, ["runs"]);
    }
  }

  const verticals = value.verticals ?? [];
  const verticalIds = new Set(verticals.map(vertical => vertical.id));
  if (verticalIds.size !== verticals.length) reject(ctx, "vertical ids must be distinct", ["verticals"]);
  for (const item of value.items) {
    if (item.section_id !== undefined || item.tags !== undefined) continue;
    if (item.vertical == null || !verticalIds.has(item.vertical)) {
      reject(ctx, `item ${item.item_id} names an unlisted vertical`, ["items"]);
    }
    if (item.desk != null && !verticalIds.has(item.desk)) {
      reject(ctx, `item ${item.item_id} names an unlisted desk`, ["items"]);
    }
    if (item.secondary_desk != null && !verticalIds.has(item.secondary_desk)) {
      reject(ctx, `item ${item.item_id} names an unlisted second desk`, ["items"]);
    }
  }
  for (const vertical of verticals) {
    const actual = value.items.filter(item => item.vertical === vertical.id).length;
    if (actual !== vertical.count) {
      reject(ctx, `vertical ${vertical.id} count disagrees with its items`, ["verticals"]);
    }
    if (vertical.desk_count !== null) {
      const drawn = value.items.filter(item => (item.desk ?? item.vertical) === vertical.id).length;
      if (drawn !== vertical.desk_count) {
        reject(ctx, `desk ${vertical.id} desk_count disagrees with its items`, ["verticals"]);
      }
    }
  }

  if (value.items_failed !== null) {
    if (value.partial !== (value.items_failed > 0)) {
      reject(ctx, "partial is exactly whether anything failed", ["partial"]);
    }
    if (value.items.length + value.items_failed > value.items_planned) {
      reject(ctx, "published plus failed cannot exceed planned", ["items_failed"]);
    }
  }

  const leadIds = value.leads.map(lead => lead.item_id);
  if (new Set(leadIds).size !== leadIds.length) reject(ctx, "one story may lead only once", ["leads"]);
  const heldIds = new Set(itemIds);
  if (leadIds.some(itemId => !heldIds.has(itemId))) {
    reject(ctx, "a lead names a story this day does not hold", ["leads"]);
  }

  const earlierLeadIds = value.earlier_leads.map(lead => lead.item_id);
  if (new Set(earlierLeadIds).size !== earlierLeadIds.length) {
    reject(ctx, "one story is listed once among earlier leads", ["earlier_leads"]);
  }
  if (earlierLeadIds.some(itemId => !heldIds.has(itemId))) {
    reject(ctx, "an earlier lead names a story this day does not hold", ["earlier_leads"]);
  }
  if (earlierLeadIds.some(itemId => leadIds.includes(itemId))) {
    reject(ctx, "a story leads now or led earlier, not both", ["earlier_leads"]);
  }

  const keptIds = new Set(value.items.filter(item => item.same_story_as === null).map(item => item.item_id));
  for (const item of value.items) {
    if (item.also_ran_earlier.some(entry => entry.date >= value.date)) {
      reject(ctx, `item ${item.item_id} names an earlier telling that is not before this day`, ["items"]);
    }
    if (item.same_story_as !== null && !keptIds.has(item.same_story_as)) {
      reject(ctx, `item ${item.item_id} collapses onto ${item.same_story_as}, which this day does not keep`, ["items"]);
    }
  }
}

export const DigestDaySchema = z.preprocess(
  withoutNullVerticals,
  z.strictObject({
    version: DigestSchemaVersionSchema.default(DIGEST_DAY_VERSION),
    date: DigestDateSchema,
    generated_at: DigestTimestampSchema,
    partial: DigestBooleanSchema,
    items_planned: DigestCountSchema,
    items_failed: DigestCountSchema.nullable().default(null),
    retention_window_months: DigestRetentionSchema.default(-1),
    runs: z.array(DigestRunRefSchema).min(1),
    verticals: z.array(DigestVerticalRefSchema).nullable().optional(),
    items: z.array(DigestItemSchema),
    leads: z.array(DigestLeadSchema).default([]),
    /** Stories that led earlier this day and no longer do, newest drop-out first. */
    earlier_leads: z.array(DigestLeadSchema).default([]),
    embeddings: DigestEmbeddingsSchema.nullable().default(null),
  }).superRefine(validateDigestDay),
).meta({
  version: DIGEST_DAY_VERSION,
  changelog,
  readCompatibility: "additive; absent article_kind, sentiment, and stances default to null; absent reason_kind, reason_subject and first_led_at default to null and absent earlier_leads to none; absent newsrooms_previous_day and story_newsrooms default to null; historical visual metadata remains readable; absent/null kinds are charts; retired actor pointers project to no visual without rewriting stored days; historical confidence decisions remain readable without regrading items; historical source forms are read as recorded and absent form is unknown; historical source_kind is inert, and new items omit it; current labels are present as a pair; absent keys retain historical labels; vertical statistics cover only legacy membership; the wrapper version is not item-level scoring provenance",
});

export type DigestStance = z.infer<typeof DigestStanceSchema>;
export type DigestVisual = z.infer<typeof DigestVisualSchema>;
export type DigestRunRef = z.infer<typeof DigestRunRefSchema>;
export type DigestVerticalRef = z.infer<typeof DigestVerticalRefSchema>;
export type DigestLeadReasonKind = z.infer<typeof DigestLeadReasonKindSchema>;
export type DigestLead = z.infer<typeof DigestLeadSchema>;
export type EarlierStory = z.infer<typeof EarlierStorySchema>;
export type DigestItem = z.infer<typeof DigestItemSchema>;
export type DigestEmbeddings = z.infer<typeof DigestEmbeddingsSchema>;
export type DigestDay = z.infer<typeof DigestDaySchema>;
