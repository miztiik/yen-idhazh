/** Which judged scores, judge cases and setting trials does one run's scored map add? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext, listPlantedTreeCases } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { requireVectors, documentText } from "./build-topic-map";
import type { QualitySettings } from "./declare-quality-settings";
import type { TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { StoryEncoder } from "./encode-story-texts";
import { readTreeHistory } from "./read-judged-cases";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { runTreeJudging, type TreeJudging } from "./run-tree-judging";

export const PLANTED_CASES_FILE = "config/judges/content-similarity-canaries.json";
const DAY_MS = 86_400_000;

export async function scoreJudgedTree(input: {
  root: string;
  map: TopicMap;
  /** The committed settings; the run applies the adopted trial setting itself. */
  settings: TrackTopicsSettings;
  quality: QualitySettings;
  registry: TopicMetricsRegistry;
  date: string;
  runId: string;
  encoder: StoryEncoder;
  signal: AbortSignal;
}): Promise<TreeJudging | null> {
  const { root, settings, quality, encoder, signal } = input;
  const judged = quality.judged;
  if (judged === null) return null;
  const [canaries, history] = await Promise.all([
    readFile(join(root, PLANTED_CASES_FILE), "utf8").then(text => SimilarityCanariesSchema.parse(JSON.parse(text))),
    readTreeHistory(root, input.date, judged.lookback_days),
  ]);
  const operation = createRootContext();
  return runTreeJudging({
    map: input.map, settings, judged, registry: input.registry, planted: listPlantedTreeCases(canaries.tree_cases),
    history, date: input.date, runId: input.runId,
    encode: texts => requireVectors(encoder, [...texts], operation, signal),
    readStories: async ({ from, to }) => {
      const stories = await readPublishedStories(root, settings.published_root,
        windowDates(to, (Date.parse(to) - Date.parse(from)) / DAY_MS + 1));
      // As a topic run does, a story the encoder skips is left out rather than failing the window.
      const vectors = await encoder.encode(
        stories.map(story => settings.encoder.topic_prefix + documentText(story)), operation, signal);
      return stories.filter((_, index) => vectors[index] !== null);
    },
  });
}
