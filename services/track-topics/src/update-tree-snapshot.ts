/** How does one run take the topic tree from the loaded state snapshot to the next published one? */
import type { SnapshotDraft, SnapshotManifest } from "@idhazh/persist-state/contracts";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { join } from "node:path";
import { readSnapshotFile } from "../../persist-state/src/name-state-assets";
import { isExpiredColdFile, monthOf, monthsBefore } from "./age-cold-months";
import type { GraphClient } from "./call-graph-api";
import type { StateClient } from "./call-state-api";
import type { VectorClient } from "./call-vector-api";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { StoreRefusal } from "./post-store-operation";

// The store writes these files whole, so the draft lists exactly what its checkpoint lists.
const VECTOR_KINDS = new Set(["stories", "events", "clusters", "signatures"]);
const MAX_DAYS = 10_000;

export type LoadedTree = {
  /** The loaded snapshot's directory, relative to the repository. */
  directory: string;
  base_snapshot_id: string | null;
  /** When that snapshot was published; null for an empty start. */
  published_at: string | null;
  /** The story-facts artifacts it had already taken. */
  consumed_facts: readonly number[];
  /** The recipe of its stored vectors; null for an empty start. */
  stored_recipe: EncoderRecipe | null;
};

/** Each stage reads and writes the job's stores; `view` reads the grown tree for the run's caller. */
export type TreeStages<View> = {
  /** `consumed_facts`, when set, replaces the list the loaded snapshot had. */
  link: (tree: LoadedTree) => Promise<{
    recipe: EncoderRecipe; recipe_changed: boolean; unresolved_count: number; consumed_facts?: number[];
  }>;
  /** Merges and splits events and topics once runs agree; a run that only places new stories has neither. */
  reviseEvents?: (tree: LoadedTree) => Promise<unknown>;
  place: (tree: LoadedTree & { recipe_changed: boolean }) => Promise<unknown>;
  reviseTopics?: (tree: LoadedTree & { recipe_changed: boolean }) => Promise<unknown>;
  view: (tree: LoadedTree & { recipe_changed: boolean }) => Promise<View>;
  /** Snapshot files the run rewrites or drops beside the stores' own. */
  keep?: (tree: LoadedTree) => Promise<{ files: string[]; removed: string[] }>;
};

export type TreeRunInput<View> = {
  root: string;
  window: { from: string; to: string };
  /** The window's published days that hold stories. */
  storyDays: readonly string[];
  settings: Pick<TrackTopicsSettings, "events" | "tree">;
  now: Date;
  /** Set only by a named workflow input: without it a run with no usable snapshot fails. */
  allowEmptyStart: boolean;
  clients: { state: StateClient; vectors: Pick<VectorClient, "checkpoint">; graph: Pick<GraphClient, "checkpoint"> };
  stages: TreeStages<View>;
  log: (message: string) => void;
};

export type TreeRun<View> = { manifest: SnapshotManifest; view: View };

