/** Which committed extraction definitions and output controls may the caller send? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { isNonblankUtf8 } from "../codepoints";

export const CALLER_SETTINGS_VERSION = "2026-12-17" as const;
export const PREVIOUS_CALLER_SETTINGS_VERSION = "2026-11-10" as const;
export const CALLER_SETTINGS_PATH = "config/text-analysis/caller.json" as const;
export const EVENT_FIELDS = ["action", "actors", "objects", "times", "places"] as const;
export const OUTPUT_CONTROLS = ["include_confidence", "include_spans"] as const;

export function isUtcDateStamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const UtcDateStampSchema = z.string().refine(
  isUtcDateStamp,
  "Settings versions must be YYYY-MM-DD UTC dates",
);

export const NonblankUtf8Schema = z.string().refine(
  isNonblankUtf8,
  "Text must be nonblank valid UTF-8",
);

export const ConfidenceSchema = z.number().finite().min(0).max(1);

export const SettingsChangeSchema = z.strictObject({
  version: UtcDateStampSchema,
  change: z.string().min(1),
});

export const CallerEntityDefinitionSchema = z.strictObject({
  description: NonblankUtf8Schema,
  dtype: z.enum(["str", "list"]).optional(),
  threshold: ConfidenceSchema.optional(),
});

export const CallerEventFieldSchema = z.strictObject({
  name: z.enum(EVENT_FIELDS),
  dtype: z.enum(["str", "list"]),
  cardinality: z.enum(["required_one", "zero_or_more"]),
  exclusive: z.literal(false),
  description: NonblankUtf8Schema.optional(),
  threshold: ConfidenceSchema.optional(),
});

export const CallerEventsStructureSchema = z.strictObject({
  mode: z.literal("natural"),
  anchor: z.literal("action"),
  occurrence_policy: z.enum(["all", "first", "error_on_ambiguous", "latent_all"]).optional(),
  fields: z.array(CallerEventFieldSchema),
});

export const CallerSchemaSchema = z.strictObject({
  entities: z.record(NonblankUtf8Schema, CallerEntityDefinitionSchema),
  structures: z.strictObject({
    events: CallerEventsStructureSchema,
  }).optional(),
});

export const CallerSettingsSchema = z.strictObject({
  version: z.enum([PREVIOUS_CALLER_SETTINGS_VERSION, CALLER_SETTINGS_VERSION]),
  changelog: z.array(SettingsChangeSchema).min(1).max(5),
  schema: CallerSchemaSchema,
  include_confidence: z.boolean().default(false),
  include_spans: z.boolean().default(false),
}).superRefine((value, ctx) => {
  const versions = value.changelog.map(entry => entry.version);
  const uniqueDescending = [...new Set(versions)].sort().reverse();
  if (
    versions[0] !== value.version
    || versions.length !== uniqueDescending.length
    || versions.some((version, index) => version !== uniqueDescending[index])
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Caller settings require a supported dated shape and ordered changelog.",
      path: ["changelog"],
    });
  }
  if (Object.keys(value.schema.entities).length === 0) {
    ctx.addIssue({
      code: "custom",
      message: "The caller requires at least one described entity.",
      path: ["schema", "entities"],
    });
  }
  const events = value.schema.structures?.events;
  if (events !== undefined) {
    const names = events.fields.map(field => field.name);
    if (
      names.length !== EVENT_FIELDS.length
      || EVENT_FIELDS.some((expected, index) => names[index] !== expected)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Events require the ordered action-anchored native template.",
        path: ["schema", "structures", "events", "fields"],
      });
    }
    events.fields.forEach((field, index) => {
      const expectedDtype = index === 0 ? "str" : "list";
      const expectedCardinality = index === 0 ? "required_one" : "zero_or_more";
      if (field.dtype !== expectedDtype || field.cardinality !== expectedCardinality) {
        ctx.addIssue({
          code: "custom",
          message: "Event roles require their nonexclusive native cardinality.",
          path: ["schema", "structures", "events", "fields", index],
        });
      }
    });
  }
}).meta({
  version: CALLER_SETTINGS_VERSION,
  readCompatibility: "2026-11-10 caller configurations remain valid unchanged.",
  changelog: [
    {
      version: CALLER_SETTINGS_VERSION,
      change: "Migrate caller configuration validation to TypeScript Zod contracts.",
    },
    {
      version: PREVIOUS_CALLER_SETTINGS_VERSION,
      change: "Configure native reporting evidence.",
    },
  ],
});

export type CallerSettings = z.infer<typeof CallerSettingsSchema>;

export function callerSettingsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CallerSettingsSchema, { io: "input" }) as Record<string, unknown>;
}

export function loadCallerSettings(root: string, labels: readonly string[]): CallerSettings {
  const raw: unknown = JSON.parse(readFileSync(join(root, CALLER_SETTINGS_PATH), "utf8"));
  const settings = CallerSettingsSchema.parse(raw);
  const configured = Object.keys(settings.schema.entities);
  if (
    configured.length !== labels.length
    || configured.some((label, index) => label !== labels[index])
  ) {
    throw new Error("Caller entity descriptions differ from the presentation offering.");
  }
  return settings;
}
