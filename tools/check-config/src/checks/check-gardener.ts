/** Do the Gardener's config, task declarations and service settings keep their contracts as one set? */
import { GardenerConfigSchema } from "@idhazh/common-contracts";
import {
  GARDENER_CONFIG_FILE, readGardenerDeclarations,
} from "../../../../services/gardener/src/read-gardener-declarations";
import { GardenerServiceSettingsSchema } from "../../../../services/gardener/src/read-gardener-service-settings";
import { declarationFileOf } from "../../../../services/gardener/src/refuse-task-declaration";
import { type ConfigCheck, hold } from "../declare-config-check";

export const gardenerCheck: ConfigCheck = {
  name: "gardener",
  files: async (tree) => {
    const { task_names: tasks } = await hold(tree, GARDENER_CONFIG_FILE, GardenerConfigSchema);
    return [GARDENER_CONFIG_FILE, ...tasks.map(declarationFileOf), "gardener-service.json"];
  },
  async run(tree) {
    await readGardenerDeclarations(tree.configRoot);
    await hold(tree, "gardener-service.json", GardenerServiceSettingsSchema);
  },
};
