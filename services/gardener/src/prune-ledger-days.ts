/** What does one operator's prune of a ledger's UTC days remove, rewrite and report? */
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { applyDayRemoval } from "./apply-day-removal";
import { countDaysOutside } from "./count-days-outside";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { OperatorArguments, OperatorCommand } from "./declare-operator-command";
import { findHoldingFiles } from "./find-holding-files";
import { formatDayRemovalReport } from "./format-day-removal-report";
import { identifyPruneWriter } from "./identify-prune-writer";
import { foldersOf, STATE_DIRNAME } from "./name-ledger-folders";
import { CODE_ROOT, DEFAULT_CONFIG_DIR } from "./name-operator-places";
import { readLedgerVocabulary, resolvePrunableLedger } from "./name-prunable-ledgers";
import { shownPathsOf } from "./name-shown-paths";
import { STAGING_FOLDER } from "./name-staging-folder";
import { daysFromTo, isUtcDay } from "./name-utc-periods";
import { planDayRemoval } from "./plan-day-removal";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { readLedgerCatalog, registeredEntry } from "./read-ledger-catalog";
import { readLedgerDoor } from "./read-ledger-door";
import { runOperatorCommand } from "./run-operator-command";

const COMMAND: OperatorCommand = {
  name: "prune-ledger-days", summary: "Take a range of UTC days out of one ledger's raw and compact files.",
  options: [
    {
      name: "target", type: "text", required: true,
      help: "Which ledger to delete from, by its registry folder with / written -. A word it does not take is answered with the ones it does. Never a path.",
    },
    { name: "since", type: "text", required: true, help: "The oldest day to remove, as YYYY-MM-DD." },
    { name: "until", type: "text", required: true, help: "The newest day to remove. Both ends are named, so --since X --until X is one day." },
    {
      name: "max-deletes", type: "integer",
      help: "How many days this pass may take before it stops and says which day the next one resumes at, taking every file that holds each day. Defaults to every day the range names, so the range an operator typed is its own ceiling.",
    },
    {
      name: "dry-run", type: "flag", negatable: true,
      help: "Report what a live run would remove and remove nothing. On by default, because the gardener's history job force-pushes main and a file deleted here stops being recoverable once that squash passes over it. Pass --no-dry-run to delete.",
    },
    {
      name: "run-id", type: "text",
      help: "The run each rebuilt file names as its writer, as YYYY-MM-DD-N. Required, with --commit, beside --no-dry-run; a dry run needs neither.",
    },
    { name: "commit", type: "text", help: "The full sha the checkout is at, which a rebuilt file names beside --run-id." },
    { name: "config", type: "text", help: "The config folder. Defaults to the committed one." },
    { name: "state-root", type: "text", help: "The state tree to read. Defaults to the committed one." },
  ],
};

function dayOf(given: OperatorArguments, name: "since" | "until"): string {
  const value = given.texts.get(name)!;
  if (!isUtcDay(value)) throw new OperatorUsageRefusal(`--${name} takes a YYYY-MM-DD day, not '${value}'`);
  return value;
}

async function pruneLedgerDays(given: OperatorArguments): Promise<number> {
  const configDir = resolve(given.texts.get("config") ?? DEFAULT_CONFIG_DIR);
  const stateRoot = resolve(given.texts.get("state-root") ?? join(CODE_ROOT, STATE_DIRNAME));
  const catalog = await readLedgerCatalog(configDir);
  const { tasks } = await readGardenerDeclarations(configDir);
  // Checked in this order, so one line is refused for one reason however many rules it breaks.
  const prunable = resolvePrunableLedger(given.texts.get("target")!, readLedgerVocabulary(catalog, tasks));
  const since = dayOf(given, "since");
  const until = dayOf(given, "until");
  if (since > until) {
    throw new OperatorUsageRefusal(
      `--since ${since} is after --until ${until}, so the range names no day. Both ends are named, so the oldest day comes first`,
    );
  }
  const days = daysFromTo(since, until);
  const dryRun = !given.flags.has("no-dry-run");
  const writer = identifyPruneWriter(dryRun, given.texts.get("run-id"), given.texts.get("commit"));
  const ceiling = given.integers.get("max-deletes") ?? days.length;
  if (ceiling < 0) throw new OperatorUsageRefusal(`a ceiling is a count of days, not ${ceiling}`);

  const door = await readLedgerDoor(configDir, prunable.ledger);
  const shown = shownPathsOf(stateRoot);
  const holding = await findHoldingFiles({
    stateRoot, folders: foldersOf(registeredEntry(catalog, prunable.ledger)), prunable,
    registration: door.registryEntry, days, shown,
  });
  const staging = resolve(CODE_ROOT, STAGING_FOLDER, `prune-${prunable.ledger}`);
  await rm(staging, { recursive: true, force: true });
  try {
    const plan = await planDayRemoval({
      stateRoot, stagingRoot: join(staging, STATE_DIRNAME), holding, ceiling, prunable, door, writer, shown,
    });
    const run = dryRun ? { done: plan.changes, failure: null } : await applyDayRemoval(stateRoot, plan.changes);
    process.stdout.write(`${formatDayRemovalReport({
      word: prunable.word, since, until, dryRun, outside: countDaysOutside(holding.indexes.values(), since, until),
      heldDays: plan.heldDays, resumeFrom: plan.resumeFrom, changes: run.done, failure: run.failure, shown,
    }).join("\n")}\n`);
    return run.failure === null ? 0 : 1;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = await runOperatorCommand(COMMAND, Bun.argv.slice(2), pruneLedgerDays);
