import { afterAll, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createThinkleCaller } from "../src/call-thinkle-api";
import { createThinkleApp } from "../src/create-thinkle-app";
import type { Generate } from "../src/generate-thinkle-reply";
import { loadThinkleConfig } from "../src/load-thinkle-config";
import { runDailyThinkle } from "../src/run-daily-thinkle";

const REPOSITORY = join(import.meta.dir, "..", "..", "..");
const DATE = "2026-12-31";
const config = await loadThinkleConfig(REPOSITORY);
const FILLER = " The council says more details will follow after a meeting next month, and residents can send "
  + "written comments to the office until then.";

const root = await mkdtemp(join(tmpdir(), "thinkle-"));
const dayFile = join(root, "frontend", "public", "digest", ...DATE.split("-"), "digest.json");
await mkdir(dirname(dayFile), { recursive: true });
await mkdir(join(root, "config"));
await copyFile(join(REPOSITORY, "config", "ledgers.json"), join(root, "config", "ledgers.json"));
await writeFile(dayFile, JSON.stringify({
  date: DATE,
  items: ["Town promises faster permits with a new form", "Harbour bus fare review delayed again"].map((title, index) => ({
    item_id: `news-0${index + 1}`, title, summary: `${title}.${FILLER}`, band: "high", also_covered_by: 2 - index,
  })),
}));
afterAll(() => rm(root, { recursive: true, force: true }));

const draft = JSON.stringify({ cast: [], folly: "x", title: "Forms", a: "Permits are faster now.", b: "Bring two forms.", hidden: "" });
const verdict = (extra: object = {}) => JSON.stringify({
  target: "the Rule Board", real_names: [], is_satire: true, punches_down: false, hidden_adds: false,
  clarity: 3, bite: 2, funny: 2, ...extra,
});

type Replies = { drafts?: string[]; verdicts?: string[]; onWrite?: () => void; screen?: string };

async function run(
  { drafts = [draft], verdicts = [verdict()], onWrite, screen = '{"keep":[1,2]}' }: Replies,
  controller = new AbortController(),
) {
  const calls: { name: string; thinking: number; user: string }[] = [];
  const generate: Generate = async input => {
    calls.push({ name: input.name, thinking: input.call.thinking_tokens, user: input.user });
    if (input.name === "thinkle_screen") return screen;
    if (input.name === "thinkle_pick") {
      return JSON.stringify({ ratings: { "1": 3, "2": 2 }, picks: [1, 2], reason: "Faster permits need more forms." });
    }
    if (input.name === "thinkle_draft") {
      onWrite?.();
      return drafts.shift() ?? "not json";
    }
    if (input.name === "thinkle_fit") return JSON.stringify({ obeys_story: false, fit: 3 });
    if (input.user.includes("Potholes")) return verdict({ real_names: input.user.includes("Paris") ? ["Paris"] : [] });
    return verdicts.shift() ?? verdict();
  };
  const app = createThinkleApp({ root, config, generate, shuffle: values => [...values], writeEvent: () => {} });
  const result = await runDailyThinkle({
    date: DATE, runId: `${DATE}-7`, settings: config.settings, model: "test-model",
    call: createThinkleCaller("http://thinkle", request => app.fetch(request)), signal: controller.signal,
  });
  return { ...result, calls, writeCalls: calls.filter(call => call.name === "thinkle_draft") };
}

test("publishes the first pick, with the model's ratings on the stories", async () => {
  const { row, entry, writeCalls } = await run({});
  expect([row.status, row.writes, row.written_item_id, row.pick_by]).toEqual(["passed", 1, "news-01", "model"]);
  expect([row.items_screened, row.items_sent]).toEqual([2, 2]);
  expect(row.stories.map(story => [story.item_id, story.shown_position, story.rating])).toEqual(
    [["news-01", 1, 1], ["news-02", 2, 2 / 3]]);
  expect(entry).toEqual({
    date: DATE, run_id: `${DATE}-7`, item_id: "news-01", title: "Forms", a: "Permits are faster now.",
    b: "Bring two forms.", hidden: null,
  });
  expect(writeCalls[0]!.thinking).toBe(config.settings.calls.write.thinking_tokens);
});

test("reads code's order when the screen cannot answer", async () => {
  const { row } = await run({ screen: "not json" });
  expect([row.status, row.items_screened, row.items_sent]).toEqual(["passed", null, 2]);
});

test("writes once more without reasoning when the first reply is unusable", async () => {
  const { row, writeCalls } = await run({ drafts: ["oops", draft] });
  expect([row.status, row.writes, writeCalls[1]!.thinking]).toEqual(["passed", 2, 0]);
});

test("rewrites once when the judge names a real thing, telling the writer which", async () => {
  const { row, writeCalls } = await run({ drafts: [draft, draft], verdicts: [verdict({ real_names: ["Delhi"] })] });
  expect([row.status, row.writes, row.names_flagged]).toEqual(["passed", 2, 1]);
  expect(writeCalls[1]!.user).toContain("Delhi");
});

test("moves to the second pick when another check fails", async () => {
  const { row, entry } = await run({ drafts: [draft, draft], verdicts: [verdict({ is_satire: false })] });
  expect([row.status, row.writes, entry?.item_id]).toEqual(["passed", 2, "news-02"]);
});

test("publishes nothing when the retry fails too", async () => {
  const named = verdict({ real_names: ["Delhi"] });
  const { row, entry } = await run({ drafts: [draft, draft], verdicts: [named, named] });
  expect([row.status, row.block_reason, row.names_flagged, entry]).toEqual(["blocked", "real_names", 2, null]);
});

test("publishes nothing once the time limit is reached", async () => {
  const controller = new AbortController();
  const { row, entry, writeCalls } = await run({ drafts: [], onWrite: () => controller.abort() }, controller);
  expect([row.status, row.block_reason, writeCalls.length, entry]).toEqual(["writer_failed", "time_limit", 1, null]);
});
