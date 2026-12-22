/** Which task serves one declaration: the one of its own name, else the shared one for its kind, and is it the declaration's kind? */
import { SlugSchema } from "@idhazh/common-contracts";
import type { TaskKind } from "@idhazh/common-contracts";
import { GARDENER_TASKS } from "./declare-gardener-tasks";
import type { GardenerTaskTables } from "./declare-gardener-tasks";
import type { ServedTask } from "./declare-task-function";

// Every fault stops the shard before anything runs. A declaration nothing serves, and a task whose kind disagrees
// with the declaration it serves, are each raised as a `GardenerTaskDiscoveryError`, and the runner exits 2 on it.
// None is caught and skipped, because a skipped task is a task that silently stopped deleting. A refusal names the
// declaration and the kind, which are closed words of the config, and nothing a file said.

/** A declaration the runner cannot serve. It exits 2 before any task runs. */
export class GardenerTaskDiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GardenerTaskDiscoveryError";
  }
}

/**
 * The task that runs one declaration: named for the task first, else the shared one for its kind. A name is looked
 * up as an own key only, so a declaration called `constructor` is not served by what every object inherits.
 */
export function bindGardenerTask(name: string, kind: TaskKind, tables: GardenerTaskTables = GARDENER_TASKS): ServedTask {
  if (!SlugSchema.safeParse(name).success) throw new GardenerTaskDiscoveryError("a declaration is named by a slug, and this name is not one");
  const own = Object.hasOwn(tables.named, name) ? tables.named[name] : undefined;
  const shared = Object.hasOwn(tables.shared, kind) ? tables.shared[kind] : undefined;
  const held = own ?? shared;
  if (held === undefined) {
    throw new GardenerTaskDiscoveryError(
      `config/gardener/${name}.json is served by no task: no task is named ${name}, and none serves the ${kind} kind`,
    );
  }
  if (held.kind !== kind) {
    throw new GardenerTaskDiscoveryError(
      `config/gardener/${name}.json is a ${kind} task and the task that serves it serves the ${held.kind} kind. `
      + "A task runs the kind it declares, or it would be handed a declaration it cannot read",
    );
  }
  return held;
}
