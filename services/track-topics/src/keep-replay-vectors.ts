/** Which vectors and facts do the frozen windows' stories keep in the state snapshot, so no later run remakes them? */
import { createHash, randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { z } from "zod";
import type { Story } from "./declare-topic-contracts";
import { KeptStoryFactsSchema, type KeptStoryFacts } from "./keep-story-facts";
import { sameRecipe } from "./name-vector-recipe";
import { documentText } from "./read-story-document";

export const REPLAY_FILE = "replay.tar";
const REPLAY_VERSION = "2026-12-29" as const;
const DESCRIPTION_ENTRY = "replay.json";

const ReplayDescriptionSchema = z.strictObject({
  version: z.enum(["2026-12-27", REPLAY_VERSION]),
  recipe: EncoderRecipeSchema,
  /** The SHA-256 of each embedded document text, in the order of the vector rows. */
  texts: z.array(z.string().length(64)),
  /** The kept facts of the frozen stories, whose names their replay joins by as a live run did. */
  facts: z.array(KeptStoryFactsSchema).default([]),
}).meta({
  version: REPLAY_VERSION,
  readCompatibility: "Reads 2026-12-27, which kept no facts; a later change ships a reader for this one.",
  changelog: [
    { version: REPLAY_VERSION, change: "Keep the frozen stories' facts beside their vectors." },
    { version: "2026-12-27", change: "Keep the frozen windows' story vectors in the state snapshot." },
  ],
});

/** The document text's vector under each prefix, as float32 rows. */
const SIDES = ["meaning", "topic"] as const;
type Held = Record<typeof SIDES[number], number[]>;
type Saved = { vectors: Map<string, Held>; facts: KeptStoryFacts[] };

export type ReplayEncoder = {
  encode: (texts: readonly string[]) => Promise<(number[] | null)[]>;
  remember: (texts: readonly string[], vectors: readonly (readonly number[])[]) => Promise<void>;
};

const textKey = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** No vectors when there is no file or it was made under another recipe; the facts hold under any recipe. */
async function readReplayFile(path: string, recipe: EncoderRecipe): Promise<Saved> {
  const file = Bun.file(path);
  if (!await file.exists()) return { vectors: new Map(), facts: [] };
  const entries = await new Bun.Archive(await file.bytes()).files();
  const description = ReplayDescriptionSchema.parse(JSON.parse(await entries.get(DESCRIPTION_ENTRY)!.text()));
  const { facts } = description;
  if (!sameRecipe(description.recipe, recipe)) return { vectors: new Map(), facts };
  const rows = await Promise.all(SIDES.map(async side => {
    const held = new Float32Array(await entries.get(`${side}.f32`)!.arrayBuffer());
    if (held.length !== description.texts.length * recipe.dimensions) throw new Error(`${REPLAY_FILE} holds short rows`);
    return held;
  }));
  return { facts, vectors: new Map(description.texts.map((key, at) => {
    const row = (side: number) => Array.from(rows[side]!.subarray(at * recipe.dimensions, (at + 1) * recipe.dimensions));
    return [key, { meaning: row(0), topic: row(1) }];
  })) };
}

async function writeReplayFile(
  path: string, recipe: EncoderRecipe, held: ReadonlyMap<string, Held>, facts: readonly KeptStoryFacts[],
): Promise<void> {
  const keys = [...held.keys()].sort();
  const rows = Object.fromEntries(SIDES.map(side => {
    const values = new Float32Array(keys.length * recipe.dimensions);
    keys.forEach((key, at) => values.set(held.get(key)![side], at * recipe.dimensions));
    return [`${side}.f32`, new Uint8Array(values.buffer)];
  }));
  const bytes = await new Bun.Archive({
    [DESCRIPTION_ENTRY]: JSON.stringify(
      ReplayDescriptionSchema.parse({ version: REPLAY_VERSION, recipe, texts: keys, facts })),
    ...rows,
  }).bytes();
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await Bun.write(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Reuses the vectors the loaded snapshot holds, encodes only the texts it lacks and hands every vector to the encoder's
 * cache, which the run's later stages read. Facts a story row holds now replace the kept ones, which outlive the row.
 * The file is written again only when what it must hold changed.
 */
export async function keepReplayVectors(input: {
  directory: string;
  stories: readonly Story[];
  recipe: EncoderRecipe;
  encoder: ReplayEncoder;
  facts?: readonly KeptStoryFacts[];
}): Promise<{ held: number; encoded: number; written: boolean; facts: KeptStoryFacts[] }> {
  const { recipe, encoder } = input;
  const path = join(input.directory, REPLAY_FILE);
  const saved = await readReplayFile(path, recipe);
  const texts = new Map(input.stories.map(story => {
    const text = documentText(story);
    return [textKey(text), text];
  }));
  const missing = [...texts].filter(([key]) => !saved.vectors.has(key));
  const prefixes = { meaning: recipe.event_prefix, topic: recipe.topic_prefix };
  const encoded: (number[] | null)[][] = [];
  for (const side of SIDES) encoded.push(await encoder.encode(missing.map(([, text]) => prefixes[side] + text)));
  // Rounded as the file holds them, so the night that encodes them scores exactly what later nights will.
  const round = (vector: readonly number[]) => Array.from(Float32Array.from(vector));
  const fresh = new Map(missing.flatMap(([key], at) => {
    const [meaning, topic] = [encoded[0]![at], encoded[1]![at]];
    return meaning && topic ? [[key, { meaning: round(meaning), topic: round(topic) }] as const] : [];
  }));
  const held = new Map([...texts.keys()].flatMap(key => {
    const vectors = saved.vectors.get(key) ?? fresh.get(key);
    return vectors === undefined ? [] : [[key, vectors] as const];
  }));
  await encoder.remember(
    [...held.keys()].flatMap(key => SIDES.map(side => prefixes[side] + texts.get(key)!)),
    [...held.values()].flatMap(vectors => SIDES.map(side => vectors[side])));
  const frozen = new Set(input.stories.map(story => story.story_id));
  const facts = [...new Map([...saved.facts, ...input.facts ?? []]
    .filter(one => frozen.has(one.story_key)).map(one => [one.story_key, one])).values()]
    .sort((a, b) => a.story_key.localeCompare(b.story_key));
  const written = fresh.size > 0 || held.size !== saved.vectors.size
    || JSON.stringify(facts) !== JSON.stringify(saved.facts);
  if (written) await writeReplayFile(path, recipe, held, facts);
  return { held: held.size, encoded: fresh.size, written, facts };
}