function settleDraft<View>(input: {
  draft: SnapshotDraft;
  run: TreeRunInput<View>;
  recipe: EncoderRecipe;
  unresolved: number;
  consumedFacts: number[] | undefined;
  files: readonly string[];
  removed: readonly string[];
}): SnapshotDraft {
  const { draft, run, removed } = input;
  const kept = draft.files.filter(file => {
    const { kind } = readSnapshotFile(file)!;
    return kind !== "graph" && kind !== "changes" && !VECTOR_KINDS.has(kind) && !removed.includes(file);
  });
  const files = [...new Set([...kept, ...input.files])].sort();
  const covered = [...new Set([...draft.story_days.covered, ...run.storyDays])].sort().slice(-MAX_DAYS);
  const windowDays = new Set(run.storyDays);
  const missing: string[] = [];
  for (let day = Date.parse(`${run.window.from}T00:00:00Z`); day <= Date.parse(`${run.window.to}T00:00:00Z`); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (!windowDays.has(date)) missing.push(date);
  }
  const { founder_floor, recent_members, retrieval_candidates } = run.settings.tree;
  const {
    tau_median_multiple, tau_prior_gaps, tau_min_days, tau_max_days, active_enter, active_exit, dormant_below,
    dormant_after_days, dormant_after_taus, signature_min_contributions, anchor_months, signature_months,
  } = run.settings.tree;
  const {
    merge_split_agreeing_runs, merge_gap_days, merge_name_max_events, merge_shared_names, topic_term_count,
    topic_shared_terms, intruder_min_readings, intruder_accuracy_floor,
  } = run.settings.tree;
  const { link_similarity, anchored_similarity, anchored_shared } = run.settings.events;
  // Anchors past the months kept leave the snapshot; a signature that old is checked against its founding story.
  const oldestAnchors = monthsBefore(monthOf(run.now), anchor_months);
  const dropped = [...removed, ...[...files, ...draft.carried_files].filter(file => isExpiredColdFile(file, oldestAnchors))];
  return {
    ...draft,
    encoder: input.recipe,
    lifecycle_settings: {
      founder_floor, recent_members, retrieval_candidates, link_similarity, anchored_similarity, anchored_shared,
      tau_median_multiple, tau_prior_gaps, tau_min_days, tau_max_days, active_enter, active_exit, dormant_below,
      dormant_after_days, dormant_after_taus, signature_min_contributions, anchor_months, signature_months,
      merge_split_agreeing_runs, merge_gap_days, merge_name_max_events, merge_shared_names, topic_term_count,
      topic_shared_terms, intruder_min_readings, intruder_accuracy_floor,
    },
    story_days: { covered, missing },
    integrity: "valid",
    unresolved_count: input.unresolved,
    consumed_facts: input.consumedFacts ?? draft.consumed_facts,
    files: files.filter(file => !dropped.includes(file)),
    carried_files: draft.carried_files.filter(file => !dropped.includes(file) && !files.includes(file)),
  };
}

async function runOnce<View>(input: TreeRunInput<View>): Promise<TreeRun<View>> {
  const { state, vectors, graph } = input.clients;
  const load = await state.load({ allow_empty_start: input.allowEmptyStart });
  const directory = { relative: load.directory, path: join(input.root, load.directory) };
  const loaded: LoadedTree = {
    directory: load.directory,
    base_snapshot_id: load.manifest?.snapshot_id ?? null,
    published_at: load.manifest?.created_at ?? null,
    consumed_facts: load.manifest?.consumed_facts ?? [],
    stored_recipe: load.manifest?.encoder ?? null,
  };

  const linked = await input.stages.link(loaded);
  const grown = { ...loaded, recipe_changed: linked.recipe_changed };
  await input.stages.reviseEvents?.(loaded);
  await input.stages.place(grown);
  await input.stages.reviseTopics?.(grown);
  const view = await input.stages.view(grown);
  const kept = await input.stages.keep?.(loaded) ?? { files: [], removed: [] };

  const vectorFiles = await vectors.checkpoint();
  const graphFiles = await graph.checkpoint(input.settings.tree.change_retention_days, input.settings.tree.change_months);
  if (graphFiles.integrity !== "valid" || graphFiles.file === null) {
    const rules = [...new Set(graphFiles.violations.map(violation => violation.rule))].join(", ");
    throw new Error(`The tree breaks ${graphFiles.violation_count} rules (${rules}), so nothing is published`);
  }
  await writeSnapshotDraft(directory, settleDraft({
    // The stages may have downloaded cold months, so the draft is read again.
    draft: await readSnapshotDraft(directory), run: input, recipe: linked.recipe, unresolved: linked.unresolved_count,
    consumedFacts: linked.consumed_facts,
    files: [graphFiles.file, ...graphFiles.change_files, ...vectorFiles.files.map(file => file.file), ...kept.files],
    removed: [...vectorFiles.removed, ...graphFiles.removed_files, ...kept.removed],
  }));
  const manifest = await state.publish(load.directory, load.head);
  return { manifest, view };
}

/** A publish refused because another run published first is redone once from the new head. */
export async function updateTreeSnapshot<View>(input: TreeRunInput<View>): Promise<TreeRun<View>> {
  try {
    return await runOnce(input);
  } catch (error) {
    if (!(error instanceof StoreRefusal && error.code === "STATE_HEAD_MOVED")) throw error;
    input.log("Another run published first, so the tree is grown again from its snapshot");
    return runOnce(input);
  }
}
