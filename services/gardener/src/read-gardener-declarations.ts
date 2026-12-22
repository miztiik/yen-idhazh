/** Which configured task declarations does one wake read, and does every one of them keep its contract? */
import { GardenerConfigSchema, TaskPolicySchema } from "@idhazh/common-contracts";
import type { GardenerConfig, TaskPolicy } from "@idhazh/common-contracts";
import type { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameContractRule } from "./name-contract-rule";
import { readConfigJson } from "./read-committed-json";

// Where the committed files sit under a config root. The config cannot name its own place, so these are
// the repository's layout and not a knob.
export const GARDENER_CONFIG_FILE = "gardener/config/idhazh_gardener.json";
const DECLARATION_FOLDER = "gardener";

export type GardenerDeclarations = {
  readonly config: GardenerConfig;
  // One declaration for each name the config lists, in sorted-name order. A file the config does not name
  // is never opened, so an unrelated file in the folder cannot change a wake.
  readonly tasks: ReadonlyMap<string, TaskPolicy>;
};

function keepContract<Output>(schema: z.ZodType<Output>, value: unknown, relative: string): Output {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GardenerDeclarationRefusal(`config/${relative}`, nameContractRule(schema, parsed.error));
  return parsed.data;
}

/**
 * Read the Gardener config and the declarations it names under `configRoot` (the `config` folder).
 * The input is fixed: one config file and one file for each name it lists.
 */
export async function readGardenerDeclarations(configRoot: string): Promise<GardenerDeclarations> {
  const config = keepContract(GardenerConfigSchema, await readConfigJson(configRoot, GARDENER_CONFIG_FILE), GARDENER_CONFIG_FILE);
  const tasks = new Map<string, TaskPolicy>();
  for (const name of [...config.task_names].sort()) {
    const relative = `${DECLARATION_FOLDER}/${name}.json`;
    tasks.set(name, keepContract(TaskPolicySchema, await readConfigJson(configRoot, relative), relative));
  }
  return { config, tasks };
}
