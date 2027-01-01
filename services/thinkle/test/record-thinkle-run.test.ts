import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinklePageMonthSchema, ThinkleRunsRowContract } from "@idhazh/common-contracts";
import { THINKLE_RESULT_VERSION, ThinkleRunResultSchema } from "../src/declare-thinkle-contracts";
import { readRecentPicks } from "../src/read-thinkle-inputs";
import { writeRunFiles } from "../src/record-thinkle-run";

const REPOSITORY = join(import.meta.dir, "..", "..", "..");
const DATE = "2026-12-30";

function result(run: number, a: string) {
  const run_id = `${DATE}-${run}`;
  return ThinkleRunResultSchema.parse({
    version: THINKLE_RESULT_VERSION, telemetry: [],
    row: ThinkleRunsRowContract.schema.parse({
      date: DATE, run_id, status: "passed", block_reason: null, items_in_day: 1, items_set_aside: 0,
      items_eligible: 1, items_sent: 1, pick_by: "model", picks: ["news-01"], pick_reason: "A mismatch.",
      written_item_id: "news-01", writes: 1, names_flagged: 0, is_satire: true, punches_down: false,
      hidden_adds: false, funny: 1, bite: 1, clarity: 1, fit: 1, composite: 1, writer_model: "m", judge_model: "m",
      seconds_rank: 0, seconds_pick: 0, seconds_write: 0, seconds_judge: 0,
      stories: [{
        item_id: "news-01", title: "Ferry timetable reviewed", event_id: null, rank: 1, shown_position: 1,
        factors: [], score: 1, rating: 1,
      }],
    }),
    entry: { date: DATE, run_id, item_id: "news-01", title: "Ferries", a, b: "Line b.", hidden: null },
  });
}

test("records the row without the words, and keeps one page entry a day", async () => {
  const root = await mkdtemp(join(tmpdir(), "thinkle-"));
  try {
    await mkdir(join(root, "config"));
    for (const file of ["ledgers.json", "idhazh.json"]) {
      await copyFile(join(REPOSITORY, "config", file), join(root, "config", file));
    }
    const record = (run: number, a: string) =>
      writeRunFiles({ root, outputRoot: root, result: result(run, a), attempt: 1, revision: "a".repeat(40) });
    const first = await record(1, "The first line.");
    const second = await record(2, "The second line.");
    expect(second.pagePath).toBe("frontend/public/lab/thinkle/2026-12.json");
    const page = ThinklePageMonthSchema.parse(JSON.parse(await readFile(join(root, second.pagePath!), "utf8")));
    expect(page.entries.map(entry => entry.a)).toEqual(["The second line."]);
    expect(first.ledgerFiles).toHaveLength(1);
    expect(first.ledgerFiles[0]).toStartWith("state/raw/thinkle-runs/2026/12/30/");
    expect(await readRecentPicks(root, "2026-12-31", 1)).toContain("Ferry timetable reviewed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a page entry must belong to a passed run", () => {
  const passed = result(1, "Line a.");
  expect(ThinkleRunResultSchema.safeParse({ ...passed, entry: null }).success).toBeFalse();
  expect(ThinkleRunResultSchema.safeParse({ ...passed, entry: { ...passed.entry, item_id: "news-02" } }).success)
    .toBeFalse();
});
