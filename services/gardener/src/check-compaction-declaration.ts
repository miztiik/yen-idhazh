/** Do one compaction's name, trial roots and reach keep every day something still reads of its ledger? */
import { TRIAL_STATE_DIRNAME, type CompactionPolicy, type TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { compactionReachDays, compactionReaches } from "./compare-retention-reach";
import type { SeriesWindows } from "./check-series-declarations";
import { SERIES_KEEPERS } from "./declare-retention-series";
import { compactionTaskName } from "./name-compaction-task";
import { STATE_DIRNAME } from "./name-ledger-folders";
import type { ConsoleKnobs } from "./read-declaration-facts";
import { registeredEntry } from "./read-ledger-catalog";
import { refuseTask } from "./refuse-task-declaration";

// The one root trial runs write under, and the retention task that says how long they are kept.
const TRIAL_ROOT = `${STATE_DIRNAME}/${TRIAL_STATE_DIRNAME}`;
const TRIALS_TASK = "trials";

export type CompactionContext = Readonly<{
  tasks: ReadonlyMap<string, TaskPolicy>;
  series: SeriesWindows;
  console: ConsoleKnobs;
  catalog: LedgerCatalog;
}>;

/** Whether a trial root is the shared root or one case directly under it. */
const isTrialRoot = (root: string): boolean =>
  root === TRIAL_ROOT || (root.startsWith(`${TRIAL_ROOT}/`) && root.split("/").length === 3);

function checkTrial(name: string, policy: CompactionPolicy, { tasks, catalog }: CompactionContext): void {
  if (policy.state_roots.length === 0 || !policy.state_roots.every(isTrialRoot)) throw refuseTask(name, "trial-roots-not-trial");
  const prefix = registeredEntry(catalog, policy.ledger).prefix;
  const expected = new Set(policy.state_roots.flatMap(root =>
    ["raw", "compact"].map(tier => [STATE_DIRNAME, tier, ...root.split("/").slice(1), prefix].join("/"))));
  if (policy.owns.length !== expected.size || new Set(policy.owns).size !== expected.size || !policy.owns.every(folder => expected.has(folder))) {
    throw refuseTask(name, "trial-owns-not-its-folders");
  }
  const trials = tasks.get(TRIALS_TASK);
  if (trials?.kind !== "retention" || !compactionReaches(policy, trials.window)) throw refuseTask(name, "trial-reach-under-trials-window");
}

// What a browser fetches for a published ledger stays bounded, and covers the widest span the console offers.
function checkExplorerReach(name: string, policy: CompactionPolicy, console: ConsoleKnobs): void {
  const reach = compactionReachDays(policy);
  // Month files kept until their year is packed are bounded: the yearly index grows by one entry a year.
  if (policy.monthly_keep_days !== null && reach === null) return;
  if (reach === null) throw refuseTask(name, "explorer-months-unbounded");
  if (reach < Math.max(...console.window_presets)) throw refuseTask(name, "explorer-reach-under-widest-preset");
}

function checkProduction(name: string, policy: CompactionPolicy, { series, console, catalog }: CompactionContext): void {
  if (policy.state_roots.join() !== STATE_DIRNAME) throw refuseTask(name, "state-roots-not-state");
  if (registeredEntry(catalog, policy.ledger).publish_to_data_explorer) checkExplorerReach(name, policy, console);
  // A series that summarises a ledger's months reads them for as long as it lasts.
  for (const [keeper, windows] of series) {
    for (const [seriesName, ledger] of Object.entries(SERIES_KEEPERS[keeper]!.series)) {
      if (ledger === policy.ledger && !compactionReaches(policy, windows[seriesName]!)) throw refuseTask(name, "reach-under-a-series");
    }
  }
}

export function checkCompaction(name: string, policy: CompactionPolicy, context: CompactionContext): void {
  if (name === compactionTaskName(policy.ledger, context.catalog, true)) return checkTrial(name, policy, context);
  if (name !== compactionTaskName(policy.ledger, context.catalog)) throw refuseTask(name, "compaction-misnamed");
  checkProduction(name, policy, context);
}
