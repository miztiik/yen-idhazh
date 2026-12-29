/** Is the squash of main's history due, and how many days of history would it keep? */
import { MainHistorySquashCheckpointSchema, TaskLifecycleStatusSchema } from "@idhazh/common-contracts";
import type { TaskLifecycleStatus } from "@idhazh/common-contracts";
import { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameContractRule } from "./name-contract-rule";
import { nameSquashCheckpointFile } from "./name-squash-checkpoint";
import { readCommittedJson, requireJsonObject } from "./read-committed-json";
import { readCorpusDatasetRoot, requireSquashCheckpoint } from "./read-squash-checkpoint-location";
import { daysBetween, formatUtcDay, readUtcDay, startOfDayBefore } from "./read-utc-day";

// The squash's declaration under a checkout, and the one field of the checkpoint this reads. The check cannot
// import the history contract's reader: a stamp it cannot read must stop it, where the contract would read a
// missing one as "never run". Tests hold both names to the contracts.
export const SQUASH_TASK_NAME = "squash-main-history";
export const SQUASH_DECLARATION_FILE = `config/gardener/${SQUASH_TASK_NAME}.json`;
export const LAST_RUN_KEY = "last_run";
// The one status that runs.
const ACTIVE = "active";

// The one key of the declaration this reads that a contract owns whole. It is checked under its key, so the
// refusal names the key: `invalid_value@lifecycle_status`.
const StatusDeclarationSchema = z.object({ lifecycle_status: TaskLifecycleStatusSchema });

export type MainHistorySquashDue = {
  readonly due: boolean;
  readonly keep_days: number;
  // The UTC day of this wake, which every age is counted from.
  readonly today: string;
  // The UTC day the cut falls on: `keep_days` before `today`.
  readonly boundary: string;
  // Null when the squash never ran.
  readonly last_run: string | null;
  readonly lifecycle_status: TaskLifecycleStatus;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireWholeDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new GardenerDeclarationRefusal(SQUASH_DECLARATION_FILE, "not-a-whole-day-count");
  }
  return value;
}

async function readDeclaration(repo: string): Promise<Record<string, unknown>> {
  return requireJsonObject(await readCommittedJson(repo, SQUASH_DECLARATION_FILE), SQUASH_DECLARATION_FILE);
}

/** The day the squash last ran, from the parsed checkpoint `file`. Null is never. Anything else that is not a day refuses. */
export function readLastRun(meta: unknown, file: string): string | null {
  const checkpoint = requireJsonObject(meta, file);
  if (!Object.hasOwn(checkpoint, LAST_RUN_KEY)) throw new GardenerDeclarationRefusal(file, "last-run-missing");
  const day = MainHistorySquashCheckpointSchema.shape.last_run.safeParse(checkpoint[LAST_RUN_KEY]);
  if (!day.success) throw new GardenerDeclarationRefusal(file, "last-run-not-a-day");
  return day.data;
}

async function readCheckpoint(repo: string): Promise<string | null> {
  const datasetRoot = await readCorpusDatasetRoot(repo);
  await requireSquashCheckpoint(repo, datasetRoot);
  const file = nameSquashCheckpointFile(datasetRoot);
  return readLastRun(await readCommittedJson(repo, file), file);
}

/**
 * Decide whether this wake runs the squash. It reads only named committed files under `repo` and writes
 * nothing. `every_days` and `window.value` come from the squash's own declaration, and the harvester's
 * settings locate the checkpoint that dates the last run: due once `every_days` have passed that day, and
 * always when it never ran. A squash whose declaration is not `active` is never due, forced or not.
 *
 * A stamp this cannot read is not "due", and not "not due" either: it refuses and prints no answer. The two
 * ways to be wrong are different sizes. A false "due" rewrites `main` every day, every clone has to be
 * fetched again and `git blame` loses its range; a false "not due" delays one squash by one wake.
 */
export async function getMainHistorySquashDue(input: { readonly repo: string; readonly force: boolean; readonly now?: () => number }): Promise<MainHistorySquashDue> {
  const declared = await readDeclaration(input.repo);
  const every = requireWholeDays(declared.every_days);
  const window = declared.window;
  if (!isObject(window) || window.unit !== "days") {
    throw new GardenerDeclarationRefusal(SQUASH_DECLARATION_FILE, "window-not-days");
  }
  const keep = requireWholeDays(window.value);
  const status = StatusDeclarationSchema.safeParse(declared);
  if (!status.success) {
    throw new GardenerDeclarationRefusal(SQUASH_DECLARATION_FILE, nameContractRule(StatusDeclarationSchema, status.error));
  }
  const lifecycleStatus = status.data.lifecycle_status;

  const todayMs = readUtcDay(formatUtcDay((input.now ?? Date.now)()));
  if (todayMs === null) throw new RangeError("the clock gave a day this program cannot spell");
  const last = await readCheckpoint(input.repo);
  let boundary: number;
  try {
    boundary = startOfDayBefore(todayMs, keep);
  } catch {
    throw new GardenerDeclarationRefusal(SQUASH_DECLARATION_FILE, "window-before-first-day");
  }

  // Never run is always due. Without the stamp this fires again tomorrow and every day after, which is a
  // force-push a day.
  const lastMs = last === null ? null : readUtcDay(last);
  const elapsed = lastMs === null ? null : daysBetween(lastMs, todayMs);
  return {
    due: lifecycleStatus === ACTIVE && (input.force || elapsed === null || elapsed >= every),
    keep_days: keep,
    today: formatUtcDay(todayMs),
    boundary: formatUtcDay(boundary),
    last_run: last,
    lifecycle_status: lifecycleStatus,
  };
}
