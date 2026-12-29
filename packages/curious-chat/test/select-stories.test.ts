import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { canLookFurther } from "../src/parse-time-window";
import { planStories, selectStories, type ChatTurn, type StorySources } from "../src/select-stories";

const { browser } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
// The window and headline knobs are fixed here, so changing them in config never changes what these tests ask.
const settings: typeof browser = { ...browser, window_days: 7, max_window_days: 92, headline_words: "fill" };
const TODAY = "2026-12-26"; // a Saturday
const plan = (question: string, earlier: ChatTurn | null = null) => planStories(question, { earlier, today: TODAY, settings });
const select = (question: string, sources: Partial<StorySources>, earlier: ChatTurn | null = null, chosen = settings) =>
  selectStories(plan(question, earlier), { meaning: [], entries: [], days: [], ...sources }, { limit: 3, settings: chosen });
const ids = (selection: ReturnType<typeof select>) => selection.stories.map(story => story.item_id);
const hit = (item_id: string, date = TODAY) => ({ entry: { date, item_id }, score: 0.5 });
const entry = (item_id: string, title: string, date = TODAY) => ({ date, item_id, title });

test("an overview takes the window's leads, newest day first, then the highest rank_score", () => {
  const days = [
    { date: "2026-12-10", items: [{ item_id: "old", rank_score: 9 }], leads: [{ item_id: "old" }] },
    {
      date: "2026-12-25",
      items: [{ item_id: "other", rank_score: 8 }, { item_id: "lead-25", rank_score: 1 }],
      leads: [{ item_id: "lead-25" }],
    },
    {
      date: TODAY,
      items: [
        { item_id: "low", rank_score: 1 }, { item_id: "high", rank_score: 2 },
        { item_id: "retold", rank_score: 7, same_story_as: "high" },
      ],
      leads: [{ item_id: "low" }, { item_id: "high" }],
    },
  ];
  expect(ids(select("What happened this week?", { days }))).toEqual(["high", "low", "lead-25"]);
  // Fewer leads than slots: the window's other stories fill them, never another telling of one.
  expect(ids(select("What happened yesterday?", { days }))).toEqual(["lead-25", "other"]);
});

test("headline words fill slots meaning leaves empty, or fuse with it when configured", () => {
  const entries = [
    entry("chip-rules", "Chip export rules tighten"),
    entry("nvidia", "Nvidia unveils a new chip"),
    entry("rupee", "Rupee slips against the dollar"),
    entry("old-nvidia", "Nvidia chip sales rise", "2026-12-01"),
  ];
  const meaning = [[hit("rupee"), hit("chip-rules"), hit("old-nvidia", "2026-12-01")]];
  expect(ids(select("Nvidia chips", { entries, meaning }))).toEqual(["rupee", "chip-rules", "nvidia"]);
  // Fused, a story both rankings hold beats a story only one holds.
  expect(ids(select("Nvidia chips", { entries, meaning }, null, { ...settings, headline_words: "fuse" })))
    .toEqual(["chip-rules", "nvidia", "rupee"]);
  // Date words leave the search and set which days are read.
  expect(plan("Nvidia chips since 1 December").queries).toEqual(["Nvidia chips"]);
  expect(ids(select("Nvidia chips since 1 December", { entries, meaning }))).toEqual(["rupee", "chip-rules", "old-nvidia"]);
});

