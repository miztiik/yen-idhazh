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
// ledgers it owns beside its function, and the table only names which declaration, or which kind, each one serves.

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
  },
  shared: { compaction: COMPACTION_TASK },
} as const satisfies GardenerTaskTables;
