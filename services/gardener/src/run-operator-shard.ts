/** How does an operator's run of its named tasks go: what refuses it first, what it files, and what it prints? */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { bindShardTasks } from "./bind-shard-tasks";
import { captureOpeningFingerprint } from "./capture-opening-fingerprint";
import { createShardTaskTable } from "./create-shard-task-table";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { SHARD_EXIT_CHECK_REFUSED, exitCodeOf } from "./declare-shard-exit";
import type { ShardIdentity, ShardRun } from "./declare-shard-run";
import { nameShardRefusal } from "./name-shard-refusal";
import type { GardenerDeclarations } from "./read-gardener-declarations";
import { readLedgerCatalog } from "./read-ledger-catalog";
import { runShardTasks } from "./run-shard-tasks";

// The program that rewrites history, which the history job runs and no shard may.
const HISTORY_PROGRAM = "services/gardener/src/run-gardener-history-rewrite.ts";

export type OperatorShard = Readonly<{
  names: readonly string[];
  identity: ShardIdentity;
  periodRange: readonly [string, string] | null;
  repoRoot: string;
  configDir: string;
  declarations: GardenerDeclarations;
}>;

const removeFiles = async (files: readonly string[]): Promise<void> => { await Promise.all(files.map(file => rm(file, { force: true }))); };

/**
 * Run the tasks into the checkout, file the shard's record there and print where it went, then stop: nothing is
 * staged, committed or pushed. What refuses the shard is printed and the shard exits as a check refusal; a run that
 * finished exits as the scheduled shard would with nothing to land. A refused shard leaves no hardware row behind,
 * because nothing of it may be committed.
 */
export async function runOperatorShard(shard: OperatorShard): Promise<number> {
  const { names, identity, periodRange, repoRoot, configDir, declarations } = shard;
  const refuse = (text: string): number => {
    process.stdout.write(`shard ${identity.shard}: ${text}\n`);
    return SHARD_EXIT_CHECK_REFUSED;
  };
  const rewriting = names.filter(name => declarations.tasks.get(name)?.kind === "history");
  if (rewriting.length > 0) {
    return refuse(`${rewriting.join(", ")} rewrites history, and a history task runs only in its own job: ${HISTORY_PROGRAM} binds and runs it. Nothing ran`);
  }
  const catalog = await readLedgerCatalog(join(repoRoot, "config"));
  const tables = createShardTaskTable({
    catalog, env: process.env, githubTimeoutMs: declarations.config.github_request_timeout_seconds * 1000,
    signal: new AbortController().signal,
  });
  // The shard binds its tasks again; binding here first refuses a declaration nothing serves before any file is written.
  const binding = bindShardTasks(names, declarations, tables, catalog);
  if ("refusal" in binding) return refuse(nameShardRefusal(binding.refusal));

  const opening = await captureOpeningFingerprint({ repoRoot, configDir, identity });
  let run: ShardRun;
  try {
    run = await runShardTasks({
      names, repoRoot, declarations, identity, events: { context: createRootContext() }, committed: null, periodRange, tables,
      timeBudget: "none",
    });
  } catch (error) {
    if (error instanceof GardenerDeclarationRefusal) await removeFiles(opening);
    throw error;
  }
  if (run.check !== null) {
    await removeFiles(opening);
    return refuse(nameShardRefusal(run.check));
  }
  process.stdout.write(`shard ${identity.shard}: wrote ${run.record} and pushed nothing\n`);
  // Nothing lands here, so only what the tasks did decides the code.
  return exitCodeOf({ landing: null, stopped_because: null, over_budget: run.over_budget, finished: run.finished });
}
