import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { gatherStories, type DigestReader, type PublishedDay } from "../src/gather-stories";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const TODAY = "2026-12-26";

const story = (item_id: string, title: string) => ({
  item_id, title, summary: `${title} summary.`, source_name: "Source", source_id: "source", published_at: null,
});
const days: Record<string, PublishedDay> = {
  [TODAY]: { date: TODAY, items: [story("chip", "Chip export rules tighten"), story("wheat", "Drought wheat trial")],
    leads: [{ item_id: "wheat" }] },
  "2026-12-25": { date: "2026-12-25", items: [story("bridge", "Bridge loses a lane")], leads: [{ item_id: "bridge" }] },
};
const read: string[] = [];
const reader: DigestReader = {
  async readWindow() {
    return {
      entries: Object.values(days).flatMap(day => day.items.map(item => ({ ...item, date: day.date }))),
      // The meaning ranking also names a story its day no longer holds.
      rankByMeaning: async () => [{ entry: { date: TODAY, item_id: "chip" }, score: 0.6 },
        { entry: { date: TODAY, item_id: "gone" }, score: 0.5 }],
      vectorOf: ({ item_id }) => (item_id === "chip" ? [1, 0] : null),
    };
  },
  async readDay(date) {
    read.push(date);
    return days[date] ?? null;
  },
};
const gather = (question: string, limit: number) =>
  gatherStories(question, { earlier: null, today: TODAY, limit, settings }, reader);

test("a question reads the chosen stories from their day, with their vectors", async () => {
  const { stories } = await gather("What changed for chip exports?", 2);
  expect(stories.map(({ item_id, summary, vector }) => ({ item_id, summary, vector }))).toEqual([
    { item_id: "chip", summary: "Chip export rules tighten summary.", vector: [1, 0] },
  ]);
});

test("an overview reads days newest first, and no more than its leads need", async () => {
  read.length = 0;
  const { plan, stories } = await gather("Summarise the front page", 1);
  expect(plan.kind).toBe("overview");
  expect(stories.map(one => one.item_id)).toEqual(["wheat"]);
  expect(read.every(date => date === TODAY)).toBe(true);
});
