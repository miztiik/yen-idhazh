/** How do the build stage and the later stages share what the build kept of the grown tree? */
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { VIEW_FACTS_FILE, ViewFactsSchema, type ViewFacts } from "./declare-view-facts";

/** A run that could not read its tree removes an earlier run's facts, so no later stage reads them. */
export async function writeViewFacts(directory: string, facts: ViewFacts | null): Promise<void> {
  const file = join(directory, VIEW_FACTS_FILE);
  if (facts === null) return rm(file, { force: true });
  await writeFile(`${file}.tmp`, JSON.stringify(ViewFactsSchema.parse(facts)));
  await rename(`${file}.tmp`, file);
}

export async function readHeldViewFacts(directory: string): Promise<ViewFacts | null> {
  try {
    return ViewFactsSchema.parse(JSON.parse(await readFile(join(directory, VIEW_FACTS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
