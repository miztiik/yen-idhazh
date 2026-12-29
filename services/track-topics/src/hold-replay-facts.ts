/** How does the score stage learn the facts of the frozen windows' stories, which the build stage kept? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { KeptStoryFactsSchema, type KeptStoryFacts } from "./keep-story-facts";

/** Kept beside the run's topic map, which its later stages read. */
export const REPLAY_FACTS_FILE = "replay-facts.json";

const FactsSchema = z.array(KeptStoryFactsSchema);

export async function writeReplayFacts(directory: string, facts: readonly KeptStoryFacts[]): Promise<void> {
  const file = join(directory, REPLAY_FACTS_FILE);
  await writeFile(`${file}.tmp`, JSON.stringify(FactsSchema.parse(facts)));
  await rename(`${file}.tmp`, file);
}

/** None for a map no run built, such as a saved one scored again. */
export async function readReplayFacts(directory: string): Promise<KeptStoryFacts[]> {
  try {
    return FactsSchema.parse(JSON.parse(await readFile(join(directory, REPLAY_FACTS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
