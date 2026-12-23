/** Which configured task declarations does one wake read, and do they keep their contract and agree as one set? */
import { GardenerConfigSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { GardenerConfig, TaskPolicy } from "@idhazh/common-contracts";
import { checkDeclarationSet } from "./check-declaration-set";
import { readConfigContract } from "./read-config-contract";
import { readDeclarationFacts } from "./read-declaration-facts";
import { declarationFileOf } from "./refuse-task-declaration";

// Where the config sits under a config root. The config cannot name its own place, so this is the
// repository's layout and not a knob.
export const GARDENER_CONFIG_FILE = "gardener/config/idhazh_gardener.json";

export type GardenerDeclarations = {
  readonly config: GardenerConfig;
  // One declaration for each name the config lists, in sorted-name order. A file the config does not name
  // is never opened, so an unrelated file in the folder cannot change a wake.
  readonly tasks: ReadonlyMap<string, TaskPolicy>;
};

/**
 * Read the Gardener config and the declarations it names under `configRoot` (the `config` folder), and refuse
 * a set that breaks a rule between declarations or against a committed knob. The input is fixed: the config,
 * one file for each name it lists, the app and appearance knobs, the ledger registry and each owned path.
 */
export async function readGardenerDeclarations(configRoot: string): Promise<GardenerDeclarations> {
  const config = await readConfigContract(configRoot, GARDENER_CONFIG_FILE, GardenerConfigSchema);
  const tasks = new Map<string, TaskPolicy>();
  for (const name of [...config.task_names].sort()) {
    tasks.set(name, await readConfigContract(configRoot, declarationFileOf(name), TaskPolicySchema));
  }
  checkDeclarationSet(tasks, await readDeclarationFacts(configRoot, tasks));
  return { config, tasks };
}
