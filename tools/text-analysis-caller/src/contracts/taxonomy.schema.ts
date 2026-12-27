/** Which taxonomy shapes and lifecycle values may current and historical configs use? */
import { z } from "zod";
import { isNonblankUtf8 } from "../codepoints";
import { UtcDateStampSchema } from "./validation.schema";

export const TAXONOMY_VERSION = "2026-12-17" as const;

const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const LifecycleStatusSchema = z.enum(["draft", "active", "retired"]);
const DefinitionSchema = z.string().max(240);
const MatchTermSchema = z.string().min(2).regex(/^[A-Za-z0-9][A-Za-z0-9 '/&.-]*$/);

function checkRetiredOn(
  entry: { status: "draft" | "active" | "retired"; retired_on?: string | null | undefined },
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const retired = entry.status === "retired";
  const hasRetiredOn = entry.retired_on !== null && entry.retired_on !== undefined;
  if (retired && !hasRetiredOn) {
    ctx.addIssue({ code: "custom", message: "A retired entry must carry retired_on", path });
  }
  if (!retired && hasRetiredOn) {
    ctx.addIssue({
      code: "custom",
      message: "retired_on is only meaningful on a retired entry",
      path,
    });
  }
}

const VerticalEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
  floor: z.int().nonnegative().default(0),
  ceiling: z.number().finite().gt(0).lte(1).default(1),
  is_auto_discovered: z.boolean().default(false),
});

const LensEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
  keywords: z.array(MatchTermSchema).default([]),
  weight: z.number().finite().nonnegative().default(0),
  is_auto_discovered: z.boolean().default(false),
});

const EventEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
  keywords: z.array(MatchTermSchema).default([]),
});

const SourceTierEntrySchema = z.strictObject({
  id: z.int().positive(),
  display_name: z.string().min(1),
  weight: z.number().finite().min(0).max(1),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
});

const ArticleKindEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
  opens_stance_gate: z.boolean().default(false),
  show_on_item: z.boolean().default(false),
});

const SentimentEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
});

const StancePoleEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  definition: DefinitionSchema.default(""),
});

const StanceAxisEntrySchema = z.strictObject({
  id: SlugSchema,
  display_name: z.string().min(1),
  question: DefinitionSchema.default(""),
  decline_id: SlugSchema.default("not-applicable"),
  decline_definition: DefinitionSchema.default(
    "The piece takes no clear position on this question.",
  ),
  poles: z.array(StancePoleEntrySchema).min(2),
  status: LifecycleStatusSchema.default("active"),
  retired_on: UtcDateStampSchema.nullable().optional(),
});

export const TaxonomyConfigSchema = z.strictObject({
  version: UtcDateStampSchema,
  sections: z.array(VerticalEntrySchema).optional(),
  verticals: z.array(VerticalEntrySchema).optional(),
  tags: z.array(LensEntrySchema).optional(),
  lenses: z.array(LensEntrySchema).optional(),
  events: z.array(EventEntrySchema),
  source_tiers: z.array(SourceTierEntrySchema).default([]),
  default_entity_tier: z.int().positive().nullable().optional(),
  article_kinds: z.array(ArticleKindEntrySchema).default([]),
  sentiments: z.array(SentimentEntrySchema).default([]),
  stance_axes: z.array(StanceAxisEntrySchema).default([]),
}).superRefine((value, ctx) => {
  if ((value.sections !== undefined) === (value.verticals !== undefined)) {
    ctx.addIssue({
      code: "custom",
      message: "Taxonomy must supply exactly one of sections or verticals.",
      path: ["sections"],
    });
    return;
  }
  if ((value.tags !== undefined) === (value.lenses !== undefined)) {
    ctx.addIssue({
      code: "custom",
      message: "Taxonomy must supply exactly one of tags or lenses.",
      path: ["tags"],
    });
    return;
  }
  const verticals = value.sections ?? value.verticals ?? [];
  const lenses = value.tags ?? value.lenses ?? [];
  const groups: [string, { id: string | number }[]][] = [
    ["vertical", verticals],
    ["lens", lenses],
    ["event", value.events],
    ["source tier", value.source_tiers],
    ["article kind", value.article_kinds],
    ["sentiment", value.sentiments],
    ["stance axis", value.stance_axes],
  ];
  for (const [kind, entries] of groups) {
    const ids = entries.map(entry => entry.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: `${kind} ids must be distinct` });
    }
  }
  const lifecycledGroups = [
    verticals,
    lenses,
    value.events,
    value.source_tiers,
    value.article_kinds,
    value.sentiments,
    value.stance_axes,
  ];
  for (const entries of lifecycledGroups) {
    entries.forEach((entry, index) => checkRetiredOn(entry, ctx, [index]));
  }
  for (const entry of [...verticals, ...lenses, ...value.events, ...value.article_kinds, ...value.sentiments]) {
    if (entry.status === "active" && !isNonblankUtf8(entry.definition)) {
      ctx.addIssue({
        code: "custom",
        message: `Active taxonomy entry ${entry.id} requires a nonblank definition`,
      });
    }
  }
  for (const axis of value.stance_axes) {
    const poleIds = axis.poles.map(pole => pole.id);
    if (new Set(poleIds).size !== poleIds.length || poleIds.includes(axis.decline_id)) {
      ctx.addIssue({ code: "custom", message: `Invalid stance axis poles on ${axis.id}` });
    }
    if (axis.status === "active") {
      if (!isNonblankUtf8(axis.question) || !isNonblankUtf8(axis.decline_definition)) {
        ctx.addIssue({ code: "custom", message: `Active stance axis ${axis.id} lacks copy` });
      }
      for (const pole of axis.poles) {
        if (!isNonblankUtf8(pole.definition)) {
          ctx.addIssue({ code: "custom", message: `Active stance pole ${pole.id} lacks copy` });
        }
      }
    }
  }
}).meta({
  version: TAXONOMY_VERSION,
  readCompatibility:
    "Accepts current sections/tags and historical verticals/lenses taxonomy files while refusing ambiguous dual keys.",
  changelog: [
    {
      version: TAXONOMY_VERSION,
      change: "Validate taxonomy vocabularies in TypeScript.",
    },
  ],
});

export function taxonomyConfigJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(TaxonomyConfigSchema, { io: "input" }) as Record<string, unknown>;
}
