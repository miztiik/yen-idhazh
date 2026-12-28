/** What a served digest day contains, with the checks its cached reader depends on. */
import { z } from "zod";
import {
  DigestBandReasonSchema, DigestBandSchema, DigestBooleanSchema, DigestCountSchema,
  DigestDateSchema, DigestLeadSchema, DigestPositiveCountSchema, DigestRankScoreSchema, DigestRetentionSchema,
  DigestRunRefSchema, DigestSchemaVersionSchema, DigestStanceSchema, DigestSummarySchema,
  DigestTimeSourceSchema, DigestTimestampSchema,
  DigestVerticalRefSchema, DigestVisualKindSchema, DigestVisualStateSchema, EARLIER_OUTLETS_MAX,
  EarlierStorySchema,
} from "./digest-day.schema";
import {
  DigestItemIdSchema, NonEmptySchema, PositiveCountSchema, RelPathSchema, SlugSchema, UrlSchema, reject,
} from "./primitives";

export const DIGEST_VIEW_VERSION = "2026-12-28";
export const COVERAGE_NAMES_MAX = 3;

const changelog = [
  { version: "2026-12-28", change: "Carry each lead's reason kind and watched subject, its first-led time, the day's earlier leads and each story's newsroom counts for the previous day and across both days.", why: "The page tags why a story leads, marks a new story, lists earlier leads and says whether a story is growing." },
  { version: "2026-12-08", change: "Carry current labels and derived section counts alongside legacy items.", why: "A mixed edition keeps the recorded label variant for each article." },
  { version: "2026-12-03", change: "Remove publisher kind from the reader view.", why: "Story cards use content-derived article kind without feed-label fallbacks." },
  { version: "2026-11-28", change: "Project optional article_kind, sentiment, and gated stances to reader view.", why: "Reader cards render editorial classifiers while older served days keep null." },
  { version: "2026-11-11", change: "Project retired visual kinds to no visual while retaining legacy charts.", why: "Old actor pointers must not reach a chart reader or a retired renderer." },
  { version: "2026-08-31", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

function withoutKey(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.hasOwn(value, key)) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function withoutNullKind(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return (value as Record<string, unknown>).kind === null ? withoutKey(value, "kind") : value;
}

function withoutNullDerivedLists(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const omitted = ["sections"].filter(key => record[key] === null);
  return omitted.length === 0
    ? value
    : Object.fromEntries(Object.entries(record).filter(([key]) => !omitted.includes(key)));
}

export const DigestCoverageSchema = z.strictObject({
  source_name: NonEmptySchema,
  item_id: DigestItemIdSchema,
});

export const DigestViewVisualSchema = z.preprocess(
  withoutNullKind,
  z.strictObject({
    state: DigestVisualStateSchema,
    data_path: RelPathSchema.nullable().default(null),
    alt: z.string().min(1).max(500).nullable().default(null),
    kind: DigestVisualKindSchema.nullable().optional(),
  }),
);

const DigestViewItemSchemaBase = z.strictObject({
  item_id: DigestItemIdSchema,
  vertical: SlugSchema.nullable().optional(),
  desk: SlugSchema.nullable().optional(),
  section_id: SlugSchema.nullable().optional(),
  tags: z.array(SlugSchema).optional(),
  title: z.string().min(1).max(500),
  summary: DigestSummarySchema,
  reader_note: z.string().nullable().default(null),
  band: DigestBandSchema,
  band_reason: DigestBandReasonSchema.nullable().default(null),
  truncated: DigestBooleanSchema.default(false),
  visual: DigestViewVisualSchema.nullable().default(null),
  source_name: NonEmptySchema,
  source_id: SlugSchema,
  source_url: UrlSchema,
  published_at: DigestTimestampSchema.nullable().default(null),
  time_source: DigestTimeSourceSchema.nullable().default(null),
  carried_by: DigestPositiveCountSchema.nullable().default(null),
  watchlist_hit: DigestBooleanSchema.nullable().default(null),
  on_front_page: DigestBooleanSchema.nullable().default(null),
  rank_score: DigestRankScoreSchema.nullable().default(null),
  also_covered_by: DigestCountSchema.nullable().default(null),
  introduced_by_run: DigestPositiveCountSchema,
  lenses: z.array(SlugSchema).optional(),
  same_story_as: DigestItemIdSchema.nullable().default(null),
  covered_by: z.array(DigestCoverageSchema).max(COVERAGE_NAMES_MAX).default([]),
  also_ran_earlier: z.array(EarlierStorySchema).max(EARLIER_OUTLETS_MAX).default([]),
  article_kind: SlugSchema.nullable().default(null),
  sentiment: SlugSchema.nullable().default(null),
  stances: z.array(DigestStanceSchema).nullable().default(null),
  newsrooms_previous_day: DigestPositiveCountSchema.nullable().default(null),
  story_newsrooms: DigestPositiveCountSchema.nullable().default(null),
});

export const DigestViewItemSchema = z.preprocess(
  value => withoutKey(value, "key_points"),
  DigestViewItemSchemaBase.superRefine((value, ctx) => {
    const fields = new Set(Object.keys(value));
    const currentLabelFields = ["section_id", "tags"].filter(key => fields.has(key));
    const legacyLabelFields = ["vertical", "desk", "lenses"].filter(key => fields.has(key));
    const currentLabelsPresent = currentLabelFields.length > 0;
    if (currentLabelsPresent
      && (currentLabelFields.length !== 2 || legacyLabelFields.length > 0)) {
      reject(ctx, "current labels require section_id and tags without legacy labels");
    } else if (!currentLabelsPresent
      && (value.vertical == null || !value.item_id.startsWith(`${value.vertical}-`))) {
      reject(ctx, "item_id must be addressed <vertical>-<NN>", ["vertical"]);
    }
    if (value.tags && new Set(value.tags).size !== value.tags.length) {
      reject(ctx, "tags must not repeat a slug", ["tags"]);
    }
    if (value.time_source !== null && (value.time_source !== "unknown") !== (value.published_at !== null)) {
      reject(ctx, "time_source names a clock exactly when published_at carries a time", ["time_source"]);
    }
  }),
);

export const DigestSectionMembershipSchema = z.strictObject({
  id: SlugSchema,
  count: PositiveCountSchema,
});

function validateDigestView(
  value: {
    items: z.infer<typeof DigestViewItemSchema>[];
    partial: boolean | null; items_failed: number | null; items_planned: number | null;
    verticals?: z.infer<typeof DigestVerticalRefSchema>[] | null | undefined;
    sections?: z.infer<typeof DigestSectionMembershipSchema>[] | null | undefined;
    leads: z.infer<typeof DigestLeadSchema>[] | null;
    earlier_leads: z.infer<typeof DigestLeadSchema>[] | null;
  },
  ctx: z.RefinementCtx,
): void {
  const itemIds = value.items.map(item => item.item_id);
  if (new Set(itemIds).size !== itemIds.length) reject(ctx, "item ids must be distinct within a day", ["items"]);
  const introduced = value.items.map(item => item.introduced_by_run);
  if (introduced.some((run, index) => index > 0 && introduced[index - 1]! > run)) {
    reject(ctx, "a later run appends; it never reorders what a reader already read", ["items"]);
  }

  if (value.partial !== null && value.items_failed !== null
    && value.partial !== (value.items_failed > 0)) {
    reject(ctx, "partial is exactly whether anything failed", ["partial"]);
  }
  if (value.items_planned !== null && value.items_failed !== null
    && value.items.length + value.items_failed > value.items_planned) {
    reject(ctx, "published plus failed cannot exceed planned", ["items_failed"]);
  }

  if (value.verticals !== undefined && value.verticals !== null) {
    const counts = new Map(value.verticals.map(vertical => [vertical.id, vertical.count]));
    if (counts.size !== value.verticals.length) reject(ctx, "vertical ids must be distinct", ["verticals"]);
    const verticalCounts = new Map<string, number>();
    const deskCounts = new Map<string, number>();
    for (const item of value.items) {
      if (item.vertical === undefined || item.vertical === null) continue;
      verticalCounts.set(item.vertical, (verticalCounts.get(item.vertical) ?? 0) + 1);
      const desk = item.desk ?? item.vertical;
      deskCounts.set(desk, (deskCounts.get(desk) ?? 0) + 1);
    }
    const unlistedVerticals = [...verticalCounts.keys()].filter(id => !counts.has(id)).sort();
    if (unlistedVerticals.length > 0) {
      reject(ctx, `items name an unlisted vertical: ${unlistedVerticals.join(", ")}`, ["verticals"]);
    }
    for (const [id, count] of counts) {
      if ((verticalCounts.get(id) ?? 0) !== count) {
        reject(ctx, `vertical ${id} count disagrees with its items`, ["verticals"]);
      }
    }
    const unlistedDesks = [...deskCounts.keys()].filter(id => !counts.has(id)).sort();
    if (unlistedDesks.length > 0) {
      reject(ctx, `items name an unlisted desk: ${unlistedDesks.join(", ")}`, ["verticals"]);
    }
    for (const vertical of value.verticals) {
      if (vertical.desk_count !== null && (deskCounts.get(vertical.id) ?? 0) !== vertical.desk_count) {
        reject(ctx, `desk ${vertical.id} desk_count disagrees with its items`, ["verticals"]);
      }
    }
  }

  if (value.sections !== undefined && value.sections !== null) {
    const counts = new Map(value.sections.map(section => [section.id, section.count]));
    const memberships = new Map<string, number>();
    for (const item of value.items) {
      const membership = Object.hasOwn(item, "section_id") ? item.section_id : (item.desk ?? item.vertical);
      if (membership !== undefined && membership !== null) {
        memberships.set(membership, (memberships.get(membership) ?? 0) + 1);
      }
    }
    if (counts.size !== value.sections.length || counts.size !== memberships.size
      || [...counts].some(([id, count]) => memberships.get(id) !== count)) {
      reject(ctx, "sections disagree with published item memberships", ["sections"]);
    }
  }

  if (value.leads !== null) {
    const leadIds = value.leads.map(lead => lead.item_id);
    if (new Set(leadIds).size !== leadIds.length) reject(ctx, "one story may lead only once", ["leads"]);
    const heldIds = new Set(itemIds);
    if (leadIds.some(itemId => !heldIds.has(itemId))) {
      reject(ctx, "a lead names a story this day does not hold", ["leads"]);
    }
  }
  if (value.earlier_leads !== null && value.earlier_leads.some(lead => !itemIds.includes(lead.item_id))) {
    reject(ctx, "an earlier lead names a story this day does not hold", ["earlier_leads"]);
  }
}

export const DigestViewSchema = z.preprocess(
  withoutNullDerivedLists,
  z.strictObject({
    version: DigestSchemaVersionSchema.default(DIGEST_VIEW_VERSION),
    date: DigestDateSchema.nullable().default(null),
    generated_at: DigestTimestampSchema.nullable().default(null),
    partial: DigestBooleanSchema.nullable().default(null),
    items_planned: DigestCountSchema.nullable().default(null),
    items_failed: DigestCountSchema.nullable().default(null),
    retention_window_months: DigestRetentionSchema.nullable().default(null),
    runs: z.array(DigestRunRefSchema).min(1).nullable().default(null),
    verticals: z.array(DigestVerticalRefSchema).nullable().default(null),
    sections: z.array(DigestSectionMembershipSchema).nullable().optional(),
    leads: z.array(DigestLeadSchema).nullable().default(null),
    earlier_leads: z.array(DigestLeadSchema).nullable().default(null),
    items: z.array(DigestViewItemSchema),
  }).superRefine(validateDigestView),
).meta({
  version: DIGEST_VIEW_VERSION,
  changelog,
  readCompatibility: "source_kind is not projected from stored days; absent reason_kind, reason_subject, first_led_at, earlier_leads, newsrooms_previous_day and story_newsrooms are unknown; absent article_kind, sentiment, and stances default to null; retired visual kinds project to null; absent/null historical kinds retain the chart path; cached-day ingestion applies the same rule; absent current labels preserve legacy filing, while null section_id with tags is unsectioned; older views may omit the derived sections",
});

export type DigestCoverage = z.infer<typeof DigestCoverageSchema>;
export type DigestViewVisual = z.infer<typeof DigestViewVisualSchema>;
export type DigestViewItem = z.infer<typeof DigestViewItemSchema>;
export type DigestSectionMembership = z.infer<typeof DigestSectionMembershipSchema>;
export type DigestView = z.infer<typeof DigestViewSchema>;
