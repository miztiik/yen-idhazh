/** Which judged scores, judge cases and setting trials does one run's scored map add? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext, listPlantedTreeCases } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import type { QualitySettings } from "./declare-quality-settings";
import type { TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeDecision, TreeRevision } from "./declare-tree-stage-contracts";
import type { StoryEncoder } from "./encode-story-texts";
import { readTreeHistory } from "./read-judged-cases";
import { readPublishedStories, windowDates } from "./read-published-stories";
import { runTreeJudging, type TreeJudging } from "./run-tree-judging";

export const PLANTED_CASES_FILE = "config/judges/content-similarity-canaries.json";
const DAY_MS = 86_400_000;

export async function scoreJudgedTree(input: {
  root: string;
  map: TopicMap;
  /** How this run's new story clusters joined events. */
  decisions: readonly TreeDecision[];
  /** This run's merges and splits. */
  revisions?: readonly TreeRevision[];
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
    map: input.map, decisions: input.decisions, revisions: input.revisions ?? [], settings, judged,
    registry: input.registry, planted: listPlantedTreeCases(canaries.tree_cases), history, date: input.date,
    runId: input.runId, signal,
    encode: texts => encoder.encode([...texts], operation, signal),
    readStories: ({ from, to }) => readPublishedStories(root, settings.published_root,
      windowDates(to, (Date.parse(to) - Date.parse(from)) / DAY_MS + 1)),
  });
}
