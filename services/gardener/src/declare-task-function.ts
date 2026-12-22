/** What is a Gardener task: the function a declaration names, the kind it serves and the ledger folders it owns? */
import type { LedgerNameSchema, TaskKind } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import type { TaskContext } from "./declare-task-context";
import type { Pass } from "./declare-task-pass";

export type LedgerName = z.infer<typeof LedgerNameSchema>;

// A task is handed what it may know about its run and the sink that says what it did, and hands back one pass. The
// sink is a parameter and not a field of the context because the context is knowledge and a sink is a means:
// every walk a task makes says its events through it, and nothing in this package logs through a global.
export type GardenerTask = (context: TaskContext, emit: EmitGardenerEvent) => Promise<Pass>;

// What a task declares about itself, so that what the runner needs to know of it is stated once, beside the task.
export type ServedTask = Readonly<{
  kind: TaskKind;
  run: GardenerTask;
  // The ledgers whose folders the task owns. The runner's pre-flight holds each folder the declaration owns to these.
  ownedLedgers: readonly LedgerName[];
}>;

// A task that is bound by its own name, which is the name of its declaration under `config/gardener/`.
export type NamedTask = ServedTask & Readonly<{ name: string }>;
