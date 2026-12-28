/** Which value does one config file hold, checked against its contract? */
import type { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameContractRule } from "./name-contract-rule";
import { readConfigJson } from "./read-committed-json";

// The app config's file under the config folder: the repository's layout, which the config cannot name itself.
export const APP_CONFIG_FILE = "idhazh.json";

/** `relative`, a file under the `config` folder `configRoot` names, read and held to `schema`; a break is refused as `config/<relative>`. */
export async function readConfigContract<Output>(configRoot: string, relative: string, schema: z.ZodType<Output>): Promise<Output> {
  const parsed = schema.safeParse(await readConfigJson(configRoot, relative));
  if (!parsed.success) throw new GardenerDeclarationRefusal(`config/${relative}`, nameContractRule(schema, parsed.error));
  return parsed.data;
}
