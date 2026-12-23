/** How are the ledgers of a test site's tree packed by the compaction a wake runs, with no wake record and no push? */
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, rmdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createRootContext, LedgerNameSchema } from "@idhazh/common-contracts";
import { pathsForTask } from "./choose-period-inputs";
import { decideTaskFolders } from "./decide-task-folders";
import type { OperatorCommand } from "./declare-operator-command";
import { SHARD_JOB, ShardIdentitySchema } from "./declare-shard-run";
import { TaskInputError } from "./declare-task-errors";
import { passHasMoreToDo } from "./declare-task-pass";
import { formatOperatorHelp } from "./format-operator-usage";
import { FileListing } from "./list-task-files";
import { compactionTaskName } from "./name-compaction-task";
import { DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { parseOperatorArguments } from "./parse-operator-arguments";
import { APP_CONFIG_FILE } from "./read-config-contract";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { LEDGER_REGISTRY_FILE, readLedgerCatalog } from "./read-ledger-catalog";
import { COMPACTION_TASK } from "./run-compaction";
import { createGardenerEventEmitter } from "./write-gardener-event";

export type FixturePack = Readonly<{
  // The tree whose `state/` is packed, laid out as a checkout is.
  root: string;
  ledgers: readonly string[];
  today: string;
  runId: string;
  gitSha: string;
  // The most periods one pass takes. A pass that stops with work left is a failure, so give more than the tree holds.
  maxPeriods: number;
}>;

// Compaction reads the ledger registry and the writer settings from the tree it packs. A tree that lacks one is lent
// the committed file and gives it back, so a pack leaves no config in the tree.
async function lendDoorConfig(root: string, work: () => Promise<void>): Promise<void> {
  const folder = join(root, "config");
  const made = await mkdir(folder, { recursive: true });
  const lent: string[] = [];
  try {
    for (const name of [LEDGER_REGISTRY_FILE, APP_CONFIG_FILE]) {
      const target = join(folder, name);
      if (existsSync(target)) continue;
      await copyFile(join(DEFAULT_CONFIG_DIR, name), target);
      lent.push(target);
    }
    await work();
  } finally {
    for (const file of lent) await rm(file);
    if (made !== undefined) await rmdir(folder);
  }
}

/**
 * One live compaction pass of each named ledger over `root`, each under its own committed declaration. Fails on the
 * first pass that throws, stops with work left or sets a file aside.
 */
export async function packFixtureLedgers(pack: FixturePack): Promise<void> {
  const identity = ShardIdentitySchema.parse({ run_id: pack.runId, attempt: 1, shard: 0, revision: pack.gitSha, today: pack.today });
  const declarations = await readGardenerDeclarations(DEFAULT_CONFIG_DIR);
  const catalog = await readLedgerCatalog(DEFAULT_CONFIG_DIR);
  const emit = createGardenerEventEmitter({ context: createRootContext() });
  await lendDoorConfig(pack.root, async () => {
    for (const ledger of pack.ledgers.map(each => LedgerNameSchema.parse(each))) {
      const name = compactionTaskName(ledger, catalog);
      const declared = declarations.tasks.get(name);
      if (declared?.kind !== "compaction") throw new TaskInputError(`${name} declares no compaction`);
      const policy = { ...declared, dry_run: false, max_periods_per_run: pack.maxPeriods };
      const folders = decideTaskFolders(policy, pack.root, null);
      const listing = await FileListing.fromDisk(pack.root, folders.listed, {
        paths: pathsForTask({ name, policy, today: identity.today }, null, catalog),
      });
      const pass = await COMPACTION_TASK.run({
        repo_root: pack.root, today: identity.today, policy, run_id: identity.run_id, attempt: identity.attempt,
        job: SHARD_JOB, shard: identity.shard, git_sha: identity.revision, owned_folders: folders.walk, listing,
        first_ledger_year: declarations.config.first_ledger_year, operator_range: null, period_range: null,
        time_left_ms: () => null,
      }, emit);
      if (passHasMoreToDo(pass)) {
        throw new Error(`packing ${ledger} stopped ${pass.stopped_because} at ${pass.resume_from} with work left`);
      }
      // A pass succeeds after setting a file aside, but a test tree with a row missing would test nothing.
      const setAside = pass.periods?.set_aside_paths ?? [];
      if (setAside.length > 0) throw new Error(`packing ${ledger} set aside ${setAside.join(", ")}`);
    }
  });
}

const COMMAND: OperatorCommand = {
  name: "pack-fixture-ledgers", summary: "Pack the ledgers of a test site's tree, one live compaction pass each.",
  options: [
    { name: "repo-root", type: "text", required: true, help: "The tree whose state/ is packed, laid out as a checkout." },
    { name: "ledgers", type: "text", required: true, help: "The ledgers to pack, by name, separated by commas." },
    { name: "today", type: "text", required: true, help: "The UTC day of the passes." },
    { name: "run-id", type: "text", required: true, help: "The run the packed files name, as YYYY-MM-DD-N." },
    { name: "git-sha", type: "text", required: true, help: "The commit the packed files name." },
    { name: "max-periods", type: "integer", required: true, help: "The most periods one pass takes: more than the tree holds." },
  ],
};

// A failure is left uncaught, not reported as an operator's command reports one: its message is what says which
// ledger of a test tree would not pack, and why.
if (import.meta.main) {
  const given = parseOperatorArguments(COMMAND, Bun.argv.slice(2));
  if (given === "help") process.stdout.write(formatOperatorHelp(COMMAND));
  else {
    await packFixtureLedgers({
      root: resolve(given.texts.get("repo-root")!),
      ledgers: given.texts.get("ledgers")!.split(","),
      today: given.texts.get("today")!,
      runId: given.texts.get("run-id")!,
      gitSha: given.texts.get("git-sha")!,
      maxPeriods: given.integers.get("max-periods")!,
    });
  }
}
