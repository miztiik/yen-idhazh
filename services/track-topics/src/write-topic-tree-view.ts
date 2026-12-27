/** How is tonight's console view of the topic tree drafted from the run and written? */
import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import {
  TOPIC_TREE_VIEW_PATH, TOPIC_TREE_VIEW_VERSION, TopicTreeViewSchema, type TopicTreeView,
} from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { ViewFacts } from "./declare-view-facts";
import { draftViewChanges } from "./draft-view-changes";
import { draftViewLineage } from "./draft-view-lineage";
import { markDayClusters, type JudgedAnswers } from "./mark-day-clusters";
import { nameViewRecords } from "./name-view-records";
import { windowDates } from "./read-published-stories";

/** Kept in the telemetry directory, so the telemetry artifact carries it to the record job. */
export const DRAFT_VIEW_FILE = "topic-tree-view.json";

/** The committed view of an earlier run; one of another shape is left unread rather than half carried. */
export async function readPreviousView(root: string): Promise<TopicTreeView | null> {
  let text: string;
  try {
    text = await readFile(join(root, TOPIC_TREE_VIEW_PATH), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const parsed = TopicTreeViewSchema.safeParse(JSON.parse(text));
  if (parsed.success) return parsed.data;
  writeLogLine("::warning title=Topic view::The committed view could not be read, so no earlier days are carried");
  return null;
}

export function draftTopicTreeView(input: {
  facts: ViewFacts;
  map: TopicMap;
  previous: TopicTreeView | null;
  judged: JudgedAnswers | null;
  settings: Pick<TrackTopicsSettings, "tree" | "window_days">;
  runId: string;
  now: Date;
}): TopicTreeView {
  const { facts, map, previous, settings } = input;
  const tree = settings.tree;
  const days = windowDates(facts.window.to, tree.view_days);
  const names = nameViewRecords(facts, map, previous);
  const changes = draftViewChanges(facts, names, days);
  const lineage = draftViewLineage({
    facts, map, previous, names, changes, days, settings: tree, window_days: settings.window_days,
  });
  const newest = [...facts.relations].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return TopicTreeViewSchema.parse({
    version: TOPIC_TREE_VIEW_VERSION,
    generated_at: input.now.toISOString(),
    run_id: input.runId,
    days,
    relation_version: newest?.weight_version ?? null,
    topics: lineage.topics,
    events: lineage.events,
    changes,
    cluster_days: markDayClusters({
      facts, map, names, judged: input.judged, dates: windowDates(facts.window.to, tree.view_cluster_days),
      limits: { clusters: tree.view_day_clusters, reports: tree.view_row_reports },
    }),
  });
}

export async function writeTopicTreeView(directory: string, view: TopicTreeView): Promise<void> {
  const file = join(directory, DRAFT_VIEW_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(view));
  await rename(`${file}.tmp`, file);
}
