/** Which context does a test hand one of the committed retention tasks, built the way a shard builds it, and how is the task run? */
import { existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import type { GardenerCloudEvent, TaskPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { bindGardenerTask } from "../src/bind-gardener-task";
import { pathsForTask, scheduledRange } from "../src/choose-period-inputs";
import type { TaskContext } from "../src/declare-task-context";
import type { Pass } from "../src/declare-task-pass";
import { FileListing } from "../src/list-task-files";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { recordGardenerEvents } from "./record-gardener-events";

// The declarations are the committed ones, read once through the real loader, so a task is exercised as it ships
// and with only the knobs a test names changed. The listing is read off the disk, for the named periods a wake
// names or for whole folders, exactly as the shard's own listing answers for them.
export const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));

export const GIT_SHA = "0".repeat(40);
export const RUN_ID = "2027-11-15-19000000001";

export type RunOptions = Readonly<{
  today: string;
  // A range a person named for this run.
  periodRange?: readonly [string, string];
  // What a scheduled wake hands a task: the window the runner schedules for `today`, and a listing that names only
  // the paths the runner names for that wake.
  wake?: boolean;
  // Knobs of the committed declaration to change, such as `dry_run` or `max_deletes_per_run`.
  changes?: Record<string, unknown>;
}>;

/** The committed declaration of a task, read through the real contract, with these keys changed. */
export function committedPolicy(name: string, changes: Record<string, unknown> = {}): TaskPolicy {
  const held = declarations.tasks.get(name);
  if (held === undefined) throw new Error(`${name} is not a committed declaration`);
  return TaskPolicySchema.parse({ ...held, ...changes });
}

const isFolder = (root: string, folder: string): boolean => {
  const path = join(root, ...folder.split("/"));
  return existsSync(path) && statSync(path).isDirectory();
};

/** The context the shard would hand this task over the checkout `root`. */
export async function buildCommittedContext(name: string, root: string, options: RunOptions): Promise<TaskContext> {
  if (options.wake === true && options.periodRange !== undefined) throw new Error("a wake reads the window the runner schedules, not a named range");
  const policy = committedPolicy(name, options.changes);
  const listed = [...policy.owns, ...policy.reads];
  const operatorRange = options.wake === true ? null : options.periodRange ?? null;
  const periodRange = options.wake === true ? scheduledRange(name, policy, options.today) : operatorRange;
  const named = options.wake === true ? pathsForTask({ name, policy, today: options.today }, periodRange, catalog) : listed;
  return {
    repo_root: root, today: options.today, policy, run_id: RUN_ID, attempt: 1, job: "run-tasks", shard: 0, git_sha: GIT_SHA,
    owned_folders: policy.owns.filter(folder => isFolder(root, folder)),
    listing: await FileListing.fromDisk(root, listed, { paths: named }),
    first_ledger_year: declarations.config.first_ledger_year, operator_range: operatorRange, period_range: periodRange,
    time_left_ms: () => null,
  };
}

/** Run one committed task, found the way the runner finds it, with a real event writer into memory. */
export async function runCommittedTask(name: string, root: string, options: RunOptions): Promise<{ pass: Pass; events: GardenerCloudEvent[] }> {
  const context = await buildCommittedContext(name, root, options);
  const recorder = recordGardenerEvents();
  const pass = await bindGardenerTask(name, context.policy.kind).run(context, recorder.emit);
  return { pass, events: recorder.events() };
}

/** Put the registry and the app config the ledger door reads under `root/config`, as a shard's checkout holds them. */
export async function plantCommittedConfig(root: string): Promise<void> {
  await mkdir(join(root, "config"), { recursive: true });
  for (const file of ["ledgers.json", "idhazh.json"]) await copyFile(join(COMMITTED_CONFIG, file), join(root, "config", file));
}
