import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { gatherStories, type DigestReader, type PublishedDay } from "../src/gather-stories";
import { planStories } from "../src/select-stories";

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
  "2026-12-02": { date: "2026-12-02", items: [story("draft", "Chip export rules drafted")], leads: [] },
};
const read: string[] = [];
const reader: DigestReader = {
  async readWindow() {
    return {
      entries: Object.values(days).flatMap(day => day.items.map(item => ({ ...item, date: day.date }))),
      // The meaning ranking also names a story its day no longer holds.
      rankByMeaning: async () => [{ entry: { date: TODAY, item_id: "chip" }, score: 0.6 },
        { entry: { date: TODAY, item_id: "gone" }, score: 0.5 }],
    };
  },
  async readDay(date) {
    read.push(date);
    return days[date] ?? null;
  },
};
const gather = (question: string, limit: number) => gatherStories(
  planStories(question, { earlier: null, today: TODAY, settings }), { limit, today: TODAY, settings }, reader);

test("day files are read at once, not one after another", async () => {
  let open = 0;
  let most = 0;
  const slow: DigestReader = {
    ...reader,
    async readDay(date) {
      open += 1;
      most = Math.max(most, open);
      await Promise.resolve();
      open -= 1;
      return days[date] ?? null;
    },
  };
  const plan = planStories("What changed for chip exports?", { earlier: null, today: TODAY, settings });
  const { stories, timings } = await gatherStories(plan, { limit: 2, older: 2, today: TODAY, settings }, slow);
  expect([most, stories.length, timings.days_read]).toEqual([2, 2, 2]);
});

test("a question reads the chosen stories from their day, each day once", async () => {
  read.length = 0;
  const { stories } = await gather("What changed for chip exports?", 2);
  expect(stories.map(({ item_id, summary }) => ({ item_id, summary }))).toEqual([
    { item_id: "chip", summary: "Chip export rules tighten summary." },
  ]);
  expect(read).toEqual([TODAY]);
});

test("older stories give background from before the window, back to background_days", async () => {
  const plan = planStories("What changed for chip exports?", { earlier: null, today: TODAY, settings });
  const { stories, background, timings } = await gatherStories(
    plan, { limit: 2, older: 2, today: TODAY, settings }, reader);
  expect([background, stories.map(one => one.item_id), timings.days_read])
    .toEqual([{ from: "2026-11-26", to: "2026-12-12" }, ["chip", "draft"], 2]);
});

test("an overview reads days newest first, and no more than its leads need", async () => {
  read.length = 0;
  const { stories } = await gather("Summarise the front page", 1);
  expect(stories.map(one => one.item_id)).toEqual(["wheat"]);
  expect(read).toEqual([TODAY]);
});

test("before today is published, a question about today reads the newest published day", async () => {
  const today = "2026-12-27";
  const asked = await gatherStories(
    planStories("what happened today", { earlier: null, today, settings }), { limit: 1, today, settings }, reader);
  expect([asked.newest_day, asked.window]).toEqual([TODAY, { from: TODAY, to: TODAY }]);
  expect(asked.stories.map(one => one.item_id)).toEqual(["wheat"]);
  // A named day with nothing published stays as it was asked.
  const dated = await gatherStories(
    planStories("what happened on 1 December", { earlier: null, today, settings }), { limit: 1, today, settings }, reader);
  expect([dated.newest_day, dated.stories]).toEqual([null, []]);
});
