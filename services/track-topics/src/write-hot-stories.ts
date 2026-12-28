/** What hot list does a placement run write, and what did the last published one hold? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import {
  HOT_STORIES_PATH, HOT_STORIES_VERSION, HotStoriesSchema, type HotPillGate, type HotStories,
} from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { Ranking } from "./rank-hot-topics";

/** Where the list is committed: beside the published days, under the folder the site is built from. */
export const publishedHotStoriesPath = (settings: Pick<TrackTopicsSettings, "published_root">) =>
  posix.join(posix.dirname(settings.published_root), HOT_STORIES_PATH);

/** The committed list, or null when there is none this run can read. */
export async function readHotStories(root: string, path: string): Promise<HotStories | null> {
  try {
    return HotStoriesSchema.parse(JSON.parse(await readFile(join(root, path), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      writeLogLine(`::warning title=Hot topics::The published hot list was not read (${
        error instanceof Error ? error.name : "unknown"})`);
    }
    return null;
  }
}

export function composeHotStories(input: {
  ranking: Pick<Ranking, "entries" | "stories">;
  gate: HotPillGate;
  countedAt: Date;
  staleAfterHours: number;
}): HotStories {
  return HotStoriesSchema.parse({
    version: HOT_STORIES_VERSION, counted_at: input.countedAt.toISOString(),
    stale_after_hours: input.staleAfterHours, gate: input.gate,
    entries: input.ranking.entries, stories: input.ranking.stories,
  });
}

/** Writes the list at `path` under `root`, whole or not at all. */
export async function writeHotStories(root: string, path: string, list: HotStories): Promise<void> {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(`${target}.tmp`, `${JSON.stringify(list)}\n`);
  await rename(`${target}.tmp`, target);
}
