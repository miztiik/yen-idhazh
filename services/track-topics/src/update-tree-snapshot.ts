/** How does one run take the topic tree from the loaded state snapshot to the next published one? */
import type { SnapshotDraft, SnapshotManifest } from "@idhazh/persist-state/contracts";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { join } from "node:path";
import { readSnapshotFile } from "../../persist-state/src/name-state-assets";
import type { GraphClient } from "./call-graph-api";
import type { StateClient } from "./call-state-api";
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree } from "./declare-topic-tree";
import { keepStoredFacts, type StoredStoryFacts } from "./declare-stored-facts";
import { StoryRowSchema } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";
import { growTopicTree, type Growth } from "./grow-topic-tree";
import { readTopicTree } from "./map-tree-records";
import { StoreRefusal } from "./post-store-operation";
import type { Encode } from "./read-tree-vectors";
import type { FoldedFacts } from "./read-story-facts";
import type { ClusterMembership } from "./resolve-cluster-membership";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

// The store writes these files whole, so the draft lists exactly what its checkpoint lists.
const VECTOR_KINDS = new Set(["stories", "events", "clusters", "signatures"]);
const MAX_DAYS = 10_000;

export type TreeRunInput = {
  root: string;
  window: { from: string; to: string };
  stories: readonly Story[];
  membership: ClusterMembership;
  readFacts: (consumed: readonly number[]) => Promise<FoldedFacts>;
  recipe: EncoderRecipe;
  encode: Encode;
  /** Named published days only. */
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  settings: { events: TrackTopicsSettings["events"]; tree: TreeSettings; labelReuseOverlap: number };
  /** Set only by a named workflow input: without it a run with no usable snapshot fails. */
  allowEmptyStart: boolean;
  clients: { state: StateClient; vectors: VectorClient; graph: GraphClient };
  now: () => Date;
  log: (message: string) => void;
};

export type TreeRun = { manifest: SnapshotManifest; tree: TopicTree; growth: Growth };

const sameRecipe = (a: EncoderRecipe, b: EncoderRecipe) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** A recipe change drops stored vectors, so the facts kept beside them are read first. */
async function readStoredFacts(
  vectors: VectorClient, directory: string, recipe: EncoderRecipe, tree: TopicTree,
): Promise<Map<string, StoredStoryFacts>> {
  await vectors.open(directory, recipe);
  const facts = new Map<string, StoredStoryFacts>();
  for (const row of await vectors.read("stories", [...tree.stories.keys()].sort())) {
    const { story_id, facts: held } = StoryRowSchema.parse(row);
    if (held !== null) facts.set(story_id, keepStoredFacts(held));
  }
  return facts;
}

function settleDraft(input: {
  draft: SnapshotDraft;
  run: TreeRunInput;
  consumed: number[];
  unresolved: number;
  files: readonly string[];
  removed: readonly string[];
}): SnapshotDraft {
  const { draft, run, removed } = input;
  const kept = draft.files.filter(file => {
    const { kind } = readSnapshotFile(file)!;
    return kind !== "graph" && kind !== "changes" && !VECTOR_KINDS.has(kind) && !removed.includes(file);
  });
  const files = [...new Set([...kept, ...input.files])].sort();
  const covered = [...new Set([...draft.story_days.covered, ...run.stories.map(story => story.date)])]
    .sort().slice(-MAX_DAYS);
  const windowDays = new Set(run.stories.map(story => story.date));
  const missing: string[] = [];
  for (let day = Date.parse(`${run.window.from}T00:00:00Z`); day <= Date.parse(`${run.window.to}T00:00:00Z`); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (!windowDays.has(date)) missing.push(date);
  }
  const { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor } = run.settings.tree;
  const { link_similarity, anchored_similarity, anchored_shared } = run.settings.events;
  return {
    ...draft,
    encoder: run.recipe,
    lifecycle_settings: {
      founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, link_similarity,
      anchored_similarity, anchored_shared,
    },
    story_days: { covered, missing },
    consumed_facts: input.consumed,
    integrity: "valid",
    unresolved_count: input.unresolved,
    files,
    carried_files: draft.carried_files.filter(file => !removed.includes(file) && !files.includes(file)),
  };
}

async function runOnce(input: TreeRunInput): Promise<TreeRun> {
  const { state, vectors, graph } = input.clients;
  const load = await state.load({ allow_empty_start: input.allowEmptyStart });
  const directory = { relative: load.directory, path: join(input.root, load.directory) };
  const draft = await readSnapshotDraft(directory);
  const folded = await input.readFacts(draft.consumed_facts);
  const now = input.now().toISOString();

  await graph.open(load.directory);
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const before = load.manifest?.encoder ?? null;
  const changed = before !== null && !sameRecipe(before, input.recipe);
  const storedFacts = changed ? await readStoredFacts(vectors, load.directory, before, tree) : new Map();
  const opened = await vectors.open(load.directory, input.recipe);

  const growth = await growTopicTree({
    tree, stories: input.stories, membership: input.membership, facts: folded.facts, storedFacts,
    recipeChanged: changed || opened.stale.length > 0, graph, vectors, encode: input.encode, readDays: input.readDays,
    prefixes: { event: input.recipe.event_prefix, topic: input.recipe.topic_prefix }, settings: input.settings,
    baseSnapshotId: load.manifest?.snapshot_id ?? null, now,
  });
  await growth.run.write(tree);
  await writeTopicTree({
    graph, stored, tree, aliases: growth.aliases, changes: growth.changes.changes(), now,
  });

  const vectorFiles = await vectors.checkpoint();
  const graphFiles = await graph.checkpoint(input.settings.tree.change_retention_days, input.settings.tree.change_months);
  if (graphFiles.integrity !== "valid" || graphFiles.file === null) {
    const rules = [...new Set(graphFiles.violations.map(violation => violation.rule))].join(", ");
    throw new Error(`The tree breaks ${graphFiles.violation_count} rules (${rules}), so nothing is published`);
  }
  await writeSnapshotDraft(directory, settleDraft({
    draft, run: input, consumed: folded.consumed, unresolved: growth.unresolved,
    files: [graphFiles.file, ...graphFiles.change_files, ...vectorFiles.files.map(file => file.file)],
    removed: [...vectorFiles.removed, ...graphFiles.removed_files],
  }));
  const manifest = await state.publish(load.directory, load.head);
  return { manifest, tree, growth };
}

/** A publish refused because another run published first is redone once from the new head. */
export async function updateTreeSnapshot(input: TreeRunInput): Promise<TreeRun> {
  try {
    return await runOnce(input);
  } catch (error) {
    if (!(error instanceof StoreRefusal && error.code === "STATE_HEAD_MOVED")) throw error;
    input.log("Another run published first, so the tree is grown again from its snapshot");
    return runOnce(input);
  }
}
