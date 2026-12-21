/** Which single reviewed headline and seed sequence does every worker receive? */
import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { dateSchema, frozenBatchSchema, IllustratorError, itemIdSchema, promptIdSchema, sha256, sha256Schema } from "./declare-batch";
import type { FrozenBatch } from "./declare-batch";
import type { Settings } from "./load-settings";

const catalogVersion = "2026-12-07";
const safeLine = z.string().trim().min(1).refine(value => !/[{}<>]|\p{Cc}|\p{Cf}/u.test(value));
const headlineCatalog = z.object({
  version: z.literal(catalogVersion),
  changelog: z.array(z.object({ version: dateSchema, change: safeLine }).strict()).min(1).max(5),
  source: z.object({
    day: dateSchema, version: dateSchema, revision: z.string().regex(/^[0-9a-f]{40}$/), sha256: sha256Schema,
  }).strict(),
  template: z.string().refine(value =>
    value.split("{{scene}}").length === 2 && safeLine.safeParse(value.replace("{{scene}}", "")).success),
  entries: z.array(z.object({
    id: promptIdSchema, item_id: itemIdSchema, headline: safeLine, scene: safeLine,
    treatment: z.enum(["illustration", "policy-satire"]),
  }).strict()).min(1),
}).strict().refine(value => (
  value.changelog[0]?.version === value.version &&
  new Set(value.entries.map(entry => entry.id)).size === value.entries.length &&
  new Set(value.entries.map(entry => entry.item_id)).size === value.entries.length
), "Repeated prompt or story identity, or missing current changelog");

export function prepareHeadlineTrial(
  raw: unknown, settings: Settings, images = settings.headline_trial.default_images,
): FrozenBatch {
  if (!Number.isSafeInteger(images) || images < 1 || images > settings.headline_trial.max_images) {
    throw new IllustratorError(`Images per model must be a whole number from 1 to ${settings.headline_trial.max_images}.`);
  }
  const parsed = headlineCatalog.safeParse(raw);
  if (!parsed.success) throw new IllustratorError("Headline prompt catalog is invalid.");
  const { entries, template, source } = parsed.data;
  const prompts = entries.map(entry => {
    const text = template.replace("{{scene}}", () => entry.scene).trim();
    if (Buffer.byteLength(text) > settings.batch.max_prompt_bytes ||
        text.split(/\s+/u).length > settings.batch.max_prompt_words) {
      throw new IllustratorError(`Headline prompt ${entry.id} exceeds the shared prompt budget.`);
    }
    return { entry, prompt: Object.freeze({ text, profile: entry.id, sha256: sha256(text), templateSha256: sha256(template) }) };
  });
  const selected = prompts[randomInt(prompts.length)];
  if (!selected) throw new IllustratorError("No headline prompts are available.");
  const { entry, prompt } = selected;
  const seeds = new Set<number>();
  while (seeds.size < images) seeds.add(randomInt(0x80000000));
  return frozenBatchSchema.parse({
    runId: randomUUID(), startedAt: new Date().toISOString(), requested: images, digest: source,
    sourceNote: `Random headline prompt ${entry.id.toUpperCase()}; no article summary was sent.`,
    tasks: [...seeds].map((seed, index) => ({
      ordinal: index + 1, itemId: entry.item_id, title: entry.headline, outlet: null, publishedAt: null,
      excerpt: null, sourceWords: null, excerptWords: null, seed, support: null, treatment: entry.treatment, prompt,
    })),
  });
}
