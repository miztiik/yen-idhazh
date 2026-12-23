/** Which function runs each configured Gardener task? */
import type { TaskKind } from "@idhazh/common-contracts";
import type { ServedTask } from "./declare-task-function";
import { COMPACTION_TASK } from "./run-compaction";
import { DIGEST_FRAGMENTS_TASK } from "./run-digest-fragments-retention";
import { TELEMETRY_AGGREGATE_TASK } from "./run-telemetry-aggregate";
import { TRACES_TASK } from "./run-traces-retention";
import { TRIALS_TASK } from "./run-trials-retention";
import { VISUAL_PRUNE_TASK } from "./run-visual-prune";

// The set of tasks is closed in code. No folder is listed, no function is found by a name a file supplies, and a
// config value never names code: the names that choose are a declaration's own name and a `TaskKind`, both closed
// words, so text from a file cannot choose which code runs (Guardrail 11). Each task says its own kind and the
// ledgers it owns beside its function, and the table only names which declaration each one serves.

export type GardenerTaskTables = Readonly<{
  // A task that serves the one declaration of this name under `config/gardener/`.
  named: Readonly<Record<string, ServedTask>>;
  // A task that serves every declaration of a kind which has no task of its own name.
  shared: Readonly<Partial<Record<TaskKind, ServedTask>>>;
}>;

/** Every task a declaration may name in this build. */
export const GARDENER_TASKS = {
  named: {
    [TRACES_TASK.name]: TRACES_TASK,
    [DIGEST_FRAGMENTS_TASK.name]: DIGEST_FRAGMENTS_TASK,
    [TELEMETRY_AGGREGATE_TASK.name]: TELEMETRY_AGGREGATE_TASK,
    [TRIALS_TASK.name]: TRIALS_TASK,
    [VISUAL_PRUNE_TASK.name]: VISUAL_PRUNE_TASK,
    // One compaction task, registered under each declaration it serves by name: registering it for the whole kind
    // would also serve the ledgers that are not ready for it.
    "compact-content-similarity-judge-holdout-pairs": COMPACTION_TASK,
    "compact-content-similarity-judge-pair-verdicts": COMPACTION_TASK,
    "compact-content-similarity-judge-threshold-history": COMPACTION_TASK,
    "compact-council-run-records": COMPACTION_TASK,
    "compact-counterfactual-scores": COMPACTION_TASK,
    "compact-feed-health": COMPACTION_TASK,
    "compact-feed-ingest-plan-discovered-articles": COMPACTION_TASK,
    "compact-feed-ingest-plan-feed-health-state": COMPACTION_TASK,
    "compact-feed-ingest-plan-plan-runs": COMPACTION_TASK,
    "compact-feed-ingest-plan-rejected-articles": COMPACTION_TASK,
    "compact-feed-ingest-plan-selected-articles": COMPACTION_TASK,
    "compact-feed-retirements": COMPACTION_TASK,
    "compact-gardener": COMPACTION_TASK,
    "compact-harvest-corpus-runs": COMPACTION_TASK,
    "compact-host-fingerprint": COMPACTION_TASK,
    "compact-item-health": COMPACTION_TASK,
    "compact-item-health-summary": COMPACTION_TASK,
    "compact-live-telemetry-runs": COMPACTION_TASK,
    "compact-model-guardrails-canary-runs": COMPACTION_TASK,
    "compact-model-guardrails-canary-verdicts": COMPACTION_TASK,
    "compact-pages-publications": COMPACTION_TASK,
    "compact-published": COMPACTION_TASK,
    "compact-run-shards": COMPACTION_TASK,
    "compact-seen": COMPACTION_TASK,
    "compact-story-clusters": COMPACTION_TASK,
    "compact-story-grouping": COMPACTION_TASK,
    "compact-summary-quality-evals": COMPACTION_TASK,
    "compact-task-performance": COMPACTION_TASK,
    "compact-top-stories-selected-top-stories": COMPACTION_TASK,
    "compact-top-stories-selection-runs": COMPACTION_TASK,
    "compact-trial-host-fingerprint": COMPACTION_TASK,
    "compact-trial-item-health": COMPACTION_TASK,
    "compact-trial-summary-quality-evals": COMPACTION_TASK,
    "compact-trial-visual-design-attempts": COMPACTION_TASK,
    "compact-visual-design-attempts": COMPACTION_TASK,
    "compact-visual-prunes": COMPACTION_TASK,
  },
  shared: {},
} as const satisfies GardenerTaskTables;
