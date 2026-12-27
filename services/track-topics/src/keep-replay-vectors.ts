/** Which vectors do the frozen windows' stories keep in the state snapshot, so no later run encodes them again? */
import { createHash, randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { z } from "zod";
import type { Story } from "./declare-topic-contracts";
import { sameRecipe } from "./name-vector-recipe";
import { documentText } from "./read-story-document";

export const REPLAY_FILE = "replay.tar";
const REPLAY_VERSION = "2026-12-27" as const;
const DESCRIPTION_ENTRY = "replay.json";

const ReplayDescriptionSchema = z.strictObject({
  version: z.literal(REPLAY_VERSION),
  recipe: EncoderRecipeSchema,
  /** The SHA-256 of each embedded document text, in the order of the vector rows. */
  texts: z.array(z.string().length(64)),
}).meta({
  version: REPLAY_VERSION,
  readCompatibility: "current_only; a later change of this file ships a reader for this one in the same commit",
  changelog: [{ version: REPLAY_VERSION, change: "Keep the frozen windows' story vectors in the state snapshot." }],
});

/** The document text's vector under each prefix, as float32 rows. */
const SIDES = ["meaning", "topic"] as const;
type Held = Record<typeof SIDES[number], number[]>;

export type ReplayEncoder = {
  encode: (texts: readonly string[]) => Promise<(number[] | null)[]>;
  remember: (texts: readonly string[], vectors: readonly (readonly number[])[]) => Promise<void>;
};

const textKey = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Empty when there is no file, or it was made under another recipe. */
async function readReplayFile(path: string, recipe: EncoderRecipe): Promise<Map<string, Held>> {
  const file = Bun.file(path);
  if (!await file.exists()) return new Map();
  const entries = await new Bun.Archive(await file.bytes()).files();
  const description = ReplayDescriptionSchema.parse(JSON.parse(await entries.get(DESCRIPTION_ENTRY)!.text()));
  if (!sameRecipe(description.recipe, recipe)) return new Map();
  const rows = await Promise.all(SIDES.map(async side => {
    const held = new Float32Array(await entries.get(`${side}.f32`)!.arrayBuffer());
    if (held.length !== description.texts.length * recipe.dimensions) throw new Error(`${REPLAY_FILE} holds short rows`);
    return held;
  }));
  return new Map(description.texts.map((key, at) => {
    const row = (side: number) => Array.from(rows[side]!.subarray(at * recipe.dimensions, (at + 1) * recipe.dimensions));
    return [key, { meaning: row(0), topic: row(1) }];
  }));
}

async function writeReplayFile(path: string, recipe: EncoderRecipe, held: ReadonlyMap<string, Held>): Promise<void> {
  const keys = [...held.keys()].sort();
  const rows = Object.fromEntries(SIDES.map(side => {
    const values = new Float32Array(keys.length * recipe.dimensions);
    keys.forEach((key, at) => values.set(held.get(key)![side], at * recipe.dimensions));
    return [`${side}.f32`, new Uint8Array(values.buffer)];
  }));
  const bytes = await new Bun.Archive({
    [DESCRIPTION_ENTRY]: JSON.stringify(ReplayDescriptionSchema.parse({ version: REPLAY_VERSION, recipe, texts: keys })),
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
 * cache, which the run's later stages read. The file is written again only when what it must hold changed.
 */
export async function keepReplayVectors(input: {
  directory: string;
  stories: readonly Story[];
  recipe: EncoderRecipe;
  encoder: ReplayEncoder;
}): Promise<{ held: number; encoded: number; written: boolean }> {
  const { recipe, encoder } = input;
  const path = join(input.directory, REPLAY_FILE);
  const saved = await readReplayFile(path, recipe);
  const texts = new Map(input.stories.map(story => {
    const text = documentText(story);
    return [textKey(text), text];
  }));
  const missing = [...texts].filter(([key]) => !saved.has(key));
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
    const vectors = saved.get(key) ?? fresh.get(key);
    return vectors === undefined ? [] : [[key, vectors] as const];
  }));
  await encoder.remember(
    [...held.keys()].flatMap(key => SIDES.map(side => prefixes[side] + texts.get(key)!)),
    [...held.values()].flatMap(vectors => SIDES.map(side => vectors[side])));
  const written = fresh.size > 0 || held.size !== saved.size;
  if (written) await writeReplayFile(path, recipe, held);
  return { held: held.size, encoded: fresh.size, written };
}
