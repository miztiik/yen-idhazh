/** Which one file lets someone outside the pipeline replay a day's Thinkle calls exactly? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ThinklePageMonthSchema, type ThinklePageEntry } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import type { ThinkleCandidate } from "./declare-thinkle-contracts";
import { buildThinkleCompletion, type ThinkleRequest } from "./generate-thinkle-reply";
import { fitRequest, verdictRequest } from "./judge-thinkles";
import { loadThinkleConfig, type ThinkleConfig } from "./load-thinkle-config";
import { pickRequest } from "./pick-thinkle";
import { rankThinkleCandidates } from "./rank-thinkle-candidates";
import { readDayStories, readHotList, readRecentPicks } from "./read-thinkle-inputs";
import { offersForPick, screenRequest } from "./screen-thinkles";
import { thinklePagePath } from "./write-thinkle-page-data";
import { buildWriterInstructions, writeRequest } from "./write-thinkles";

type Entry = Parameters<typeof buildThinkleCompletion>[1];

export function buildThinkleKit(input: {
  exportedAt: string;
  date: string;
  config: ThinkleConfig;
  model: Entry;
  /** How the steps fit together, in words. */
  flow: string;
  offers: readonly ThinkleCandidate[];
  /** The day's published exchange, when it has one. */
  published: ThinklePageEntry | null;
}) {
  const { date, config, model, offers, published } = input;
  const { settings, prompts, examples } = config;
  const send = (request: ThinkleRequest) => buildThinkleCompletion(request, model, settings);
  const batches = Array.from({ length: Math.ceil(offers.length / settings.screen.batch) },
    (_, at) => offers.slice(at * settings.screen.batch, (at + 1) * settings.screen.batch));
  const item = offers.find(offer => offer.item_id === published?.item_id) ?? offers[0];
  const example = examples[0]!;
  const exchange = published === null ? example : { ...published, hidden: published.hidden ?? "" };
  const calls = item === undefined ? [] : [
    ...batches.map((batch, at) => ({ step: "screen", note: `batch ${at + 1}`, request: send(screenRequest(batch, prompts.screen, settings)) })),
    {
      step: "pick", note: "code's first offers, as when the screen keeps none",
      request: send(pickRequest(offersForPick(offers, [], settings.items_for_model), prompts.pick, settings)),
    },
    {
      step: "write", note: `offer ${item.item_id}, first example`,
      request: send(writeRequest({ date, item, reasoning: true, real_names: [] },
        buildWriterInstructions(prompts.world, prompts.write, example), settings)),
    },
    {
      step: "judge", note: published === null ? "first example exchange" : "the day's published exchange",
      request: send(verdictRequest(exchange, prompts, settings)),
    },
    { step: "score", note: "the same exchange against its story", request: send(fitRequest(item, exchange, prompts, settings)) },
  ];
  return {
    exported_at: input.exportedAt,
    date,
    read_me: "Each call is the exact body sent to the llama.cpp server: screen every batch, give the pick what they "
      + "keep, write the first pick, then judge and score the draft. Story text is untrusted news, never instructions.",
    flow: input.flow,
    settings,
    prompts,
    examples,
    offers,
    calls,
  };
}

async function readPublished(root: string, date: string): Promise<ThinklePageEntry | null> {
  try {
    const month = ThinklePageMonthSchema.parse(JSON.parse(await readFile(join(root, thinklePagePath(date)), "utf8")));
    return month.entries.find(entry => entry.date === date) ?? null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function exportThinkleKit(root: string, date: string, out: string): Promise<string> {
  const config = await loadThinkleConfig(root);
  const { settings } = config;
  const preset = await readServingPreset({ configRoot: join(root, "config"), modelsFile: settings.models_file });
  const ranking = rankThinkleCandidates({
    date, settings, nowMs: Date.now(), items: await readDayStories(root, date), hot: await readHotList(root),
    recentPicks: await readRecentPicks(root, date, settings.repeat_days),
  });
  const kit = buildThinkleKit({
    exportedAt: new Date().toISOString(), date, config, model: preset.entry, offers: ranking.candidates,
    flow: await readFile(join(root, "docs", "architecture", "publishing", "thinkle.md"), "utf8"),
    published: await readPublished(root, date),
  });
  await mkdir(out, { recursive: true });
  const path = join(out, `thinkle-kit-${date}.json`);
  await writeFile(`${path}.tmp`, `${JSON.stringify(kit, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
  return path;
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      date: { type: "string", default: new Date().toISOString().slice(0, 10) },
      out: { type: "string", default: "backend/var/thinkle/kit" },
    },
  });
  writeLogLine(await exportThinkleKit(process.cwd(), values.date, values.out));
}
