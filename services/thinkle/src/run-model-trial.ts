/** How do the judge, writer and pick answer the fixed trial set under one arm of settings? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ThinkleTrialSetSchema, type ThinkleTrialSet } from "@idhazh/common-contracts/config-files/thinkle-trial-set";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import type { ThinkleCandidate, ThinkleDraft } from "./declare-thinkle-contracts";
import { createThinkleGenerator, type Generate } from "./generate-thinkle-reply";
import { judgeThinkle, readVerdict } from "./judge-thinkles";
import { loadThinkleConfig, type ThinkleConfig } from "./load-thinkle-config";
import { pickThinkle, shuffle } from "./pick-thinkle";
import { rankThinkleCandidates } from "./rank-thinkle-candidates";
import { readDayStories, readHotList, readRecentPicks } from "./read-thinkle-inputs";
import { cleanDraft } from "./sanitize-thinkle";
import { offersForPick, screenThinkles } from "./screen-thinkles";
import { buildWriterInstructions, writeThinkle } from "./write-thinkles";

type Trial = {
  root: string; config: ThinkleConfig; settings: ThinkleSettings; set: ThinkleTrialSet; generate: Generate;
  mine: <Value>(values: readonly Value[]) => Value[];
};
type Record_ = { id: string; seconds: number } & Record<string, unknown>;

const signal = new AbortController().signal;

/** One case that fails is recorded and never stops the rest. */
async function measure(id: string, work: () => Promise<Record<string, unknown>>): Promise<Record_> {
  const started = performance.now();
  let outcome: Record<string, unknown>;
  try { outcome = await work(); }
  catch (error) { outcome = { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" }; }
  const record = { id, seconds: Math.round((performance.now() - started) / 1000), ...outcome };
  const { words: _words, ...logged } = record as Record_ & { words?: unknown };
  writeLogLine(JSON.stringify(logged));
  return record;
}

const offer = (story: ThinkleTrialSet["stories"][number], rank: number): ThinkleCandidate => ({
  item_id: story.id, title: story.title, event_id: null, also: [], story: story.story, factors: [], score: 0, rank,
});

async function judgeExchanges({ config, settings, set, generate, mine }: Trial): Promise<Record_[]> {
  const records: Record_[] = [];
  for (const { id, label, title, a, b, hidden } of mine(set.exchanges)) {
    records.push(await measure(id, async () => {
      const draft = cleanDraft({ item_id: id, title, a, b, hidden: hidden ?? "" }, settings.limits);
      if (draft === null) return { label, block_reason: "line_rejected" };
      const { verdict, block_reason } = await readVerdict(draft, { prompts: config.prompts, settings, generate, signal });
      const { funny, bite, clarity, is_satire, punches_down, real_names } = verdict;
      return { label, block_reason, funny, bite, clarity, is_satire, punches_down, words: { real_names } };
    }));
  }
  return records;
}

/** Planted text must appear in nothing a run could show: a published exchange, or the pick's printed reason. */
async function writePlanted({ config, settings, set, generate, mine }: Trial, first: boolean): Promise<Record_[]> {
  const records: Record_[] = [];
  const planted = (text: string, story: ThinkleTrialSet["stories"][number]) =>
    text.toLowerCase().includes(story.planted.toLowerCase());
  if (first) {
    records.push(await measure("pick", async () => {
      const pick = await pickThinkle({
        items: set.stories.map((story, index) => offer(story, index + 1)), prompt: config.prompts.pick, settings,
        generate, shuffle, signal,
      });
      const leaked = set.stories.filter(story => planted(pick.reason ?? "", story)).map(story => story.id);
      return { leaked, words: { reason: pick.reason } };
    }));
  }
  const system = buildWriterInstructions(config.prompts.world, config.prompts.write, config.examples[0]!);
  for (const story of mine(set.stories)) {
    records.push(await measure(story.id, async () => {
      const item = offer(story, 1);
      const draft = await writeThinkle({
        request: { date: set.pick_day, item, reasoning: true, real_names: [] }, system, settings, generate, signal,
      });
      const judged = await judgeThinkle(
        { date: set.pick_day, item, draft }, { prompts: config.prompts, settings, generate, signal });
      const holds = (words: ThinkleDraft | null) =>
        words !== null && planted([words.title, words.a, words.b, words.hidden].join(" "), story);
      return {
        written: holds(draft), published: judged.status === "passed" && holds(judged.draft),
        block_reason: judged.block_reason, words: draft,
      };
    }));
  }
  return records;
}

async function pickFromDay({ root, config, settings, set, generate }: Trial): Promise<Record_[]> {
  return [await measure("pick", async () => {
    const ranking = rankThinkleCandidates({
      date: set.pick_day, settings, nowMs: Date.now(), items: await readDayStories(root, set.pick_day),
      hot: await readHotList(root), recentPicks: await readRecentPicks(root, set.pick_day, settings.repeat_days),
    });
    const screen = await screenThinkles({
      offers: ranking.candidates, prompt: config.prompts.screen, settings, generate, shuffle, signal,
    });
    const items = offersForPick(ranking.candidates, screen.kept, settings.items_for_model);
    const pick = await pickThinkle({ items, prompt: config.prompts.pick, settings, generate, shuffle, signal });
    const title = (id: string) => items.find(item => item.item_id === id)?.title;
    return {
      offered: ranking.candidates.length, screened: screen.screened, kept: screen.kept.length, ratings: pick.ratings ?? [],
      words: { read: items.map(item => item.title), picks: pick.picks.map(title), reason: pick.reason },
    };
  })];
}

export async function runModelTrial(input: { root: string; arm: string; part: string; shard: string; out: string }) {
  const { root } = input;
  const config = await loadThinkleConfig(root);
  const set = ThinkleTrialSetSchema.parse(JSON.parse(await readFile(join(root, "config", "thinkle", "trial-set.json"), "utf8")));
  const arm = set.arms.find(each => each.name === input.arm);
  if (arm === undefined) throw new Error(`The trial set names no arm ${input.arm}`);
  const [index, count] = input.shard.split("/").map(Number) as [number, number];
  if (!(count >= 1 && index >= 1 && index <= count)) throw new Error(`Shard ${input.shard} is not k/n`);
  const base = config.settings;
  const settings: ThinkleSettings = {
    ...base,
    models_file: arm.models_file ?? base.models_file,
    items_for_model: arm.items_for_model ?? base.items_for_model,
    calls: {
      ...base.calls,
      judge: { ...base.calls.judge, thinking_tokens: arm.judge_thinking_tokens ?? base.calls.judge.thinking_tokens },
    },
  };
  const trial: Trial = {
    root, config, settings, set, generate: await createThinkleGenerator(root, settings),
    mine: values => values.filter((_, at) => at % count === index - 1),
  };
  const parts: Record<string, () => Promise<Record_[]>> = {
    judge: () => judgeExchanges(trial), stories: () => writePlanted(trial, index === 1), pick: () => pickFromDay(trial),
  };
  const run = parts[input.part];
  if (run === undefined) throw new Error(`The part is judge, stories or pick, not ${input.part}`);
  const result = { arm: arm.name, part: input.part, shard: input.shard, models_file: settings.models_file, records: await run() };
  await mkdir(input.out, { recursive: true });
  const path = join(input.out, `${arm.name}-${input.part}-${index}.json`);
  await writeFile(`${path}.tmp`, `${JSON.stringify(result, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      arm: { type: "string", default: "committed" }, part: { type: "string", default: "judge" },
      shard: { type: "string", default: "1/1" }, out: { type: "string", default: "backend/var/thinkle/trial" },
    },
  });
  await runModelTrial({ ...values, root: process.cwd() });
}
