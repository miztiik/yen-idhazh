import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOT_STORIES_VERSION, HotStoriesSchema, ThinkleRunsRowReadContracts } from "@idhazh/common-contracts";
import { ThinkleSettingsSchema } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { DayStorySchema } from "../src/declare-thinkle-contracts";
import { rankThinkleCandidates } from "../src/rank-thinkle-candidates";
import { readDayStories, readHotList, readRecentPicks } from "../src/read-thinkle-inputs";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DAY = "2026-12-31";
const committed = JSON.parse(await readFile(join(ROOT, "config", "thinkle", "settings.json"), "utf8"));
// Fixed ranking rules, so retuning the committed settings changes nothing here.
const settings = ThinkleSettingsSchema.parse({
  ...committed,
  items_for_model: 30, also_headlines: 2, repeat_overlap: 0.5, summary_chars_read: 500,
  diversity: { shared_words: 2, min_word_letters: 4 },
  exclusions: {
    bands: ["low"], min_summary_chars: 150,
    words: [
      { name: "harm", fields: ["title", "summary"], words: ["kill*"] },
      { name: "accusation", fields: ["title"], words: ["police"] },
    ],
  },
  factors: [
    { name: "coverage", kind: "coverage", weight: 1, full_at: 3 },
    { name: "institution", kind: "words", weight: 1, fields: ["title", "summary"], words: ["tax*"], full_at: 1 },
    { name: "tone", kind: "choice", weight: 1, field: "sentiment", values: { positive: 1 }, otherwise: 0 },
    { name: "concrete", kind: "pattern", weight: 1, fields: ["title"], pattern: "[0-9]" },
  ].map(factor => ({ label: factor.name, ...factor })),
});

const FILLER = " The council says more details will follow after a meeting next month, and residents can send "
  + "written comments to the office until then.";

const story = (item_id: string, title: string, extra: object = {}) =>
  DayStorySchema.parse({ item_id, title, summary: `${title}.${FILLER}`, band: "high", ...extra });

const items = [
  story("news-01", "Ferry tax rise of 4 pence", { also_covered_by: 3, sentiment: "positive" }),
  story("news-02", "Ferry tax rise confirmed", { same_story_as: "news-01" }),
  story("news-03", "Park benches repainted", { band: "low" }),
  story("news-04", "Storm kills five on the coast"),
  story("news-05", "Police search the town hall"),
  story("news-06", "Short note", { summary: "Too short." }),
  story("news-07", "Harbour bridge opening moved to spring"),
  story("news-08", "Library hours change for winter", { sentiment: "positive" }),
  story("news-09", "Readers ask about new opening times"),
  story("news-10", "Ferry rise talks go on"),
];

const hot = HotStoriesSchema.parse({
  version: HOT_STORIES_VERSION, counted_at: `${DAY}T12:00:00Z`, stale_after_hours: 12,
  gate: { open: false, clean_days: 0, judged_stories: 0, judged_precision: null },
  entries: [{
    entry_id: "event-library", kind: "event", name: "Library hours change", window_hours: 24,
    reports: 2, outlets: 2, reports_before: 0, outlets_before: 0,
  }],
  stories: ["news-08", "news-09"].map(item_id => ({ item_id, date: DAY, entry_id: "event-library" })),
});

const rank = (nowMs: number) => rankThinkleCandidates({
  date: DAY, items, hot, nowMs, recentPicks: ["Bridge opening moved to autumn"], settings,
});

test("sets unsuitable and repeated stories aside, groups a hot event and keeps headlines distinct", () => {
  const ranking = rank(Date.parse(`${DAY}T13:30:00Z`));
  expect([ranking.items_in_day, ranking.items_set_aside, ranking.items_eligible]).toEqual([10, 6, 4]);
  expect(ranking.candidates.map(each => [each.rank, each.item_id, each.title, each.score, each.also])).toEqual([
    [1, "news-01", "Ferry tax rise of 4 pence", 1, []],
    [2, "news-08", "Library hours change", 0.25,
      ["Library hours change for winter", "Readers ask about new opening times"]],
  ]);
  expect(ranking.candidates[0]!.factors.map(factor => factor.value)).toEqual([1, 1, 1, 1]);
});

test("lines offers up by newsroom count, then newest, never by factor score", () => {
  const ranking = rankThinkleCandidates({
    date: DAY, hot: null, nowMs: 0, recentPicks: [], settings,
    items: [
      story("news-21", "Tax office opens at 5", { sentiment: "positive", published_at: `${DAY}T09:00:00Z` }),
      story("news-22", "Museum door painted blue", { published_at: `${DAY}T11:00:00Z` }),
      story("news-23", "Village green gets swings", { also_covered_by: 2 }),
    ],
  });
  expect(ranking.candidates.map(each => each.item_id)).toEqual(["news-23", "news-22", "news-21"]);
});

test("a stale hot list groups nothing", () => {
  const ranking = rank(Date.parse("2027-01-01T01:00:00Z"));
  expect(ranking.candidates.map(each => each.title)).toEqual([
    "Ferry tax rise of 4 pence", "Library hours change for winter", "Readers ask about new opening times",
  ]);
});

async function recordPick(
  root: string, date: string, title: string, contract = ThinkleRunsRowReadContracts[0]!,
): Promise<void> {
  const run_id = `${date}-1`;
  await persistLedger({
    ledger: "thinkle-runs", rowContract: contract, outputRoot: join(root, "state"),
    registryEntry: {
      name: "thinkle-runs", family: "thinkle-runs", grain: "raw-and-compact", lifecycle_status: "active",
      prefix: ["thinkle-runs"],
    },
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    writerContext: {
      job: null, pipeline_name: "thinkle", task_name: "record", shard: 0, run_id, attempt: 1,
      producer: "thinkle.record", git_sha: "a".repeat(40),
    },
    period: { tier: "raw", covers: date },
    rows: [contract.schema.parse({
      version: contract.schemaVersion,
      date, run_id, status: "blocked", block_reason: "names", items_in_day: 1, items_set_aside: 0,
      items_eligible: 1, items_sent: 1, pick_by: "code", picks: ["news-01"], pick_reason: null,
      written_item_id: "news-01", writes: 1, names_flagged: 1, is_satire: true, punches_down: false,
      hidden_adds: false, funny: null, bite: null, clarity: null, fit: null, composite: null, writer_model: null,
      judge_model: null, seconds_rank: 0, seconds_pick: 0, seconds_write: 0, seconds_judge: 0,
      stories: [{
        item_id: "news-01", title, event_id: null, rank: 1, shown_position: 1, factors: [], score: 0, rating: null,
      }],
    })],
  });
}

test("reads the headlines written about on earlier days, in either row layout, and nothing that is absent", async () => {
  const root = await mkdtemp(join(tmpdir(), "thinkle-"));
  try {
    await mkdir(join(root, "config"));
    await copyFile(join(ROOT, "config", "ledgers.json"), join(root, "config", "ledgers.json"));
    await recordPick(root, "2026-12-30", "Harbour bridge opening moved");
    await recordPick(root, "2026-12-29", "Museum door painted blue", ThinkleRunsRowReadContracts[1]!);
    await recordPick(root, "2026-12-16", "Outside the window");
    expect(await readRecentPicks(root, DAY, 14)).toEqual(["Harbour bridge opening moved", "Museum door painted blue"]);
    expect(await readHotList(root)).toBeNull();
    expect(await readDayStories(root, DAY)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
