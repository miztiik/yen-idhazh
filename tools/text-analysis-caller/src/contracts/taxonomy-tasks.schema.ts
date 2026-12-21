/** Which active taxonomy definitions build the default GLiNER classification tasks? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { isNonblankUtf8 } from "../codepoints";
import { NonblankUtf8Schema, UtcDateStampSchema } from "./caller-settings.schema";

export const TAXONOMY_TASKS_VERSION = "2026-12-17" as const;
export const TAXONOMY_PATH = "config/taxonomy.json" as const;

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
  version: TAXONOMY_TASKS_VERSION,
  readCompatibility:
    "Accepts current sections/tags and historical verticals/lenses taxonomy files while refusing ambiguous dual keys.",
  changelog: [
    {
      version: TAXONOMY_TASKS_VERSION,
      change: "Validate taxonomy vocabularies in TypeScript for default GLiNER classification.",
    },
  ],
});

export type ClassificationTaskDefinition = {
  labels: Record<string, string>;
  multi_label: boolean;
};

export const ClassificationTaskDefinitionSchema = z.strictObject({
  labels: z.record(NonblankUtf8Schema, NonblankUtf8Schema).refine(
    labels => Object.keys(labels).length > 0,
    "Classification tasks require at least one label.",
  ),
  multi_label: z.boolean(),
});

export const ClassificationTasksMapSchema = z.record(
  NonblankUtf8Schema,
  ClassificationTaskDefinitionSchema,
).refine(
  tasks => Object.keys(tasks).length > 0,
  "Classification requires at least one task.",
).meta({
  version: TAXONOMY_TASKS_VERSION,
  readCompatibility: "Caller-defined tasks map task names to label definitions and multi_label.",
  changelog: [
    {
      version: TAXONOMY_TASKS_VERSION,
      change: "Declare caller-defined classification task maps.",
    },
  ],
});

export function taxonomyConfigJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(TaxonomyConfigSchema, { io: "input" }) as Record<string, unknown>;
}

function activeLabels(values: unknown): Record<string, string> {
  if (!Array.isArray(values)) {
    throw new Error("Expected a taxonomy entry array.");
  }
  const labels: Record<string, string> = {};
  for (const item of values) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error("Expected a taxonomy entry object.");
    }
    const record = item as Record<string, unknown>;
    const status = record.status ?? "active";
    if (status !== "active") continue;
    const id = record.id;
    const definition = record.definition;
    if (typeof id !== "string" || !isNonblankUtf8(id)) {
      throw new Error("Active classification label ID must be nonblank text.");
    }
    if (Object.hasOwn(labels, id)) {
      throw new Error("Default classification labels have duplicate active IDs.");
    }
    if (typeof definition !== "string" || !isNonblankUtf8(definition)) {
      throw new Error("Active classification label definition must be nonblank text.");
    }
    labels[id] = definition;
  }
  if (Object.keys(labels).length === 0) {
    throw new Error("Default classification has no active labels.");
  }
  return labels;
}

export function buildDefaultClassificationTasks(
  taxonomy: Record<string, unknown>,
): Record<string, ClassificationTaskDefinition> {
  const hasSections = Object.hasOwn(taxonomy, "sections") && taxonomy.sections !== undefined;
  const hasVerticals = Object.hasOwn(taxonomy, "verticals") && taxonomy.verticals !== undefined;
  const hasTags = Object.hasOwn(taxonomy, "tags") && taxonomy.tags !== undefined;
  const hasLenses = Object.hasOwn(taxonomy, "lenses") && taxonomy.lenses !== undefined;
  if (hasSections === hasVerticals || hasTags === hasLenses) {
    throw new Error("Taxonomy must supply unambiguous vertical and lens vocabularies.");
  }
  const verticals = activeLabels(hasSections ? taxonomy.sections : taxonomy.verticals);
  const lenses = activeLabels(hasTags ? taxonomy.tags : taxonomy.lenses);
  return {
    vertical: { labels: { ...verticals }, multi_label: false },
    desk: { labels: { ...verticals }, multi_label: false },
    lenses: { labels: lenses, multi_label: true },
  };
}

export function loadDefaultClassificationTasks(
  root: string,
): Record<string, ClassificationTaskDefinition> {
  const raw: unknown = JSON.parse(readFileSync(join(root, TAXONOMY_PATH), "utf8"));
  const parsed = TaxonomyConfigSchema.parse(raw);
  return buildDefaultClassificationTasks({
    verticals: parsed.sections ?? parsed.verticals,
    lenses: parsed.tags ?? parsed.lenses,
  });
}
