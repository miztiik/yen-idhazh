/** What does one ranking read: the day's stories, the hot list and the headlines written about recently? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { HOT_STORIES_PATH, HotStoriesSchema, ThinkleRunsRowReadContracts, type HotStories } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { readLedgerDay, type LedgerRegistration } from "@idhazh/ledger-file-writer";
import { DayStoriesSchema, type DayStory } from "./declare-thinkle-contracts";

const DAY_MS = 86_400_000;
const LEDGER = "thinkle-runs";

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function readDayStories(root: string, date: string): Promise<DayStory[]> {
  const held = await readJson(join(root, "frontend", "public", "digest", ...date.split("-"), "digest.json"));
  if (held === undefined) return [];
  const day = DayStoriesSchema.parse(held);
  if (day.date !== date) throw new Error(`The day file of ${date} holds ${day.date}`);
  return day.items;
}

/** A list this build cannot read is ignored, as the home page ignores it. */
export async function readHotList(root: string): Promise<HotStories | null> {
  const parsed = HotStoriesSchema.safeParse(await readJson(join(root, "frontend", "public", HOT_STORIES_PATH)));
  return parsed.success ? parsed.data : null;
}

export async function loadThinkleLedger(root: string): Promise<LedgerRegistration> {
  const catalog = parseLedgerCatalog(await readJson(join(root, "config", "ledgers.json")));
  for (const family of catalog.families) {
    const entry = family.ledgers.find(held => held.name === LEDGER);
    if (entry?.grain === "raw-and-compact") {
      return {
        name: entry.name, family: family.name, grain: "raw-and-compact",
        lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
      };
    }
  }
  throw new Error(`${LEDGER} is not a registered raw-and-compact ledger`);
}

/** The headlines of the stories written about on each of the days before date. */
export async function readRecentPicks(root: string, date: string, days: number): Promise<string[]> {
  const prefix = (await loadThinkleLedger(root)).prefix.join("/");
  const index = (period: string) => join(root, "state", "compact", prefix, "index", `${period}.json`);
  const indexes = { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") };
  const headlines: string[] = [];
  for (let back = 1; back <= days; back++) {
    const day = new Date(Date.parse(`${date}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10);
    const held = await readLedgerDay({
      ledger: LEDGER, day, contract: ThinkleRunsRowReadContracts, indexes,
      rawDirectory: { root, path: `state/raw/${prefix}/${day.replaceAll("-", "/")}` },
    });
    for (const { row } of held.rows) {
      const written = row.stories.find(story => story.item_id === row.written_item_id);
      if (written !== undefined) headlines.push(written.title);
    }
  }
  return headlines;
}
