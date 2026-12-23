/** Which declarations, configs and config roots do the Gardener planner tests build, and where do they put them? */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GardenerConfigSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { GardenerConfig, TaskPolicy } from "@idhazh/common-contracts";
import type { GardenerDeclarations } from "../src/read-gardener-declarations";

export const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
// The committed knobs and registry a declaration set is checked against, beside the declarations themselves.
export const CHECKED_KNOB_FILES = ["idhazh.json", "appearance.json", "ledgers.json"] as const;

export type Declaration = Record<string, unknown>;

// One valid declaration of each kind. The reader and the planner read real declarations through the real
// contracts, so these are what a committed file for that kind holds, trimmed to the keys it must carry.
const DECLARATIONS = {
  retention: {
    kind: "retention", lifecycle_status: "active", window: { unit: "days", value: 7 },
    dry_run: false, max_deletes_per_run: 500, owns: ["state/traces"],
  },
  collection: {
    kind: "collection", lifecycle_status: "active", window: { unit: "days", value: 30 },
    dry_run: true, max_deletes_per_run: 50, owns: [], collection: "workflow-artifacts",
  },
  compaction: {
    kind: "compaction", lifecycle_status: "active", window: { unit: "forever" },
    dry_run: false, max_deletes_per_run: null, owns: ["state/raw/gardener", "state/compact/gardener"],
    ledger: "gardener", daily_keep_days: 45, monthly_window: { unit: "months", value: 14 },
    month_deletes_dry_run: false, monthly_keep_days: null, max_periods_per_run: 8,
    max_raw_files_per_period: 2000, compact_after_days: 1, prune_refusal: null,
  },
  history: {
    kind: "history", lifecycle_status: "active", window: { unit: "days", value: 7 },
    dry_run: false, max_deletes_per_run: null, owns: ["corpus"], every_days: 30,
    push_attempts: 3, push_retry_delay_seconds: 60,
  },
} as const satisfies Record<string, Declaration>;

export function buildDeclaration(
  kind: keyof typeof DECLARATIONS,
  lifecycleStatus: "active" | "paused" | "retired" = "active",
  changes: Declaration = {},
): Declaration {
  return { ...DECLARATIONS[kind], lifecycle_status: lifecycleStatus, ...changes };
}

/** The config's own file: `attempts` stays above `shards`, as its contract requires. */
export function buildConfigFile(shards: number, taskNames: readonly string[]): Declaration {
  return { version: "2026-12-21", task_names: [...taskNames], attempts: shards + 1, shards, first_ledger_year: "2026" };
}

/** A garden in memory: the config and its declarations, read through the contracts the reader uses. */
export function buildGarden(shards: number, tasks: Record<string, Declaration>): GardenerDeclarations {
  const names = Object.keys(tasks).sort();
  const config: GardenerConfig = GardenerConfigSchema.parse(buildConfigFile(shards, names));
  const policies = new Map<string, TaskPolicy>(names.map(name => [name, TaskPolicySchema.parse(tasks[name])]));
  return { config, tasks: policies };
}

const roots: string[] = [];

/** A fresh config root outside the repository. */
export async function makeConfigRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "gardener-config-"));
  roots.push(root);
  return root;
}

export async function removeConfigRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
}

/** Write one committed file under a config root, text as given so a test can break it on purpose. */
export async function writeCommittedFile(root: string, relative: string, contents: string | Uint8Array): Promise<void> {
  const path = join(root, relative);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
}

/** Write the Gardener config, one declaration file for each task of the garden, and the committed knobs they are held to. */
export async function writeGarden(root: string, shards: number, tasks: Record<string, Declaration>): Promise<void> {
  await copyCheckedKnobs(root);
  await writeCommittedFile(root, "gardener/config/idhazh_gardener.json", JSON.stringify(buildConfigFile(shards, Object.keys(tasks))));
  for (const [name, declaration] of Object.entries(tasks)) {
    await writeCommittedFile(root, `gardener/${name}.json`, JSON.stringify(declaration));
  }
}

/** The committed knob files under a config root, by name. */
export async function copyCheckedKnobs(root: string): Promise<void> {
  for (const name of CHECKED_KNOB_FILES) await writeCommittedFile(root, name, await readFile(join(COMMITTED_CONFIG, name)));
}
