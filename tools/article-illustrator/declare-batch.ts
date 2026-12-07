/** Which inputs and observations belong to one exactly paired comparison? */
import { createHash } from "node:crypto";
import { z } from "zod";

export const modelIds = ["A1", "A3"] as const;
export type ModelId = (typeof modelIds)[number];
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === day;
});
export const itemIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/);
export const promptIdSchema = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const line = z.string().refine(text => text.trim().length > 0);

export const digestSchema = z.object({
  date: dateSchema,
  version: dateSchema,
  items: z.array(z.object({
    item_id: itemIdSchema,
    title: line,
    source_name: line,
    published_at: z.string().datetime().nullish(),
    summary: line,
  })),
}).superRefine(({ items }, ctx) => {
  if (new Set(items.map(item => item.item_id)).size !== items.length) {
    ctx.addIssue({ code: "custom", path: ["items"], message: "Repeated digest item identity" });
  }
});
export type Digest = z.infer<typeof digestSchema>;

export const briefsSchema = z.array(z.discriminatedUnion("kind", [
  z.object({ item_id: itemIdSchema, kind: z.literal("hold") }).strict(),
  z.object({
    item_id: itemIdSchema,
    kind: z.literal("policy-satire"),
    prompt: promptIdSchema,
    scene: line,
    support: line,
  }).strict(),
]));
export type SceneBrief = z.infer<typeof briefsSchema>[number];

export class IllustratorError extends Error {}

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const runIdSchema = z.union([z.string().uuid(), z.string().regex(/^\d+-a[1-9]\d*$/)]);
const natural = z.number().int().nonnegative().safe();
const promptSchema = z.object({
  text: line, sha256: sha256Schema, profile: promptIdSchema, templateSha256: sha256Schema,
}).strict();
export type PreparedPrompt = Readonly<z.infer<typeof promptSchema>>;
const task = z.object({
  ordinal: natural.positive(),
  itemId: itemIdSchema,
  title: line,
  outlet: line,
  publishedAt: z.string().datetime().nullable(),
  excerpt: line,
  sourceWords: natural.positive(),
  excerptWords: natural.positive(),
  seed: natural.max(0x7fffffff),
}).strict();
const scene = task.extend({ prompt: promptSchema, support: line.nullable() });
const storySchema = z.discriminatedUnion("treatment", [
  scene.extend({ treatment: z.literal("illustration") }),
  scene.extend({ treatment: z.literal("policy-satire") }),
  task.extend({ treatment: z.literal("held"), prompt: z.null(), support: z.null() }),
]).readonly();
export type StoryTask = z.infer<typeof storySchema>;
export const frozenBatchSchema = z.object({
  runId: runIdSchema,
  startedAt: z.string().datetime(),
  requested: natural.positive(),
  digest: z.object({ day: dateSchema, version: dateSchema, sha256: sha256Schema }).strict().nullable(),
  sourceNote: line,
  tasks: z.array(storySchema).readonly(),
}).strict().readonly();
export type FrozenBatch = z.infer<typeof frozenBatchSchema>;

export const issueSchema = z.enum([
  "assets-unavailable", "host-capacity", "worker-unavailable", "worker-failed",
  "deadline", "invalid-image", "editorial-hold", "interrupted",
]);
export type IssueCode = z.infer<typeof issueSchema>;

export type SamplingWindow = Readonly<{ first: number; last: number }>;
export type RenderedImage = Readonly<{ png: Buffer; width: number; height: number; sha256: string }>;
export type SlotReceipt = Readonly<{
  runId: string;
  itemId: string;
  model: ModelId;
  promptHash: string | null;
  started: number | null;
  ended: number | null;
  sampling: SamplingWindow | null;
}> & (
  | { readonly state: "generated"; readonly image: RenderedImage }
  | { readonly state: "failed" | "not-run"; readonly reason: IssueCode }
);
