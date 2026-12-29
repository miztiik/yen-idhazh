/** Which judged scores, judge cases and setting trials does one run's scored map add? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext, listPlantedTreeCases } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { loadJoinScorerSettings } from "./declare-join-scorer";
import type { QualitySettings } from "./declare-quality-settings";
import type { TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeDecision, TreeRelation, TreeRevision } from "./declare-tree-stage-contracts";
import type { EventFacts } from "./declare-view-facts";
import type { StoryEncoder } from "./encode-story-texts";
import { readMetricHistory } from "./file-metric-rows";
import type { KeptStoryFacts } from "./keep-story-facts";
import { readTreeHistory } from "./read-judged-cases";
import { readPublishedStories, windowDates } from "./read-published-stories";
import type { ScorerAudit } from "./run-scorer-versions";
import { runTreeJudging, type TreeJudging } from "./run-tree-judging";
import { publishedHotStoriesPath, readHotStories } from "./write-hot-stories";

export const PLANTED_CASES_FILE = "config/judges/content-similarity-canaries.json";
const DAY_MS = 86_400_000;

export async function scoreJudgedTree(input: {
  root: string;
  map: TopicMap;
  /** How this run's new story clusters joined events. */
  decisions: readonly TreeDecision[];
  /** Story cluster pairs this run linked for the first time. */
  relations: readonly TreeRelation[];
  /** This run's merges and splits. */
  revisions?: readonly TreeRevision[];
  /** The second model family's answers on the join scorer's joins tonight. */
  audit: ScorerAudit | null;
  /** The committed settings; the run applies the adopted trial setting itself. */
  settings: TrackTopicsSettings;
  quality: QualitySettings;
  registry: TopicMetricsRegistry;
  date: string;
  runId: string;
  encoder: StoryEncoder;
  signal: AbortSignal;
  /** The multi-report events' facts, whose answers the judge checks; none when the run kept none. */
  eventFacts?: readonly EventFacts[];
  /** The facts the build kept of the frozen windows' stories. */
  frozenFacts?: readonly KeptStoryFacts[];
}): Promise<TreeJudging | null> {
  const { root, settings, quality, encoder, signal } = input;
  const judged = quality.judged;
  if (judged === null) return null;
  const [canaries, history, pastRows, scorerSettings, hotList] = await Promise.all([
    readFile(join(root, PLANTED_CASES_FILE), "utf8").then(text => SimilarityCanariesSchema.parse(JSON.parse(text))),
    readTreeHistory(root, input.date, judged.lookback_days),
    readMetricHistory(root, input.date, judged.lookback_days),
    loadJoinScorerSettings(root),
    readHotStories(root, publishedHotStoriesPath(settings)),
  ]);
  const operation = createRootContext();
  return runTreeJudging({
    map: input.map, decisions: input.decisions, relations: input.relations, revisions: input.revisions ?? [],
    audit: input.audit, pastRows, settings, judged, scorerSettings, registry: input.registry, hotList,
    planted: listPlantedTreeCases(canaries.tree_cases), history, date: input.date, runId: input.runId, signal,
    eventFacts: input.eventFacts ?? [], frozenFacts: input.frozenFacts ?? [],
    encode: texts => encoder.encode([...texts], operation, signal),
    readStories: ({ from, to }) => readPublishedStories(root, settings.published_root,
      windowDates(to, (Date.parse(to) - Date.parse(from)) / DAY_MS + 1)),
  });
}
