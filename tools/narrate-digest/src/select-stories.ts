/** Which story stands for each section of one published day: the one of median length? */
import { join } from "node:path";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import type { DigestItem } from "@idhazh/common-contracts/schemas/digest-day";
import { z } from "zod";
import type { Section } from "./declare-narration-config";

export type Story = {
  section_id: string; section_name: string; item_id: string;
  title: string; summary: string; source_name: string; source_url: string;
};

export async function readDigestDay(input: {
  root: string; digestRoot: string; requested?: string; lookbackDays: number;
}) {
  const today = Date.now();
  const days = input.requested
    ? [z.iso.date().parse(input.requested)]
    : Array.from({ length: input.lookbackDays }, (_, back) => new Date(today - back * 86_400_000).toISOString().slice(0, 10));
  for (const day of days) {
    const file = Bun.file(join(input.root, input.digestRoot, ...day.split("-"), "digest.json"));
    if (await file.exists()) return { day, items: DigestDaySchema.parse(await file.json()).items };
  }
  throw new Error(`No published digest for ${days.join(", ")}`);
}

const length = (item: DigestItem) => item.title.length + item.summary.length;

/** One story per active section: the middle one by what would be read aloud, the shorter of two middles. */
export function selectMedianStories(items: DigestItem[], sections: Section[]) {
  const stories: Story[] = [];
  const emptySections: string[] = [];
  for (const section of sections.filter(entry => entry.status === "active")) {
    const candidates = items.filter(item => item.section_id === section.id)
      .sort((a, b) => length(a) - length(b) || a.item_id.localeCompare(b.item_id));
    const item = candidates[Math.floor((candidates.length - 1) / 2)];
    if (!item) {
      emptySections.push(section.display_name);
      continue;
    }
    stories.push({
      section_id: section.id, section_name: section.display_name, item_id: item.item_id,
      title: item.title, summary: item.summary, source_name: item.source_name, source_url: item.source_url,
    });
  }
  return { stories, emptySections };
}