test("a follow-up searches with the previous question too and keeps the cited stories", () => {
  const earlier = { question: "What did Nvidia announce?", cited: [{ date: TODAY, item_id: "cited" }] };
  const followUp = plan("What about its exports?", earlier);
  expect(followUp.kind).toBe("follow_up");
  expect(followUp.queries).toEqual(["What about its exports?", "What did Nvidia announce? What about its exports?"]);
  const entries = [entry("cited", "Chip giant reports results"), entry("exports", "Nvidia exports to resume")];
  const meaning = [[], [hit("unrelated")]];
  expect(ids(select("What about its exports?", { entries, meaning }, earlier))).toEqual(["cited", "unrelated", "exports"]);
  // A follow-up that names no date keeps the previous question's dates.
  expect(plan("What about India?", { question: "What happened last week?", cited: [] }).window)
    .toEqual({ from: "2026-12-14", to: "2026-12-20" });
  // "Why?" has no words of its own to rank, so only the two questions together are searched.
  expect(plan("Why?", earlier).queries).toEqual(["What did Nvidia announce? Why?"]);
  // A question suggested under the answer follows it, though no word points back.
  const tapped = planStories("Will exports resume?", { earlier, today: TODAY, settings, followUp: true });
  expect([plan("Will exports resume?", earlier).kind, tapped.kind, tapped.cited])
    .toEqual(["question", "follow_up", earlier.cited]);
});

test("cited stories take at most half the places while new matches exist", () => {
  const cited = ["a", "b", "c", "d"].map(item_id => ({ date: TODAY, item_id }));
  const earlier = { question: "What did Nvidia announce?", cited };
  expect(ids(select("What about India?", { meaning: [[hit("india"), hit("c")]] }, earlier)))
    .toEqual(["a", "b", "india"]);
  // With nothing new to read, cited stories fill the rest.
  expect(ids(select("What about India?", { meaning: [[hit("c")]] }, earlier))).toEqual(["a", "b", "c"]);
});

test("a count reads every headline holding every topic word, and code writes the sentence", () => {
  const entries = [
    entry("one", "US tariffs on China rise"),
    entry("two", "Tariff talks with China stall", "2026-12-25"),
    entry("three", "China opens a tariff case", "2026-12-24"),
    entry("four", "China buys soybeans"),
    entry("five", "Tariffs on China doubled", "2026-12-01"),
  ];
  const counted = select("How many stories mention China tariffs this week?", { entries });
  expect(counted.count?.sentence)
    .toBe("3 headlines from 21 December 2026 to 26 December 2026 (UTC) mention both China and tariffs.");
  expect(ids(counted)).toEqual(["one", "two", "three"]);
  expect(select("How many stories about tariffs on Canada today?", { entries }).count?.sentence)
    .toBe("No headline on 26 December 2026 (UTC) mentions both tariffs and Canada.");
  // "it" points back, so the previous question names what is counted, over the same dates.
  const earlier = { question: "What did China buy this week?", cited: [] };
  expect(select("How many stories mention it?", { entries }, earlier).count?.count).toBe(1);
});

test("date words set the window, inside the configured reach", () => {
  const window = (question: string) => plan(question).window;
  expect(window("Rupee news")).toEqual({ from: "2026-12-20", to: TODAY });
  expect(window("Yesterday's rupee news")).toEqual({ from: "2026-12-25", to: "2026-12-25" });
  expect(window("The rupee this month")).toEqual({ from: "2026-12-01", to: TODAY });
  expect(window("The rupee last month")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  // "In" says when it happened, so later reports are read too; a count keeps the named days.
  expect(window("The rupee in October and November")).toEqual({ from: "2026-10-01", to: TODAY });
  expect(window("How many stories mention the rupee in October")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  expect(window("The rupee on 2026-12-24")).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  expect(window("The rupee since 3 September")).toEqual({ from: "2026-09-26", to: TODAY });
  expect(window("The rupee in May")).toBeNull();
  // "may" the verb names no month.
  expect(window("May the Fed cut rates?")).toEqual({ from: "2026-12-20", to: TODAY });
});

test("looking further back helps only a question with no dates and a window short of the reach", () => {
  const further = (question: string, chosen = settings) =>
    canLookFurther(question, planStories(question, { earlier: null, today: TODAY, settings: chosen }).window, chosen);
  expect(further("Rupee news")).toBe(true);
  expect(further("The rupee last month")).toBe(false);
  expect(further("Rupee news", { ...settings, window_days: 92 })).toBe(false);
});
