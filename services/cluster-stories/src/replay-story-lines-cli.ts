/** Replay one configured day from its published items and judged pairs, with the job's own text encoder. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { UtcDay } from "@idhazh/common-contracts/story-draw/contract";
import { readDigestDay, readEarlierDigestDays } from "./assemble-story-day";
import { ArticleWindow, type Placement } from "./declare-cluster-contracts";
import { JudgedPairsFile, LINE_REPLAY_FILE, LineReplaySettings } from "./declare-line-replay";
import { loadClusterRecipe, loadClusterSettings, resolveClusterConfig, SETTINGS_FILE } from "./load-cluster-settings";
import { readEncoderBinding, verifyClusterEncoder } from "./read-cluster-encoder";
import { replayStoryLines } from "./replay-story-lines";
import { representArticles } from "./represent-articles";

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

/** The window the draw used: this finished day plus the earlier days it reaches, at the day's last second. */
async function readReplayWindow(digestRoot: string, date: string, windowHours: number) {
  const cutoff = `${date}T23:59:59Z`;
  const today = await readDigestDay(digestRoot, date);
  if (today === undefined) throw new Error(`No published digest for ${date}`);
  const placements = new Map<string, Placement>();
  for (const day of [today, ...await readEarlierDigestDays(digestRoot, date, cutoff, windowHours)]) {
    for (const { same_story_as: _, ...article } of day.items) {
      if (!placements.has(article.item_id)) placements.set(article.item_id, { day: day.date, article });
    }
  }
  return ArticleWindow.parse({ date, cutoff, articles: [...placements.values()] });
}

async function main() {
  const started = performance.now();
  const { values } = parseArgs({ strict: true, options: {
    root: { type: "string" }, config: { type: "string" }, pairs: { type: "string" }, day: { type: "string" },
    out: { type: "string" }, "encoder-binding": { type: "string" },
  } });
  const { pairs, out, "encoder-binding": bindingFile } = values;
  if (!pairs || !out || !bindingFile) throw new Error("--pairs, --day, --out and --encoder-binding are required");
  const day = UtcDay.parse(values.day);
  const root = resolve(values.root ?? process.cwd());
  const settings = LineReplaySettings.parse(
    await readJson(await resolveClusterConfig(root, values.config ?? LINE_REPLAY_FILE)));
  if (!settings.days.includes(day)) throw new Error(`${day} is not a configured replay day`);
  const judged = JudgedPairsFile.parse(await readJson(resolve(root, pairs))).days.find(held => held.date === day);
  if (judged === undefined) throw new Error(`The judged pairs file names no pairs for ${day}`);

  const clusterSettings = await loadClusterSettings(await resolveClusterConfig(root, SETTINGS_FILE));
  const recipe = await loadClusterRecipe(root, clusterSettings);
  const window = await readReplayWindow(join(root, "frontend", "public", "digest"), day, recipe.window_hours);
  const signal = new AbortController().signal;
  const binding = await readEncoderBinding(root, recipe.encoder_preset_file, resolve(root, bindingFile));
  const encoder = await verifyClusterEncoder(root, binding, signal);
  // Each encoder request keeps its own bound and the job's time limit bounds the whole, so no replay deadline.
  const represented = await representArticles(
    window, recipe, clusterSettings, encoder, createRootContext(), Number.POSITIVE_INFINITY, signal);
  writeEventLine({ event: "line-replay-encoded", date: day, items: window.articles.length,
    encoded: represented.fullVectors.size, seconds: Math.round((performance.now() - started) / 1000) });
  const replay = replayStoryLines({ window, represented, recipe, judged, settings });

  const directory = resolve(root, out);
  await mkdir(directory, { recursive: true });
  const target = join(directory, `${day}.json`);
  await writeFile(`${target}.tmp`, JSON.stringify(replay.day));
  await rename(`${target}.tmp`, target);
  writeEventLine({ event: "line-replay-day", date: day, trusted: replay.day.trusted, pairs: judged.pairs.length,
    differing: replay.differing, unresolved: replay.unresolved.length, largest_difference: replay.largestDifference,
    line_values: replay.day.line_values, folded_items: replay.day.folded_items,
    seconds: Math.round((performance.now() - started) / 1000) });
}

if (import.meta.main) {
  try { await main(); }
  catch (error) {
    writeLogLine(`Line replay failed: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
