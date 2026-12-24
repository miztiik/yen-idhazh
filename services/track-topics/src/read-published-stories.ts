/** Which stories did the published days of one window carry? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import type { Story } from "./declare-topic-contracts";

const DAY_MS = 86_400_000;

export function windowDates(to: string, days: number): string[] {
  const end = Date.parse(`${to}T00:00:00Z`);
  return Array.from({ length: days }, (_, offset) =>
    new Date(end - (days - 1 - offset) * DAY_MS).toISOString().slice(0, 10));
}

export async function readPublishedStories(root: string, publishedRoot: string, dates: readonly string[]): Promise<Story[]> {
  const stories = new Map<string, Story>();
  for (const date of dates) {
    let raw: string;
    try {
      raw = await readFile(join(root, publishedRoot, ...date.split("-"), "digest.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const item of DigestDaySchema.parse(JSON.parse(raw)).items) {
      // A later placement of the same item replaces the earlier one.
      stories.set(item.item_id, {
        story_id: item.item_id,
        date,
        published_at: item.published_at === null ? null : new Date(item.published_at).toISOString(),
        source_id: item.source_id,
        source_name: item.source_name,
        title: item.title,
        summary: item.summary,
        url: item.source_url,
        same_story_as: item.same_story_as,
        ran_earlier: item.also_ran_earlier.map(entry => entry.item_id),
      });
    }
  }
  return [...stories.values()];
}
